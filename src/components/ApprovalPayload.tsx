import type { AiPendingAction } from '@/lib/types';

export function ApprovalPayload({ action }: { action: AiPendingAction }) {
  return (
    <div className="min-w-0 space-y-1">
      <strong>{action.type.replaceAll('_', ' ')}</strong>
      <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(action.payload, null, 2)}</pre>
    </div>
  );
}
