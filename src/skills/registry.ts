import { z } from 'zod';
import type { ArcExecutionContext, ArcSkill, ArcSkillResult } from '@/core/contracts';

export const arcSkillOutputSchema: z.ZodType<ArcSkillResult> = z.object({
  ok: z.boolean(),
  summary: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
  evidence: z.array(
    z.object({
      type: z.string(),
      label: z.string(),
      detail: z.string().optional(),
      source: z.string().optional(),
    })
  ),
  pendingApproval: z
    .object({
      category: z.enum([
        'tool_execution',
        'desktop_action',
        'messaging_send',
        'email_send',
        'file_write',
        'deletion',
        'automation',
      ]),
      riskLevel: z.enum(['L0', 'L1', 'L2', 'L3', 'L4', 'L5']),
      title: z.string(),
      summary: z.string(),
      actionType: z.string(),
      payload: z.record(z.string(), z.unknown()),
      scopeSummary: z.string(),
    })
    .nullable()
    .optional(),
  verified: z.boolean(),
  error: z.string().optional(),
});

export class ArcSkillRegistry {
  private readonly skills = new Map<string, ArcSkill>();

  register(skill: ArcSkill): void {
    this.skills.set(skill.id, skill);
  }

  get(skillId: string): ArcSkill | null {
    return this.skills.get(skillId) || null;
  }

  list(): ArcSkill[] {
    return Array.from(this.skills.values());
  }

  listSummaries(): Array<{
    id: string;
    name: string;
    description: string;
    defaultRiskLevel: string;
  }> {
    return this.list().map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      defaultRiskLevel: s.defaultRiskLevel,
    }));
  }

  async invoke(
    skillId: string,
    rawInput: unknown,
    ctx: ArcExecutionContext
  ): Promise<ArcSkillResult> {
    const skill = this.skills.get(skillId);
    if (!skill) {
      return {
        ok: false,
        summary: `Skill "${skillId}" is not registered.`,
        evidence: [],
        verified: false,
        error: 'SKILL_NOT_FOUND',
      };
    }

    const parsedInput = skill.inputSchema.safeParse(rawInput);
    if (!parsedInput.success) {
      return {
        ok: false,
        summary: `Invalid input for skill "${skill.name}": ${parsedInput.error.issues[0]?.message || 'Schema error'}`,
        evidence: [],
        verified: false,
        error: 'INVALID_SKILL_INPUT',
      };
    }

    const result = await skill.execute(parsedInput.data, ctx);
    const validatedOutput = skill.outputSchema.safeParse(result);
    if (!validatedOutput.success) {
      return {
        ok: false,
        summary: `Skill "${skill.name}" produced invalid output contract.`,
        evidence: [],
        verified: false,
        error: 'INVALID_SKILL_OUTPUT',
      };
    }
    return validatedOutput.data;
  }
}
