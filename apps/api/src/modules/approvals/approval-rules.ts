import type { ApprovalDecision, BookingStatus, UserRole } from '@sjbit/shared';
import { ApiException } from '../../common/errors';

export type ClientDecisionInput = 'APPROVED' | 'REJECTED' | 'CHANGES';

export interface ApprovalDecisionGuardInput {
  actorId: string;
  actorRole: UserRole;
  assignedApproverId: string | null;
  bookingRequesterId: string;
  bookingStatus: BookingStatus;
  stepDecision: ApprovalDecision;
  stepOrder: number;
  currentPendingStepOrder: number | null;
  decision: ClientDecisionInput;
  comment?: string | null;
}

/** Strips HTML angle brackets and control chars from approval comments cleanly. */
export function cleanApprovalComment(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let out = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (ch === '<' || ch === '>') continue;
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      out += ch;
    }
  }
  const trimmed = out.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Enforces order, role ownership, anti-self-approval, and mandatory reject/changes/override reasons. */
export function assertApproverCanDecide(input: ApprovalDecisionGuardInput): void {
  if (input.actorId === input.bookingRequesterId) {
    throw new ApiException('FORBIDDEN', 'Nobody may approve or decide their own booking request.');
  }

  if (input.bookingStatus !== 'UNDER_REVIEW') {
    throw new ApiException(
      'INVALID_STATE_TRANSITION',
      `Booking cannot receive approval decisions while in ${input.bookingStatus} status.`,
    );
  }

  if (input.stepDecision !== 'PENDING') {
    throw new ApiException('INVALID_STATE_TRANSITION', 'This approval step has already been decided.');
  }

  if (input.currentPendingStepOrder === null || input.stepOrder !== input.currentPendingStepOrder) {
    throw new ApiException('INVALID_STATE_TRANSITION', 'Earlier approval steps must be completed first.');
  }

  const isAdmin = input.actorRole === 'ADMIN' || input.actorRole === 'SUPER_ADMIN';
  const isAssigned = input.assignedApproverId === input.actorId;

  if (!isAssigned && !isAdmin) {
    throw new ApiException('FORBIDDEN', 'Only the assigned approver for this step or an admin override may act.');
  }

  const trimmed = (input.comment ?? '').trim();
  if ((input.decision === 'REJECTED' || input.decision === 'CHANGES') && trimmed.length === 0) {
    throw new ApiException('VALIDATION_FAILED', 'A reason or comment is required when rejecting or requesting changes.', [
      { path: 'body.comment', message: 'Comment is required' },
    ]);
  }

  if (isAdmin && !isAssigned && trimmed.length === 0) {
    throw new ApiException('VALIDATION_FAILED', 'Admin overrides require a documented reason in comment.', [
      { path: 'body.comment', message: 'Override reason is required' },
    ]);
  }
}

/** Determines the target status immediately after the final step grants APPROVED. */
export function nextStatusAfterFinalApproval(input: {
  pricePaise: number;
  depositPaise: number;
}): 'PAYMENT_PENDING' | 'CONFIRMED' {
  return input.pricePaise > 0 || input.depositPaise > 0 ? 'PAYMENT_PENDING' : 'CONFIRMED';
}
