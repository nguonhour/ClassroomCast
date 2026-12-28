import { HttpException } from '@nestjs/common';
import type { PrismaService } from '../../common/database/prisma.service';

export type RecoveryRejectionAction =
  | 'RECOVERY_INSPECTION_REJECTED'
  | 'RECOVERY_DECISION_REJECTED'
  | 'RECOVERY_PREFLIGHT_REJECTED'
  | 'RECOVERY_EXECUTION_REJECTED'
  | 'RECOVERY_VERIFICATION_REJECTED'
  | 'RECOVERY_FINALIZATION_REJECTED'
  | 'RECOVERY_WRITE_FENCE_REJECTED'
  | 'RECOVERY_SUPERSESSION_REJECTED';

const CODE = /^[A-Z0-9_]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A stable machine code only: never messages, reasons, URLs or AdGuard errors. */
export function rejectionCode(error: unknown): {
  code: string;
  httpStatus: number;
} {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    const code =
      typeof response === 'object' &&
      response !== null &&
      'code' in response &&
      typeof response.code === 'string' &&
      CODE.test(response.code)
        ? response.code
        : 'UNSPECIFIED';
    return { code, httpStatus: error.getStatus() };
  }
  return { code: 'UNEXPECTED_ERROR', httpStatus: 500 };
}

/**
 * Best-effort audit of a rejected recovery request. It is written only when
 * the referenced attempt exists in the referenced scope, so the record can
 * neither violate a foreign key nor attach to another scope's attempt. A
 * failure to audit never replaces the original rejection.
 */
export async function auditRecoveryRejection(
  db: PrismaService,
  input: {
    actorId: string;
    scopeId: string;
    attemptId: string;
    action: RecoveryRejectionAction;
    error: unknown;
    inspectionRevision?: unknown;
    findingId?: unknown;
    planId?: unknown;
  },
): Promise<void> {
  if (!UUID.test(input.scopeId) || !UUID.test(input.attemptId)) return;
  const { code, httpStatus } = rejectionCode(input.error);
  try {
    const attempt = await db.policyRecoveryAttempt.findFirst({
      where: { id: input.attemptId, scopeId: input.scopeId },
      select: { id: true },
    });
    if (!attempt) return;
    await db.auditEvent.create({
      data: {
        actorKind: 'USER',
        actorUserId: input.actorId,
        scopeId: input.scopeId,
        recoveryAttemptId: input.attemptId,
        action: input.action,
        outcome: 'FAILED',
        recoveryDetails: {
          schemaVersion: 1,
          code,
          httpStatus,
          ...(typeof input.inspectionRevision === 'number' &&
          Number.isSafeInteger(input.inspectionRevision)
            ? { inspectionRevision: input.inspectionRevision }
            : {}),
          ...(typeof input.findingId === 'string' && UUID.test(input.findingId)
            ? { findingId: input.findingId }
            : {}),
          ...(typeof input.planId === 'string' && UUID.test(input.planId)
            ? { planId: input.planId }
            : {}),
        },
      },
    });
  } catch {
    // The original rejection is the result; an audit failure must not replace it.
  }
}
