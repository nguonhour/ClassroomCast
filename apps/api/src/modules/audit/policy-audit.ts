import type { Prisma } from '@prisma/client';

// TODO(D27): audit action and outcome vocabularies remain provisional pending
// final D27 approval.
export type PolicyAuditAction =
  | 'CAPTURE_BASELINE_SNAPSHOT'
  | 'APPLY_POLICY'
  | 'VERIFY_POLICY'
  | 'RESTORE_POLICY'
  | 'VERIFY_POLICY_RESTORATION'
  | 'RECONCILE_FAILED_APPLY'
  | 'RECONCILE_FAILED_RESTORE';

export type PolicyAuditOutcome =
  'CONFIRMED' | 'DEGRADED' | 'FAILED' | 'UNRESOLVED';

export interface PolicyAuditInput {
  actorKind?: 'USER' | 'SERVICE';
  actorUserId?: string;
  actorReference?: string;
  action: PolicyAuditAction;
  outcome: PolicyAuditOutcome;
  classroomSessionId?: string;
  scopeId: string;
  operationId?: string;
}

/**
 * Writes an append-only policy `AuditEvent` without secrets or credentials.
 */
export async function auditPolicyEvent(
  db: Prisma.TransactionClient,
  input: PolicyAuditInput,
): Promise<void> {
  const actorKind = input.actorKind ?? 'USER';
  await db.auditEvent.create({
    data: {
      actorKind,
      actorUserId: actorKind === 'USER' ? input.actorUserId : null,
      actorReference:
        actorKind === 'USER'
          ? null
          : (input.actorReference ?? 'policy-enforcement-service'),
      action: input.action,
      outcome: input.outcome,
      classroomSessionId: input.classroomSessionId ?? null,
      scopeId: input.scopeId,
      operationId: input.operationId ?? null,
      occurredAt: new Date(),
    },
  });
}
