import {
  computeApprovalPayloadHash,
  createGuardApproval,
  decideGuardApproval,
  verifyAndConsumeApprovedAction,
} from '@/guard/approval-manager';

/**
 * MessagingApprovalManager delegates strictly to ARC Guard's hash-bound
 * approval manager so outgoing messages share the exact centralized security gate.
 */
export const MessagingApprovalManager = {
  computePayloadHash: computeApprovalPayloadHash,
  createApproval: createGuardApproval,
  decideApproval: decideGuardApproval,
  verifyAndConsume: verifyAndConsumeApprovedAction,
};
