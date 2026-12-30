import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  buildCapabilitiesSummary,
  extractDesktopOpenTarget,
  isCapabilityQuery,
  isConversationalOrGeneralQuery,
  isDesktopObservationIntent,
} from '@/core/command-intent';
import type { ArcSkill, ArcSkillResult } from '@/core/contracts';
import { getAgentPreferencesSafe, getOrCreateAgentPreferences } from '@/guard/guard-engine';
import {
  isPathWithinAllowedDirectories,
  sanitizeUntrustedExternalText,
} from '@/guard/policy-engine';
import { interpretNaturalCommand } from '@/lib/ai/command-engine';
import { retrieveGroundedAiContext } from '@/lib/ai/context';
import { resolveAiModel } from '@/lib/config';
import type { ArcRepository } from '@/lib/db/repository';
import {
  calculateFinanceSummary,
  calculateProjectProgress,
  calculateSyllabusProgress,
} from '@/lib/domain/calculations';
import { LeadSenseAdapter } from '@/integrations/leadsense/leadsense-adapter';
import { LocalAgentBridge } from '@/integrations/local-agent/local-agent-bridge';
import { listProviderHealthStatuses, routeAndCompleteModel } from '@/models/router';
import { parseMessagingCommand } from '@/skills/communication/command-parser';
import { MessagingOrchestrator } from '@/skills/communication/messaging-orchestrator';
import { ArcSkillRegistry, arcSkillOutputSchema } from '@/skills/registry';

const genericCommandInputSchema = z.object({
  command: z.string().min(1).max(4000),
  params: z.record(z.string(), z.unknown()).optional().default({}),
});

type GenericSkillInput = z.infer<typeof genericCommandInputSchema>;

export function createBuiltInSkillRegistry(repo: ArcRepository): ArcSkillRegistry {
  const registry = new ArcSkillRegistry();

  // A. Developer Skill
  const developerSkill: ArcSkill<GenericSkillInput> = {
    id: 'developer',
    name: 'Developer & Repo Skill',
    description: 'Inspects authorized local repositories, checks structure/routes, and prepares engineering diagnostics.',
    version: '1.0.0',
    defaultRiskLevel: 'L1',
    requiredPermissions: [
      {
        actionType: 'developer.inspect_repo',
        category: 'tool_execution',
        riskLevel: 'L1',
        requiresApproval: false,
        allowedDirectories: [],
        scopeSummary: 'Read-only inspection within allowedDirectories',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(input, ctx): Promise<ArcSkillResult> {
      const targetDir =
        typeof input.params?.directory === 'string' && input.params.directory.trim()
          ? input.params.directory.trim()
          : process.cwd();

      if (!isPathWithinAllowedDirectories(targetDir, ctx.allowedDirectories)) {
        return {
          ok: false,
          summary: `Blocked by ARC Guard: directory "${targetDir}" is outside allowedDirectories.`,
          evidence: [],
          verified: false,
          error: 'DIRECTORY_OUT_OF_SCOPE',
        };
      }

      const entries = await fs.readdir(targetDir, { withFileTypes: true }).catch(() => []);
      let pkgInfo: { name?: string; version?: string; scripts?: Record<string, string> } | null = null;
      try {
        const rawPkg = await fs.readFile(path.join(targetDir, 'package.json'), 'utf8');
        pkgInfo = JSON.parse(rawPkg);
      } catch {
        pkgInfo = null;
      }

      const topEntries = entries.slice(0, 20).map((e) => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`);
      return {
        ok: true,
        summary: `Inspected "${targetDir}"${pkgInfo?.name ? ` (package: ${pkgInfo.name})` : ''}. Found ${entries.length} top-level entries.`,
        data: {
          directory: targetDir,
          packageName: pkgInfo?.name || null,
          scripts: pkgInfo?.scripts ? Object.keys(pkgInfo.scripts) : [],
          entries: topEntries,
        },
        evidence: [
          {
            type: 'filesystem',
            label: 'Directory Inspection',
            detail: `${entries.length} entries checked inside ${targetDir}`,
            source: targetDir,
          },
        ],
        verified: entries.length > 0,
      };
    },
  };

  // B. Research Skill
  const researchSkill: ArcSkill<GenericSkillInput> = {
    id: 'research',
    name: 'Research & Synthesis Skill',
    description: 'Researches topics using configured models, sanitizes untrusted web text, and saves structured briefs.',
    version: '1.0.0',
    defaultRiskLevel: 'L1',
    requiredPermissions: [
      {
        actionType: 'research.synthesize',
        category: 'tool_execution',
        riskLevel: 'L1',
        requiresApproval: false,
        allowedDirectories: [],
        scopeSummary: 'Synthesize research summary from grounded/fetched context',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(input, ctx): Promise<ArcSkillResult> {
      const cleanedQuery = sanitizeUntrustedExternalText(input.command, 1000).sanitized;
      try {
        const ai = await routeAndCompleteModel({
          messages: [
            {
              role: 'system',
              content:
                'You are ARC Research Skill. Provide a concise, factual, clearly structured research brief. Do not fabricate URLs or unverified claims; explicitly separate verified facts from recommendations.',
            },
            { role: 'user', content: cleanedQuery },
          ],
          complexity: 'reasoning',
          privacyMode: ctx.privacyMode,
          requireJson: false,
          temperature: 0.2,
          maxTokens: 1500,
          timeoutMs: 25000,
        }, { userId: ctx.userId });
        return {
          ok: true,
          summary: ai.content,
          data: {
            provider: ai.provider,
            model: ai.model,
            usage: ai.usage,
            independentlyVerified: false,
          },
          evidence: [
            {
              type: 'model_synthesis',
              label: `${ai.provider}/${ai.model} (unverified synthesis)`,
              detail: `Completed in ${ai.latencyMs}ms. Model-generated information is not independently verified against external sources.`,
            },
          ],
          verified: false,
        };
      } catch (err) {
        return {
          ok: false,
          summary: `Research synthesis unavailable: ${err instanceof Error ? err.message : 'No AI provider configured'}.`,
          evidence: [],
          verified: false,
          error: 'RESEARCH_PROVIDER_UNAVAILABLE',
        };
      }
    },
  };

  // C. Business & LeadSense Skill
  const businessSkill: ArcSkill<GenericSkillInput> = {
    id: 'business',
    name: 'Business & LeadSense Skill',
    description: 'Connects to LeadSense API or authorized LeadSense workspace, inspects opportunities, and drafts outreach safely.',
    version: '1.0.0',
    defaultRiskLevel: 'L1',
    requiredPermissions: [
      {
        actionType: 'business.leadsense_inspect',
        category: 'tool_execution',
        riskLevel: 'L1',
        requiresApproval: false,
        allowedDirectories: [],
        scopeSummary: 'Read LeadSense workspace or API without autonomous outreach',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(input, ctx): Promise<ArcSkillResult> {
      const prefs = await getOrCreateAgentPreferences(repo, ctx.userId);
      const adapter = new LeadSenseAdapter({
        baseUrl: prefs.leadsense_base_url || undefined,
        cacheScope: ctx.userId,
      });

      const evidence: ArcSkillResult['evidence'] = [];
      const localCandidates = [
        typeof input.params?.projectDir === 'string' ? input.params.projectDir : '',
        path.resolve(process.cwd(), '..', 'LeadSense-MVP'),
        path.resolve(process.cwd(), '..', 'LEADSENSE'),
      ].filter(Boolean);

      for (const candidate of localCandidates) {
        if (isPathWithinAllowedDirectories(candidate, ctx.allowedDirectories)) {
          const inspection = await adapter.inspectLocalLeadSenseProject(candidate);
          if (inspection.exists) {
            evidence.push({
              type: 'leadsense_repo',
              label: inspection.packageName || 'LeadSense Project',
              detail: `${inspection.routesDetected.length} routes, ${inspection.testFilesCount} test files`,
              source: inspection.projectDir,
            });
            return {
              ok: true,
              summary: `Inspected LeadSense project at ${inspection.projectDir}. Recommendations:\n${inspection.recommendations
                .map((r) => `- ${r.area}: ${r.suggestion} (Evidence: ${r.evidence})`)
                .join('\n')}`,
              data: { inspection },
              evidence,
              verified: true,
            };
          }
        }
      }

      const snapshot = await adapter.getPipelineSnapshot();
      if (snapshot.health.configured && snapshot.health.reachable) {
        const hasProspects = snapshot.prospects !== null;
        evidence.push({
          type: 'leadsense_api',
          label: 'LeadSense API',
          detail: hasProspects
            ? `${snapshot.prospectsCount} prospects retrieved (state: ${snapshot.state})`
            : `Prospects unavailable: ${snapshot.prospectsError || 'unknown error'}`,
          source: snapshot.health.baseUrl,
        });
        return {
          ok: hasProspects,
          summary: hasProspects
            ? `Connected to LeadSense API (${snapshot.health.baseUrl}). Found ${snapshot.prospectsCount} saved prospects${snapshot.state === 'degraded' ? ' (some secondary endpoints returned errors)' : ''}. Automated outreach remains disabled until explicit human approval.`
            : `LeadSense API reachable at ${snapshot.health.baseUrl}, but prospects could not be read: ${snapshot.prospectsError || 'unknown error'}.`,
          data: {
            state: snapshot.state,
            health: snapshot.health,
            prospects: snapshot.prospects ? snapshot.prospects.slice(0, 10) : null,
            prospectsError: snapshot.prospectsError,
            clientsCount: snapshot.clientsCount,
            remindersCount: snapshot.remindersCount,
          },
          evidence,
          verified: hasProspects && snapshot.state === 'connected',
          error: hasProspects ? undefined : snapshot.prospectsError || 'LEADSENSE_PROSPECTS_UNAVAILABLE',
        };
      }

      const health = snapshot.health;
      const projects = await repo.list('projects', ctx.userId);
      const leadSenseProj = projects.find((p) => p.name.toLowerCase().includes('leadsense'));
      return {
        ok: true,
        summary: leadSenseProj
          ? `LeadSense project "${leadSenseProj.name}" (${leadSenseProj.status}) loaded from ARC workspace. Live LeadSense API is ${health.state} (${health.statusNote}).`
          : `LeadSense integration is ${health.state} (${health.statusNote}). Add LEADSENSE_API_URL or authorize your LeadSense folder in allowedDirectories.`,
        data: { state: health.state, health, project: leadSenseProj || null },
        evidence: [
          {
            type: 'leadsense_status',
            label: 'LeadSense Configuration Check',
            detail: health.statusNote,
          },
        ],
        verified: false,
      };
    },
  };

  // D. Communication Skill (Email Drafts + WhatsApp/Instagram Messaging)
  const communicationSkill: ArcSkill<GenericSkillInput> = {
    id: 'communication',
    name: 'Universal Communication Skill',
    description: 'Resolves recipients and prepares WhatsApp, Instagram, or email drafts with mandatory preview & approval.',
    version: '1.0.0',
    defaultRiskLevel: 'L4',
    requiredPermissions: [
      {
        actionType: 'messaging.send',
        category: 'messaging_send',
        riskLevel: 'L4',
        requiresApproval: true,
        allowedDirectories: [],
        scopeSummary: 'Explicit confirmation required before sending any external message or email',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(input, ctx): Promise<ArcSkillResult> {
      const lower = input.command.toLowerCase();
      if (/\b(?:email|mail|gmail)\b/i.test(lower) && !/\b(?:whatsapp|instagram|insta|ig)\b/i.test(lower)) {
        return {
          ok: true,
          summary: 'Prepared email draft request. Explicit confirmation is required before sending.',
          pendingApproval: {
            category: 'email_send',
            riskLevel: 'L4',
            title: 'Send Email (Requires Explicit Confirmation)',
            summary: input.command.slice(0, 240),
            actionType: 'email.send.draft',
            payload: { rawCommand: input.command },
            scopeSummary: 'email:outbound',
          },
          evidence: [{ type: 'guard', label: 'Outbound Email Gate', detail: 'Staged for explicit L4 confirmation' }],
          verified: false,
        };
      }

      const parsed = parseMessagingCommand(input.command);
      const orchestrator = new MessagingOrchestrator(repo);
      const outcome = await orchestrator.prepareOutgoingMessage({
        userId: ctx.userId,
        taskId: ctx.taskId,
        rawCommand: input.command,
        platform: parsed.platform || undefined,
        recipientQuery: parsed.recipientQuery || undefined,
        content: parsed.content || undefined,
      });

      return {
        ok: outcome.stage !== 'blocked',
        summary: outcome.message,
        data: {
          stage: outcome.stage,
          platform: outcome.platform,
          preview: outcome.preview || null,
          approvalId: outcome.approval?.id || null,
          candidates: outcome.resolution?.candidates || [],
        },
        evidence: [
          {
            type: 'messaging_pipeline',
            label: `Messaging Stage: ${outcome.stage}`,
            detail: outcome.message,
          },
        ],
        verified: outcome.stage === 'awaiting_approval',
      };
    },
  };

  // E. Productivity Skill
  const productivitySkill: ArcSkill<GenericSkillInput> = {
    id: 'productivity',
    name: 'Productivity & Planning Skill',
    description: 'Interprets tasks, schedules, priorities, and calendar events using ARC Command Engine.',
    version: '1.0.0',
    defaultRiskLevel: 'L1',
    requiredPermissions: [
      {
        actionType: 'productivity.command',
        category: 'tool_execution',
        riskLevel: 'L1',
        requiresApproval: false,
        allowedDirectories: [],
        scopeSummary: 'Read/organize user tasks and schedules inside ARC',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(input, ctx): Promise<ArcSkillResult> {
      const profile = await repo.getOrCreateProfile(ctx.userId, ctx.userEmail);

      if (isCapabilityQuery(input.command)) {
        const [localAgent, providers] = await Promise.all([
          new LocalAgentBridge({ ownerUserId: ctx.userId }).getStatus(),
          listProviderHealthStatuses(),
        ]);
        const summary = buildCapabilitiesSummary({
          skills: registry.listSummaries(),
          localAgent,
          providers,
        });
        return {
          ok: true,
          summary,
          data: { skills: registry.listSummaries(), localAgent, providers },
          evidence: [
            {
              type: 'skill_registry',
              label: `${registry.listSummaries().length} Registered Skills`,
              detail: 'Live capability & runtime diagnostic check',
            },
          ],
          verified: true,
        };
      }

      if (isConversationalOrGeneralQuery(input.command)) {
        const [prefState, grounded] = await Promise.all([
          getAgentPreferencesSafe(repo, ctx.userId),
          retrieveGroundedAiContext(repo, ctx.userId, profile, input.command),
        ]);
        const preferredProvider = prefState.preferences.default_provider || 'groq';
        const strictProvider =
          preferredProvider !== 'groq' || ctx.privacyMode === 'local_only';

        try {
          const ai = await routeAndCompleteModel({
            messages: [
              {
                role: 'system',
                content: `You are ARC, the user's private personal AI operating system.\nAnswer concisely, accurately, and naturally. Base factual claims about the user's data strictly on the saved records below.\n\nSAVED USER RECORDS:\n${grounded.contextSummaryText}`,
              },
              { role: 'user', content: input.command },
            ],
            complexity: 'balanced',
            privacyMode: ctx.privacyMode,
            preferredProvider,
            preferredModel:
              preferredProvider === 'groq' ? resolveAiModel(profile.ai_model) : undefined,
            strictProvider,
            requireJson: false,
            temperature: 0.3,
            maxTokens: 1500,
            timeoutMs: 25000,
          }, { userId: ctx.userId });
          return {
            ok: true,
            summary: ai.content,
            data: { provider: ai.provider, model: ai.model, usage: ai.usage },
            evidence: [
              {
                type: 'model_response',
                label: `${ai.provider}/${ai.model}`,
                detail: `Completed in ${ai.latencyMs}ms`,
              },
            ],
            verified: true,
          };
        } catch (err) {
          const errMsg =
            err instanceof Error ? err.message : 'Configured AI model request failed.';
          return {
            ok: false,
            summary: errMsg,
            evidence: [
              {
                type: 'model_error',
                label: 'Model Provider Unavailable',
                detail: errMsg,
              },
            ],
            verified: false,
            error: errMsg,
          };
        }
      }

      const interpreted = await interpretNaturalCommand({
        repo,
        userId: ctx.userId,
        profile,
        rawCommand: input.command,
        useAiEnhancement: true,
      });

      return {
        ok: true,
        summary: interpreted.reason,
        data: {
          outcome: interpreted.outcome,
          domain: interpreted.domain,
          proposedAction: interpreted.proposedAction,
          clarificationQuestion: interpreted.clarificationQuestion,
        },
        pendingApproval:
          interpreted.outcome === 'needs_approval' && interpreted.proposedAction
            ? {
                category: 'tool_execution',
                riskLevel: 'L3',
                title: interpreted.proposedAction.summary,
                summary: interpreted.reason,
                actionType: interpreted.proposedAction.type,
                payload: interpreted.proposedAction.payload as Record<string, unknown>,
                scopeSummary: `${interpreted.domain}:${interpreted.proposedAction.type}`,
              }
            : null,
        evidence: [
          {
            type: 'command_engine',
            label: interpreted.engineUsed,
            detail: `Domain=${interpreted.domain}, Outcome=${interpreted.outcome}`,
          },
        ],
        verified: true,
      };
    },
  };

  // F. Computer Skill (Freefall via Windows Local Agent)
  const computerSkill: ArcSkill<GenericSkillInput> = {
    id: 'computer',
    name: 'Computer Control Skill (Freefall + Local Agent)',
    description: 'Observes desktop and executes guarded Windows actions through Freefall MCP on Windows Local Agent.',
    version: '1.0.0',
    defaultRiskLevel: 'L3',
    requiredPermissions: [
      {
        actionType: 'freefall.run_task',
        category: 'desktop_action',
        riskLevel: 'L3',
        requiresApproval: true,
        allowedDirectories: [],
        scopeSummary: 'Windows Local Agent + Freefall MCP execution',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(input, ctx): Promise<ArcSkillResult> {
      const bridge = new LocalAgentBridge({ ownerUserId: ctx.userId });
      const status = await bridge.getStatus();

      if (!status.reachable) {
        return {
          ok: false,
          summary:
            'Windows Local Agent is offline on 127.0.0.1. Start `local-agent` on Windows to enable Freefall desktop observation and control.',
          data: { localAgent: status, dispatched: false, executionState: 'failed' },
          evidence: [{ type: 'local_agent', label: 'Offline', detail: status.lastError || 'Not running' }],
          verified: false,
          error: 'LOCAL_AGENT_OFFLINE',
        };
      }

      if (!status.paired) {
        return {
          ok: false,
          summary:
            status.lastError ||
            'Windows Local Agent is running, but ARC_LOCAL_AGENT_TOKEN is missing or does not match.',
          data: { localAgent: status, dispatched: false, executionState: 'failed' },
          evidence: [{ type: 'local_agent', label: 'Unpaired', detail: status.lastError || 'Token mismatch' }],
          verified: false,
          error: 'LOCAL_AGENT_UNPAIRED',
        };
      }

      if (!status.freefallInstalled) {
        return {
          ok: false,
          summary:
            'Windows Local Agent is online, but Freefall MCP (`freefall`) is not installed on this Windows machine.',
          data: { localAgent: status, dispatched: false, executionState: 'failed' },
          evidence: [{ type: 'freefall', label: 'Not Installed', detail: 'Install Freefall v0.2.0+' }],
          verified: false,
          error: 'FREEFALL_NOT_INSTALLED',
        };
      }

      if (isDesktopObservationIntent(input.command)) {
        const vision = await bridge.describeDesktop(input.command);
        if (!vision.ok || !vision.description) {
          return {
            ok: false,
            summary: `Desktop observation failed: ${vision.error || 'No frame description returned.'}`,
            data: { localAgent: status, vision },
            evidence: [{ type: 'freefall', label: 'Observation Failed', detail: vision.error || 'No frame' }],
            verified: false,
            error: vision.error || 'DESKTOP_VISION_FAILED',
          };
        }

        return {
          ok: true,
          summary: vision.description,
          data: { vision, provider: vision.provider, model: vision.model },
          evidence: [
            {
              type: 'freefall',
              label: `Local Vision (${vision.model || 'qwen3.5:4b'})`,
              detail: `${vision.width || '?'}x${vision.height || '?'} (${vision.durationMs || 0}ms)`,
            },
          ],
          verified: true,
        };
      }

      if (!ctx.approvalId) {
        const expectedTarget = extractDesktopOpenTarget(input.command);
        return {
          ok: true,
          summary: 'Desktop execution staged for explicit ARC Guard approval.',
          pendingApproval: {
            category: 'desktop_action',
            riskLevel: 'L3',
            title: `Desktop Task: ${input.command.slice(0, 80)}`,
            summary: input.command,
            actionType: 'freefall.run_task',
            payload: {
              command: input.command,
              mode: 'background',
              ...(expectedTarget ? { expectedTarget } : {}),
            },
            scopeSummary: 'windows:freefall',
          },
          evidence: [{ type: 'guard', label: 'Approval Required', detail: 'L3 desktop control requires confirmation' }],
          verified: false,
        };
      }

      const expectedTarget = extractDesktopOpenTarget(input.command);
      const execRes = await bridge.executeFreefallCommand({
        actionType: 'freefall.run_task',
        approvalId: ctx.approvalId,
        payload: {
          command: input.command,
          mode: 'background',
          taskId: ctx.taskId,
          executionId: ctx.executionId || undefined,
          ...(expectedTarget ? { expectedTarget } : {}),
        },
      });

      const outObj =
        execRes.output && typeof execRes.output === 'object'
          ? (execRes.output as {
              ok?: boolean;
              verified?: boolean;
              actionsDispatched?: boolean;
              summary?: string;
              observed?: string;
              mode?: string;
              state?: string;
              lifecycleState?: string;
              correlationId?: string;
              error?: string;
            })
          : null;

      const verified = Boolean(execRes.ok && outObj && outObj.verified === true);
      const dispatched = outObj
        ? outObj.actionsDispatched !== false
        : execRes.ok;
      const errDetail =
        execRes.error ||
        outObj?.error ||
        (!verified
          ? 'Desktop action finished without post-action screen verification confirming the expected outcome.'
          : undefined);
      const executionState = verified
        ? 'completed'
        : outObj?.lifecycleState === 'timed_out'
          ? 'timed_out'
          : outObj?.lifecycleState === 'cancelled' || outObj?.lifecycleState === 'interrupted'
            ? 'interrupted'
            : outObj && dispatched
              ? 'verification_failed'
              : 'failed';

      return {
        ok: verified,
        summary: verified
          ? outObj?.summary ||
            (outObj?.observed
              ? `Executed & verified via screen observation: ${outObj.observed}`
              : `Executed and verified desktop action via Windows Local Agent.`)
          : `Desktop task failed verification: ${errDetail || outObj?.summary || 'Unknown error'}`,
        data: {
          output: execRes.output || null,
          dispatched,
          executionState,
        },
        evidence: [
          {
            type: 'freefall',
            label: outObj?.mode ? `Freefall (${outObj.mode})` : 'Local Execution',
            detail: verified ? outObj?.observed || outObj?.state || 'Verified on screen' : errDetail,
          },
        ],
        verified,
        error: verified ? undefined : errDetail,
      };
    },
  };

  // G. Document Skill
  const documentSkill: ArcSkill<GenericSkillInput> = {
    id: 'document',
    name: 'Document & Vault Report Skill',
    description: 'Creates structured reports and saves verified documents into ARC Knowledge Vault.',
    version: '1.0.0',
    defaultRiskLevel: 'L2',
    requiredPermissions: [
      {
        actionType: 'document.save_note',
        category: 'tool_execution',
        riskLevel: 'L2',
        requiresApproval: false,
        allowedDirectories: [],
        scopeSummary: 'Save structured note inside user Knowledge Vault',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(input, ctx): Promise<ArcSkillResult> {
      const title =
        typeof input.params?.title === 'string' && input.params.title.trim()
          ? input.params.title.trim().slice(0, 180)
          : `ARC Report · ${input.command.slice(0, 60)}`;
      const body =
        typeof input.params?.content === 'string' && input.params.content.trim()
          ? input.params.content.trim()
          : input.command;

      const note = await repo.insert('notes', ctx.userId, {
        title,
        content: body,
        folder: 'ARC Reports',
        tags: ['arc-os', 'report'],
        is_pinned: false,
      });

      const verifiedReadback = await repo.getById('notes', ctx.userId, note.id);
      return {
        ok: Boolean(verifiedReadback),
        summary: `Saved verified report "${note.title}" to ARC Vault.`,
        data: { noteId: note.id, title: note.title },
        evidence: [
          {
            type: 'vault_note',
            label: note.title,
            detail: `Verified read-back ID: ${note.id}`,
            source: `/vault`,
          },
        ],
        verified: Boolean(verifiedReadback),
      };
    },
  };

  // H. Analytics Skill
  const analyticsSkill: ArcSkill<GenericSkillInput> = {
    id: 'analytics',
    name: 'Personal & Business Analytics Skill',
    description: 'Computes factual progress, study velocity, project completion, and finance summaries from saved records.',
    version: '1.0.0',
    defaultRiskLevel: 'L0',
    requiredPermissions: [
      {
        actionType: 'analytics.compute',
        category: 'tool_execution',
        riskLevel: 'L0',
        requiresApproval: false,
        allowedDirectories: [],
        scopeSummary: 'Read-only metrics calculation over ARC tables',
      },
    ],
    inputSchema: genericCommandInputSchema,
    outputSchema: arcSkillOutputSchema,
    tools: [],
    async execute(_input, ctx): Promise<ArcSkillResult> {
      const [tasks, projects, milestones, subjects, chapters, topics, transactions, budgets] = await Promise.all([
        repo.list('tasks', ctx.userId),
        repo.list('projects', ctx.userId),
        repo.list('milestones', ctx.userId),
        repo.list('subjects', ctx.userId),
        repo.list('chapters', ctx.userId),
        repo.list('topics', ctx.userId),
        repo.list('transactions', ctx.userId),
        repo.list('finance_budgets', ctx.userId),
      ]);

      const projectMetrics = projects.map((p) => ({
        name: p.name,
        progress: calculateProjectProgress(p, milestones, tasks),
      }));
      const syllabus = calculateSyllabusProgress(subjects, chapters, topics);
      const currentMonth = new Date().toISOString().slice(0, 7);
      const finance = calculateFinanceSummary(transactions, budgets, currentMonth);

      return {
        ok: true,
        summary: `Analytics snapshot: ${tasks.length} tasks, ${projects.length} projects, ${syllabus.overallPercent}% syllabus completion, net cashflow ${finance.netCashflow}.`,
        data: {
          tasksCount: tasks.length,
          projectMetrics,
          syllabusCompletionPercent: syllabus.overallPercent,
          finance,
        },
        evidence: [
          {
            type: 'analytics',
            label: 'Repository Metrics',
            detail: `Evaluated ${tasks.length} tasks, ${projects.length} projects, ${transactions.length} transactions`,
          },
        ],
        verified: true,
      };
    },
  };

  registry.register(developerSkill);
  registry.register(researchSkill);
  registry.register(businessSkill);
  registry.register(communicationSkill);
  registry.register(productivitySkill);
  registry.register(computerSkill);
  registry.register(documentSkill);
  registry.register(analyticsSkill);

  return registry;
}
