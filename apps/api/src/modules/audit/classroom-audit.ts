import type { Prisma } from '@prisma/client';

// TODO(D27): keep lifecycle labels local until the audit vocabulary is finalized.
type LifecycleAction =
  | 'CREATE_CLASSROOM'
  | 'EDIT_CLASSROOM'
  | 'ROTATE_JOIN_CODE'
  | 'START_CLASSROOM'
  | 'BEGIN_CLASSROOM_CLOSURE'
  | 'END_CLASSROOM'
  | 'CANCEL_CLASSROOM'
  | 'ADD_ROSTER_ENTRY'
  | 'EDIT_ROSTER_ENTRY'
  | 'REMOVE_ROSTER_ENTRY'
  | 'IMPORT_ROSTER'
  | 'MATCH_ATTENDANCE'
  | 'FINALISE_ATTENDANCE'
  | 'CORRECT_ATTENDANCE'
  | 'UNDO_ATTENDANCE_CORRECTION';

// Use the caller's transaction so a failed write cannot leave an unaudited change.
export async function auditClassroom(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  classroomSessionId: string,
  action: LifecycleAction,
  ...args:
    | [operationId?: string]
    | [
        details: {
          rosterEntryId: string;
          oldStatus: string;
          newStatus: string;
          reason: string;
        },
      ]
) {
  await tx.auditEvent.create({
    data: {
      actorKind: 'USER',
      actorUserId,
      classroomSessionId,
      action,
      operationId: typeof args[0] === 'string' ? args[0] : undefined,
      correctionDetails: typeof args[0] === 'object' ? args[0] : undefined,
      occurredAt: new Date(),
      outcome: 'CONFIRMED',
    },
  });
}
