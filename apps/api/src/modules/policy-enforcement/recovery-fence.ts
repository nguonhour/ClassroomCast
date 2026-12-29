import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const WRITE_FENCE_EVENT = 'RECOVERY_WRITE_FENCE_ATTESTED';

const details = (value: Prisma.JsonValue | null | undefined) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export interface WriteFenceState {
  /** Uncertain executions (AdGuard may have changed) with no fence yet. */
  unfenced: string[];
  fenceCount: number;
  /** Highest inspection revision completed before any fence; null if none. */
  latestFenceRevision: number | null;
}

/**
 * H1: a timed-out or failed AdGuard write may still be applied later. After
 * such an execution (RECOVERY_EXECUTION_FAILED with adguardMayHaveChanged),
 * the attempt needs a write fence: fresh operator attestations that the
 * issuing API workers stopped and AdGuard was stopped and restarted. Only an
 * inspection that completes after the fence (a higher revision) may plan the
 * next execution. Ordering uses inspection revisions, never timestamps.
 */
export async function writeFenceState(
  tx: Prisma.TransactionClient,
  attemptId: string,
): Promise<WriteFenceState> {
  const events = await tx.auditEvent.findMany({
    where: {
      recoveryAttemptId: attemptId,
      action: { in: ['RECOVERY_EXECUTION_FAILED', WRITE_FENCE_EVENT] },
    },
    select: { action: true, recoveryDetails: true },
  });
  const uncertain = events
    .filter(
      (e) =>
        e.action === 'RECOVERY_EXECUTION_FAILED' &&
        details(e.recoveryDetails)?.adguardMayHaveChanged !== false,
    )
    // A malformed record cannot be matched by a fence, so it stays blocking.
    .map((e) => {
      const id = details(e.recoveryDetails)?.executionId;
      return typeof id === 'string' ? id : '';
    });
  const fences = events
    .filter((e) => e.action === WRITE_FENCE_EVENT)
    .map((e) => details(e.recoveryDetails) ?? {});
  const fenced = new Set(
    fences.flatMap((f) =>
      Array.isArray(f.executionIds)
        ? f.executionIds.filter((id): id is string => typeof id === 'string')
        : [],
    ),
  );
  const revisions = fences.map((f) =>
    typeof f.inspectionRevisionAtFence === 'number' &&
    Number.isSafeInteger(f.inspectionRevisionAtFence)
      ? f.inspectionRevisionAtFence
      : Number.MAX_SAFE_INTEGER,
  );
  return {
    unfenced: [...new Set(uncertain.filter((id) => !fenced.has(id)))],
    fenceCount: fences.length,
    latestFenceRevision: revisions.length ? Math.max(...revisions) : null,
  };
}

/**
 * Refuse while an uncertain execution is unfenced and, given a revision,
 * refuse an inspection revision that does not postdate the latest fence.
 */
export async function assertWriteFenced(
  tx: Prisma.TransactionClient,
  attemptId: string,
  inspectionRevision?: number,
): Promise<WriteFenceState> {
  const state = await writeFenceState(tx, attemptId);
  if (
    state.unfenced.length ||
    (inspectionRevision !== undefined &&
      state.latestFenceRevision !== null &&
      inspectionRevision <= state.latestFenceRevision)
  )
    throw new ConflictException({ code: 'RECOVERY_WRITE_FENCE_REQUIRED' });
  return state;
}
