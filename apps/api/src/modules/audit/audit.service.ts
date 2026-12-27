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
  | 'UPDATE_SETTINGS';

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
 * makes the change, so a change cannot be saved without its record.
 */
export async function recordAudit(
  tx: Prisma.TransactionClient,
  record: AuditRecord,
): Promise<void> {
  await tx.auditEvent.create({
    data: {
      ...record,
      actorKind: record.actorKind ?? 'USER',
      outcome: record.outcome ?? 'CONFIRMED',
      occurredAt: record.occurredAt ?? new Date(),
    },
  });
}
