import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Refusal for manual RESTORE and a restoring RECONCILE (D04 item 9). */
export const CLASSROOM_OPEN = 'CLASSROOM_OPEN';
/** Refusal for every step of operator recovery (D04 plan review). */
export const RECOVERY_CLASSROOM_OPEN = 'RECOVERY_CLASSROOM_OPEN';

/**
 * Refuses when the lease belongs to an OPEN classroom, so that manual
 * restoration, a restoring reconciliation or operator recovery never removes
 * the restrictions a running class relies on (D04).
 *
 * Call it inside the caller's transaction, after the scope lock that path
 * already takes. The classroom row is read `FOR SHARE`, which follows the
 * lock order (ownership, scope, classroom, target advisory lock) and conflicts
 * with the opening gate's `FOR UPDATE` on the classroom. The caller holds the
 * target ownership row, and the opening gate refuses while one exists, so a
 * class that is not OPEN here cannot open before the caller commits.
 *
 * A lease that is missing, or a recovery attempt without a lease, has no
 * classroom to protect and passes.
 */
export async function refuseIfLeaseClassroomOpen(
  tx: Prisma.TransactionClient,
  leaseId: string | null | undefined,
  code: typeof CLASSROOM_OPEN | typeof RECOVERY_CLASSROOM_OPEN,
): Promise<void> {
  if (!leaseId) return;
  const [classroom] = await tx.$queryRaw<{ state: string }[]>`
    SELECT c.classroom_state AS state
    FROM policy_leases l
    JOIN classroom_sessions c ON c.id = l.classroom_session_id
    WHERE l.id = ${leaseId}::uuid
    FOR SHARE OF c
  `;
  if (classroom?.state === 'OPEN') {
    throw new ConflictException({
      code,
      message:
        'The classroom is open and relies on these restrictions; end the class first',
    });
  }
}
