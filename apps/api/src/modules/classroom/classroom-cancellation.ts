import type { Prisma } from '@prisma/client';

/**
 * A cancellation of an unstarted class is recorded as a classroom-wide
 * `ClassOperation` with this action. It stays `PENDING` while the class's
 * policy lease is restored (and across retries), so ending the class or
 * closing its media can never turn it into an ordinary end.
 * TODO(D27): the class-operation action and state vocabularies are provisional.
 */
export const CANCEL_CLASSROOM_ACTION = 'CANCEL_CLASSROOM';

export function findPendingCancellation(
  tx: Prisma.TransactionClient,
  classroomSessionId: string,
) {
  return tx.classOperation.findFirst({
    where: {
      classroomSessionId,
      action: CANCEL_CLASSROOM_ACTION,
      resultState: 'PENDING',
    },
    select: { id: true, operationId: true },
  });
}
