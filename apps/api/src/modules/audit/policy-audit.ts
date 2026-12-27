import type { Prisma } from '@prisma/client';
import {
  recordAudit,
  type AuditAction,
  type AuditOutcome,
} from './audit.service';

export type PolicyAuditAction = Extract<
  AuditAction,
  | 'CAPTURE_BASELINE_SNAPSHOT'
  | 'APPLY_POLICY'
  | 'VERIFY_POLICY'
  | 'RESTORE_POLICY'
  | 'VERIFY_POLICY_RESTORATION'
  | 'RECONCILE_FAILED_APPLY'
  | 'RECONCILE_FAILED_RESTORE'
>;

export type PolicyAuditOutcome = Exclude<AuditOutcome, 'REQUESTED'>;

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
  const actor =
    input.actorKind === 'SERVICE'
      ? {
          actorKind: input.actorKind,
          actorUserId: null,
          actorReference: input.actorReference ?? 'policy-enforcement-service',
        }
      : { actorUserId: input.actorUserId!, actorReference: null };
  await recordAudit(db, {
    ...actor,
    action: input.action,
    outcome: input.outcome,
    classroomSessionId: input.classroomSessionId ?? null,
    scopeId: input.scopeId,
    operationId: input.operationId ?? null,
  });
}
