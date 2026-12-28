import type { Prisma } from '@prisma/client';
import { recordAudit, type AuditAction } from './audit.service';

type LifecycleAction = Extract<
  AuditAction,
  | `${string}_CLASSROOM`
  | `${string}_CLASSROOM_CLOSURE`
  | 'ROTATE_JOIN_CODE'
  | `${string}_ROSTER_ENTRY`
  | 'IMPORT_ROSTER'
  | `${string}ATTENDANCE${string}`
>;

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
  await recordAudit(tx, {
    actorUserId,
    classroomSessionId,
    action,
    operationId: typeof args[0] === 'string' ? args[0] : undefined,
    correctionDetails: typeof args[0] === 'object' ? args[0] : undefined,
  });
}
