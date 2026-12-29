import type { BroadcastAction } from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';

// TODO(D27): the action and outcome vocabularies are provisional.
export type AuditAction =
  | BroadcastAction
  // Classrooms, roster and attendance
  | 'CREATE_CLASSROOM'
  | 'EDIT_CLASSROOM'
  | 'ROTATE_JOIN_CODE'
  | 'START_CLASSROOM'
  | 'BEGIN_CLASSROOM_CLOSURE'
  | 'END_CLASSROOM'
  | 'CANCEL_CLASSROOM'
  | 'CLOSE_CLASSROOM_MEDIA'
  | 'ADD_ROSTER_ENTRY'
  | 'EDIT_ROSTER_ENTRY'
  | 'REMOVE_ROSTER_ENTRY'
  | 'IMPORT_ROSTER'
  | 'MATCH_ATTENDANCE'
  | 'FINALISE_ATTENDANCE'
  | 'CORRECT_ATTENDANCE'
  | 'UNDO_ATTENDANCE_CORRECTION'
  // Participants
  | 'REMOVE_PARTICIPANT'
  | 'BLOCK_PARTICIPANT'
  | 'REVOKE_PARTICIPANT_MEDIA'
  // Restriction profiles and network policy
  | 'CREATE_POLICY_PROFILE'
  | 'UPDATE_POLICY_PROFILE'
  | 'ARCHIVE_POLICY_PROFILE'
  | 'CAPTURE_BASELINE_SNAPSHOT'
  | 'APPLY_POLICY'
  | 'VERIFY_POLICY'
  | 'RESTORE_POLICY'
  | 'VERIFY_POLICY_RESTORATION'
  | 'RECONCILE_FAILED_APPLY'
  | 'RECONCILE_FAILED_RESTORE'
  // Staff accounts
  | 'CREATE_STAFF'
  | 'EDIT_STAFF'
  | 'DISABLE_STAFF'
  | 'CHANGE_STAFF_ROLES'
  // Application settings
  | 'UPDATE_SETTINGS'
  // AdGuard target ownership and operator-assisted recovery
  | RecoveryAuditAction;

export type RecoveryAuditAction =
  | 'POLICY_TARGET_TAKEN_OVER'
  | 'POLICY_TARGET_TAKEOVER_REJECTED'
  | 'RECOVERY_INITIATED'
  | 'RECOVERY_INITIATION_REJECTED'
  | 'RECOVERY_STATE_CHANGED'
  | 'RECOVERY_OWNER_REJECTED'
  | 'RECOVERY_INSPECTION_STARTED'
  | 'RECOVERY_INSPECTION_COMPLETED'
  | 'RECOVERY_INSPECTION_REJECTED'
  | 'RECOVERY_FINDING_DECISION'
  | 'RECOVERY_DECISION_REJECTED'
  | 'RECOVERY_PREFLIGHT_COMPLETED'
  | 'RECOVERY_PREFLIGHT_REJECTED'
  | 'RECOVERY_EXECUTION_STARTED'
  | 'RECOVERY_EXECUTION_COMPLETED'
  | 'RECOVERY_EXECUTION_FAILED'
  | 'RECOVERY_EXECUTION_REJECTED'
  | 'RECOVERY_VERIFICATION_STARTED'
  | 'RECOVERY_VERIFICATION_PASSED'
  | 'RECOVERY_VERIFICATION_FAILED'
  | 'RECOVERY_VERIFICATION_REJECTED'
  | 'RECOVERY_FINALIZATION_STARTED'
  | 'RECOVERY_FINALIZATION_COMPLETED'
  | 'RECOVERY_FINALIZATION_FAILED'
  | 'RECOVERY_FINALIZATION_REJECTED'
  | 'RECOVERY_WRITE_FENCE_ATTESTED'
  | 'RECOVERY_WRITE_FENCE_REJECTED'
  | 'RECOVERY_SUPERSEDED'
  | 'RECOVERY_SUPERSESSION_REJECTED';

/**
 * Versioned recovery evidence. Its shape per action is enforced by the
 * `audit_event_recovery_*` check constraints; it holds IDs, counts, digests
 * and machine codes only, never secrets or AdGuard responses.
 */
export type RecoveryAuditDetails = {
  schemaVersion: 1;
} & Prisma.InputJsonObject;

export type AuditOutcome =
  'REQUESTED' | 'CONFIRMED' | 'DEGRADED' | 'FAILED' | 'UNRESOLVED';

/** A person, or a system or service acting by itself. Never both. */
type AuditActor =
  | {
      actorKind?: 'USER';
      actorUserId: string;
      actorReference?: null;
    }
  | {
      actorKind: 'SYSTEM' | 'SERVICE';
      actorUserId?: null;
      actorReference: string;
    };

/** Typed fields only, so secrets and free-form data cannot be recorded. */
export type AuditRecord = AuditActor & {
  action: AuditAction;
  /** Defaults to CONFIRMED. */
  outcome?: AuditOutcome;
  occurredAt?: Date;
  classroomSessionId?: string | null;
  scopeId?: string | null;
  operationId?: string | null;
  /** Recovery attempts and target ownership only. */
  recoveryAttemptId?: string | null;
  recoveryDetails?: RecoveryAuditDetails;
  /** Attendance corrections only (T16.30). */
  correctionDetails?: {
    rosterEntryId: string;
    oldStatus: string;
    newStatus: string;
    reason: string;
  };
};

/**
 * The one place that writes `AuditEvent` (T16.105). Pass the transaction that
 * makes the change, so a change cannot be saved without its record. Returns
 * the record's ID and time, which recovery evidence refers to.
 */
export async function recordAudit(
  tx: Prisma.TransactionClient,
  record: AuditRecord,
): Promise<{ id: string; occurredAt: Date }> {
  return tx.auditEvent.create({
    data: {
      ...record,
      actorKind: record.actorKind ?? 'USER',
      outcome: record.outcome ?? 'CONFIRMED',
      occurredAt: record.occurredAt ?? new Date(),
    },
  });
}
