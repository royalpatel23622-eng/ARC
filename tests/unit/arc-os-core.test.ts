import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isCapabilityQuery,
  isComputerCommandIntent,
  isConversationalOrGeneralQuery,
} from '@/core/command-intent';
import {
  assertTaskTransition,
  canTransitionTask,
  InvalidTaskTransitionError,
  isTerminalTaskStatus,
} from '@/core/task-state-machine';
import { getAgentPreferencesSafe } from '@/guard/guard-engine';
import { LocalRepository } from '@/lib/db/local-repository';
import { isMissingMigrationTableError, MIGRATION_0008_MESSAGE } from '@/lib/db/migration-status';
import type { ArcRepository } from '@/lib/db/repository';
import {
  createMemory,
  deleteMemory,
  searchMemories,
  updateMemory,
} from '@/memory/memory-service';
import type { ModelProviderAdapter } from '@/models/adapters';
import {
  getRecentModelUsage,
  routeAndCompleteModel,
  routeAndCompleteStructuredJson,
  selectModelRoute,
} from '@/models/router';
import type { ModelProviderId } from '@/models/types';
import { createBuiltInSkillRegistry } from '@/skills/core-skills';
import { z } from 'zod';

describe('Workstream 2-4 & 9: ARC Core State Machine, Model Router, Memory & Skills', () => {
  it('enforces deterministic task state transitions and rejects invalid jumps', () => {
    expect(canTransitionTask('created', 'planning')).toBe(true);
    expect(canTransitionTask('planning', 'awaiting_approval')).toBe(true);
    expect(canTransitionTask('awaiting_approval', 'approved')).toBe(true);
    expect(canTransitionTask('approved', 'executing')).toBe(true);
    expect(canTransitionTask('executing', 'verifying')).toBe(true);
    expect(canTransitionTask('verifying', 'completed')).toBe(true);

    expect(canTransitionTask('created', 'completed')).toBe(false);
    expect(canTransitionTask('completed', 'executing')).toBe(false);
    expect(isTerminalTaskStatus('completed')).toBe(true);
    expect(isTerminalTaskStatus('cancelled')).toBe(true);
    expect(() => assertTaskTransition('created', 'executing')).toThrow(InvalidTaskTransitionError);
  });

  it('routes models by complexity/privacy, falls back on failure, and validates structured JSON', async () => {
    const fakeAdapters: Record<ModelProviderId, ModelProviderAdapter> = {
      groq: {
        id: 'groq',
        isConfigured: () => true,
        async complete() {
          throw new Error('Simulated Groq outage');
        },
        async healthCheck() {
          return {
            provider: 'groq',
            displayName: 'Groq',
            configured: true,
            isLocal: false,
            healthy: false,
            statusNote: 'Down',
            defaultModel: 'openai/gpt-oss-120b',
            checkedAt: new Date().toISOString(),
          };
        },
      },
      openai: {
        id: 'openai',
        isConfigured: () => true,
        async complete(model) {
          return {
            content: JSON.stringify({ plan: 'test-step', count: 2 }),
            provider: 'openai',
            model,
            latencyMs: 42,
            usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150, estimatedCostUsd: 0.0001 },
            fallbackUsed: false,
          };
        },
        async healthCheck() {
          return {
            provider: 'openai',
            displayName: 'OpenAI',
            configured: true,
            isLocal: false,
            healthy: true,
            statusNote: 'OK',
            defaultModel: 'gpt-4o-mini',
            checkedAt: new Date().toISOString(),
          };
        },
      },
      anthropic: {
        id: 'anthropic',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('Unconfigured');
        },
      },
      gemini: {
        id: 'gemini',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('Unconfigured');
        },
      },
      ollama: {
        id: 'ollama',
        isConfigured: () => true,
        async complete(model) {
          return {
            content: 'Local private reply',
            provider: 'ollama',
            model,
            latencyMs: 15,
            usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30, estimatedCostUsd: 0 },
            fallbackUsed: false,
          };
        },
        async healthCheck() {
          return {
            provider: 'ollama',
            displayName: 'Ollama',
            configured: true,
            isLocal: true,
            healthy: true,
            statusNote: 'Local',
            defaultModel: 'qwen2.5:7b',
            checkedAt: new Date().toISOString(),
          };
        },
      },
      openai_compatible: {
        id: 'openai_compatible',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('Unconfigured');
        },
      },
    };

    const localRoute = selectModelRoute(
      { complexity: 'simple', privacyMode: 'local_only' },
      fakeAdapters
    );
    expect(localRoute.every((r) => r.provider === 'ollama')).toBe(true);

    const localRes = await routeAndCompleteModel(
      {
        messages: [{ role: 'user', content: 'Hi' }],
        complexity: 'simple',
        privacyMode: 'local_only',
        requireJson: false,
        temperature: 0.2,
        maxTokens: 256,
        timeoutMs: 5000,
      },
      { adapters: fakeAdapters, maxRetriesPerProvider: 0 }
    );
    expect(localRes.provider).toBe('ollama');
    expect(localRes.content).toBe('Local private reply');

    const { data, response } = await routeAndCompleteStructuredJson(
      {
        messages: [{ role: 'user', content: 'Plan' }],
        complexity: 'reasoning',
        privacyMode: 'hybrid',
        preferredProvider: 'groq',
        requireJson: true,
        temperature: 0.1,
        maxTokens: 512,
        timeoutMs: 5000,
      },
      z.object({ plan: z.string(), count: z.number() }),
      { adapters: fakeAdapters }
    );
    expect(data).toEqual({ plan: 'test-step', count: 2 });
    expect(response.fallbackUsed).toBe(true);
    expect(getRecentModelUsage(5).length).toBeGreaterThan(0);
  });

  it('persists, ranks, updates, deletes, and guards long-term memories in Local Private Mode', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mem-'));
    const repo = new LocalRepository(path.join(tmpDir, 'store.json'));
    const userId = 'u-test-1';

    await expect(
      createMemory(repo, userId, {
        category: 'preferences',
        title: 'Secret key',
        content: 'api_key = sk-abcdefghijklmnopqrstuvwxyz123456',
        tags: [],
        provenanceType: 'manual',
        provenanceId: null,
        confidence: 1,
        retentionPolicy: 'permanent',
        pinned: false,
      })
    ).rejects.toThrow(/refuses to store/i);

    const m1 = await createMemory(repo, userId, {
      category: 'project',
      title: 'LeadSense Roadmap',
      content: 'Focus on website intelligence audit speed and sales follow-up reminders.',
      tags: ['leadsense', 'business'],
      provenanceType: 'manual',
      provenanceId: null,
      confidence: 0.95,
      retentionPolicy: 'permanent',
      pinned: true,
    });

    await createMemory(repo, userId, {
      category: 'knowledge',
      title: 'JEE Physics Waves',
      content: 'Revise Doppler effect and standing waves formulas.',
      tags: ['jee', 'study'],
      provenanceType: 'manual',
      provenanceId: null,
      confidence: 0.9,
      retentionPolicy: '90d',
      pinned: false,
    });

    const ranked = await searchMemories(repo, userId, { query: 'LeadSense website audit' });
    expect(ranked[0]?.memory.id).toBe(m1.id);

    const updated = await updateMemory(repo, userId, m1.id, {
      content: 'Focus on LeadSense router cleanup and contract tests.',
    });
    expect(updated.content).toContain('router cleanup');

    expect(await deleteMemory(repo, userId, m1.id)).toBe(true);
  });

  it('registers all 8 core skills with schema contracts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-skill-'));
    const repo = new LocalRepository(path.join(tmpDir, 'store.json'));
    const registry = createBuiltInSkillRegistry(repo);
    const ids = registry.list().map((s) => s.id).sort();
    expect(ids).toEqual([
      'analytics',
      'business',
      'communication',
      'computer',
      'developer',
      'document',
      'productivity',
      'research',
    ]);
  });

  it('classifies conversational, capability, and computer intents accurately and enforces strictProvider failures', async () => {
    expect(isCapabilityQuery('What can you do?')).toBe(true);
    expect(isCapabilityQuery('Open Chrome.')).toBe(false);
    expect(isComputerCommandIntent('Open Chrome.')).toBe(true);
    expect(isConversationalOrGeneralQuery('Hello ARC.')).toBe(true);
    expect(isConversationalOrGeneralQuery('Finish three physics chapters this week.')).toBe(false);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-cap-'));
    const repo = new LocalRepository(path.join(tmpDir, 'store.json'));
    const registry = createBuiltInSkillRegistry(repo);
    const capRes = await registry.invoke(
      'productivity',
      { command: 'What can you do?', params: {} },
      {
        taskId: 't-cap-1',
        userId: 'u-cap-1',
        userEmail: 'cap@arc.local',
        timeZone: 'Asia/Kolkata',
        sourceChannel: 'web',
        privacyMode: 'hybrid',
        allowedDirectories: [process.cwd()],
        maxActions: 20,
        timeoutMs: 10000,
      }
    );
    expect(capRes.ok).toBe(true);
    expect(capRes.summary).toContain('registered skills');
    expect(capRes.summary).toContain('Computer Control Skill');

    const offlineAdapters: Record<ModelProviderId, ModelProviderAdapter> = {
      groq: {
        id: 'groq',
        isConfigured: () => true,
        async complete() {
          throw new Error('Should not silently fall back when strictProvider is true');
        },
        async healthCheck() {
          throw new Error('n/a');
        },
      },
      openai: {
        id: 'openai',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('n/a');
        },
      },
      anthropic: {
        id: 'anthropic',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('n/a');
        },
      },
      gemini: {
        id: 'gemini',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('n/a');
        },
      },
      ollama: {
        id: 'ollama',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('n/a');
        },
      },
      openai_compatible: {
        id: 'openai_compatible',
        isConfigured: () => false,
        async complete() {
          throw new Error('Unconfigured');
        },
        async healthCheck() {
          throw new Error('n/a');
        },
      },
    };

    await expect(
      routeAndCompleteModel(
        {
          messages: [{ role: 'user', content: 'Hello ARC.' }],
          complexity: 'balanced',
          privacyMode: 'hybrid',
          preferredProvider: 'openai',
          strictProvider: true,
        },
        { adapters: offlineAdapters }
      )
    ).rejects.toThrow(/unavailable or unconfigured/i);
  });

  it('detects missing migration 0008 schema-cache errors and degrades read preferences gracefully', async () => {
    expect(
      isMissingMigrationTableError(
        Object.assign(new Error("Could not find the table 'public.agent_preferences' in the schema cache"), {
          code: 'PGRST205',
        })
      )
    ).toBe(true);

    const brokenRepo = {
      async list() {
        throw Object.assign(
          new Error("Could not find the table 'public.agent_preferences' in the schema cache"),
          { code: 'PGRST205' }
        );
      },
    } as unknown as ArcRepository;

    const safe = await getAgentPreferencesSafe(brokenRepo, 'u-migr-1');
    expect(safe.migrationRequired).toBe(true);
    expect(safe.migrationError).toBe(MIGRATION_0008_MESSAGE);
    expect(safe.preferences.default_provider).toBe('groq');
  });
});
