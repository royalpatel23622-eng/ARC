import type { ArcTaskStatus } from '@/core/contracts';

const ALLOWED_TRANSITIONS: Record<ArcTaskStatus, ReadonlySet<ArcTaskStatus>> = {
  created: new Set(['planning', 'cancelled', 'failed']),
  planning: new Set([
    'awaiting_approval',
    'executing',
    'completed',
    'failed',
    'cancelled',
    'interrupted',
  ]),
  awaiting_approval: new Set(['approved', 'cancelled', 'failed', 'interrupted']),
  approved: new Set(['executing', 'cancelled', 'failed', 'interrupted']),
  executing: new Set(['verifying', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'interrupted']),
  verifying: new Set(['completed', 'failed', 'interrupted', 'cancelled']),
  completed: new Set([]),
  failed: new Set(['planning', 'approved', 'cancelled']),
  cancelled: new Set([]),
  interrupted: new Set(['planning', 'approved', 'executing', 'cancelled', 'failed']),
};

const TERMINAL_STATUSES: ReadonlySet<ArcTaskStatus> = new Set(['completed', 'cancelled']);

export class InvalidTaskTransitionError extends Error {
  readonly from: ArcTaskStatus;
  readonly to: ArcTaskStatus;

  constructor(from: ArcTaskStatus, to: ArcTaskStatus) {
    super(`Invalid ARC task transition from "${from}" to "${to}".`);
    this.name = 'InvalidTaskTransitionError';
    this.from = from;
    this.to = to;
  }
}

export function canTransitionTask(from: ArcTaskStatus, to: ArcTaskStatus): boolean {
  if (from === to) return false;
  return ALLOWED_TRANSITIONS[from]?.has(to) ?? false;
}

export function assertTaskTransition(from: ArcTaskStatus, to: ArcTaskStatus): void {
  if (!canTransitionTask(from, to)) {
    throw new InvalidTaskTransitionError(from, to);
  }
}

export function isTerminalTaskStatus(status: ArcTaskStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

export function listAllowedNextTaskStatuses(from: ArcTaskStatus): ArcTaskStatus[] {
  return Array.from(ALLOWED_TRANSITIONS[from] || []);
}
