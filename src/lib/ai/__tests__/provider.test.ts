import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseProposedActionFromText } from '@/lib/ai/actions';
import { getAiProvider, stripReasoningMarkup } from '@/lib/ai/provider';
import {
  DEFAULT_GROQ_MODEL,
  getAiEndpointConfig,
  resolveAiModel,
} from '@/lib/config';

describe('Groq AI Provider & Model Configuration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('defaults to openai/gpt-oss-120b and remaps retired Groq model IDs safely', () => {
    vi.stubEnv('ARC_AI_MODEL', '');
    expect(DEFAULT_GROQ_MODEL).toBe('openai/gpt-oss-120b');
    expect(getAiEndpointConfig().defaultModel).toBe('openai/gpt-oss-120b');
    expect(resolveAiModel('llama-3.3-70b-versatile')).toBe('openai/gpt-oss-120b');

    vi.stubEnv('ARC_AI_MODEL', 'llama-3.3-70b-versatile');
    expect(getAiEndpointConfig().defaultModel).toBe('openai/gpt-oss-120b');

    vi.stubEnv('ARC_AI_MODEL', 'openai/gpt-oss-120b');
    expect(getAiEndpointConfig().defaultModel).toBe('openai/gpt-oss-120b');
    expect(resolveAiModel('custom-compatible-model')).toBe('custom-compatible-model');
  });

  it('sends openai/gpt-oss-120b with max_completion_tokens on Groq and strips reasoning markup', async () => {
    vi.stubEnv('GROQ_API_KEY', 'test-dummy-groq-key');
    vi.stubEnv('ARC_AI_BASE_URL', 'https://api.groq.com/openai/v1');
    vi.stubEnv('ARC_AI_MODEL', 'openai/gpt-oss-120b');

    const mockFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'openai/gpt-oss-120b',
          choices: [
            {
              message: {
                content:
                  '<think>Internal reasoning about schedule</think>\nScheduled your task.\n```arc-action\n{"type":"create_task","summary":"Create task: Review LeadSense metrics","payload":{"title":"Review LeadSense metrics","domain":"Business","priority":"high","due_date":"2026-12-14"}}\n```',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const provider = getAiProvider();
    // Simulate a legacy saved DB profile still carrying retired model name
    const completion = await provider.complete({
      model: 'llama-3.3-70b-versatile',
      messages: [{ role: 'user', content: 'Review LeadSense metrics on Monday' }],
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    const reqBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(reqBody.model).toBe('openai/gpt-oss-120b');
    expect(reqBody.max_completion_tokens).toBe(4096);
    expect(reqBody.max_tokens).toBeUndefined();

    expect(completion.model).toBe('openai/gpt-oss-120b');
    expect(completion.content).not.toContain('<think>');

    const parsed = parseProposedActionFromText(completion.content);
    expect(parsed.cleanText).toBe('Scheduled your task.');
    expect(parsed.pendingAction?.type).toBe('create_task');
    expect(parsed.pendingAction?.payload.title).toBe('Review LeadSense metrics');
  });

  it('throws clear HTTP error when Groq returns 404/error without hanging', async () => {
    vi.stubEnv('GROQ_API_KEY', 'test-dummy-groq-key');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('model not found', { status: 404 })
    );

    const provider = getAiProvider();
    await expect(
      provider.complete({
        messages: [{ role: 'user', content: 'Hello ARC' }],
      })
    ).rejects.toThrow('AI provider error (404)');

    expect(stripReasoningMarkup('<think>plan</think>Ready')).toBe('Ready');
  });
});
