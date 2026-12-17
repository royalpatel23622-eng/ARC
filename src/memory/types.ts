import { z } from 'zod';
import type {
  ArcMemoryCategory,
  ArcMemoryRecord,
  ArcMemoryRetentionPolicy,
} from '@/lib/types';

export const ARC_MEMORY_CATEGORIES: readonly ArcMemoryCategory[] = [
  'profile',
  'preferences',
  'project',
  'episodic',
  'knowledge',
] as const;

export const ARC_MEMORY_RETENTION_POLICIES: readonly ArcMemoryRetentionPolicy[] = [
  'permanent',
  '90d',
  '30d',
  'session',
] as const;

export const createMemorySchema = z.object({
  category: z.enum(['profile', 'preferences', 'project', 'episodic', 'knowledge']),
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(6000),
  tags: z.array(z.string().trim().min(1).max(40)).max(15).optional().default([]),
  provenanceType: z
    .enum(['manual', 'conversation', 'task', 'integration', 'system'])
    .optional()
    .default('manual'),
  provenanceId: z.string().max(120).nullable().optional().default(null),
  confidence: z.number().min(0).max(1).optional().default(0.9),
  retentionPolicy: z
    .enum(['permanent', '90d', '30d', 'session'])
    .optional()
    .default('permanent'),
  pinned: z.boolean().optional().default(false),
});

export type CreateMemoryInput = z.infer<typeof createMemorySchema>;

export const updateMemorySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().trim().min(1).max(6000).optional(),
  category: z.enum(['profile', 'preferences', 'project', 'episodic', 'knowledge']).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
  confidence: z.number().min(0).max(1).optional(),
  retentionPolicy: z.enum(['permanent', '90d', '30d', 'session']).optional(),
  pinned: z.boolean().optional(),
});

export type UpdateMemoryInput = z.infer<typeof updateMemorySchema>;

export interface RankedMemoryResult {
  memory: ArcMemoryRecord;
  score: number;
  matchedTerms: string[];
}
