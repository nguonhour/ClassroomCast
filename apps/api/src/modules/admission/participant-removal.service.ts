import { Injectable } from '@nestjs/common';
import type { MediaAccessResult } from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import { REVOKE_ACTION } from '../broadcast/participant-media-revocation.service';
import { recordAudit } from '../audit/audit.service';

// TODO(D03): a block reaches only rows sharing this browser's
// classroom-scoped reference. Clearing browser data or using another device
// makes a new request the teacher sees and can decline.
// TODO(D27): REMOVE_PARTICIPANT / BLOCK_PARTICIPANT, REQUESTED and the
// progress/result values are candidate vocabulary. Class closure records its
// start as a separate action (BEGIN_CLASSROOM_CLOSURE); here one action is
// audited as REQUESTED, then CONFIRMED or UNRESOLVED. Align when D27 settles.

export type RemovalAction = 'REMOVE' | 'BLOCK';

export type RemovalResult =
  | {
      status: 'done';
      admissionState: 'REMOVED' | 'BLOCKED';
      at: Date;
      mediaAccess: MediaAccessResult;
      operationId: string;
    }
  | {
      status:
        | 'not_found'
        | 'not_owner'
        | 'class_not_open'
        | 'not_allowed'
        | 'operation_id_reused';
    };

const RULES = {
  REMOVE: {
    from: ['ADMITTED'],
    to: 'REMOVED',
    operation: 'REMOVE_PARTICIPANT',
  },
  BLOCK: {
    from: ['ADMITTED', 'REMOVED', 'REJECTED'],
    to: 'BLOCKED',
    operation: 'BLOCK_PARTICIPANT',
  },
} as const;

/** Removal and blocking apply while the class is created or open. */
const ACTIVE_CLASS_STATES = ['CREATED', 'OPEN'];

/**
 * Marks an operation that had no media access to end.
 * TODO(D27): stored in `externalOperationReference`, which the database
 * design reserves for an SFU/provider operation ID. No field or result state
 * says "nothing to revoke" yet; replace this marker once D27 settles one.
 */
const NO_MEDIA = 'NO_MEDIA';

/**
 * The class operations that end a participant's media access: a remove, a
 * block, or a later media revoke (T16.06) that tries again.
 */
export const MEDIA_ENDING_OPERATIONS = [
  RULES.REMOVE.operation,
  RULES.BLOCK.operation,
  REVOKE_ACTION,
] as const;

/** What one of those operations says about the student's media access. */
export function mediaAccessOf(operation: {
  resultState: string;
  externalOperationReference: string | null;
}): MediaAccessResult {
  if (operation.externalOperationReference === NO_MEDIA) return 'NONE';
  return operation.resultState === 'CONFIRMED' ? 'ENDED' : 'UNRESOLVED';
}

type Params = {
  teacherId: string;
  classroomSessionId: string;
  participantId: string;
  action: RemovalAction;
  operationId: string;
  now?: Date;
};

type Locked =
  | { kind: 'result'; result: RemovalResult }
  | { kind: 'revoke'; operationRowId: string };

/**
 * The owning teacher removes (T16.03) or blocks (T16.04) a participant.
 *
 * The new state, the class operation and an audit event commit together
 * under the class-row lock, so concurrent actions on one student run one
 * after another. A student who held media access is then disconnected from
 * LiveKit outside the transaction (D23, BR08); the operation records
 * whether that was confirmed. A failure stays UNRESOLVED and the new state
 * stands: the student never gets new media credentials either way.
 *
 * TODO(T16.06–T16.08): nothing retries an UNRESOLVED operation, or one left
 * IN_PROGRESS/PENDING when the process stopped between the two
 * transactions. Such operations read as UNRESOLVED (see `mediaAccessOf`);
 * recovery and stream verification belong to those tasks.
 */
@Injectable()
export class ParticipantRemovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitRooms: LiveKitRoomService,
  ) {}

  async apply(params: Params): Promise<RemovalResult> {
    const now = params.now ?? new Date();
    const rule = RULES[params.action];

    const locked = await this.prisma.$transaction((tx): Promise<Locked> =>
      this.changeState(tx, params, now),
    );
    if (locked.kind === 'result') return locked.result;

    const room = await this.prisma.broadcastSession.findFirst({
      where: { classroomSessionId: params.classroomSessionId, endedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { sfuRoomReference: true },
    });
    const roomName =
      room?.sfuRoomReference.trim() || `classroom-${params.classroomSessionId}`;
    const participantIdentity = `student:${params.participantId}`;
    const revocation = await this.livekitRooms.revokeParticipant({
      roomName,
      participantIdentity,
    });
    const verification =
      revocation.status === 'revoked'
        ? await this.livekitRooms.verifyParticipantAbsent({
            roomName,
            participantIdentity,
          })
        : { status: 'unreachable' as const };
    const confirmed =
      revocation.status === 'revoked' && verification.status === 'absent';

    await this.prisma.$transaction(async (tx) => {
      await tx.classOperation.update({
        where: { id: locked.operationRowId },
        data: confirmed
          ? {
              progressState: 'COMPLETED',
              resultState: 'CONFIRMED',
              completedAt: now,
              verifiedAt: now,
            }
          : {
              progressState: 'FAILED',
              resultState: 'UNRESOLVED',
              completedAt: now,
            },
      });
      if (confirmed) {
        // Outside the first lock: skip a student who asked again and was
        // let back in while the media server answered.
        await tx.participant.updateMany({
          where: { id: params.participantId, admissionState: rule.to },
          data: { connectionState: 'DISCONNECTED', lastSeenAt: now },
        });
      }
      await this.audit(tx, params, confirmed ? 'CONFIRMED' : 'UNRESOLVED');
    });

    return {
      status: 'done',
      admissionState: rule.to,
      at: now,
      mediaAccess: confirmed ? 'ENDED' : 'UNRESOLVED',
      operationId: params.operationId,
    };
  }

  private async changeState(
    tx: Prisma.TransactionClient,
    params: Params,
    now: Date,
  ): Promise<Locked> {
    const result = (value: RemovalResult): Locked => ({
      kind: 'result',
      result: value,
    });
    const rule = RULES[params.action];

    const [classroom] = await tx.$queryRaw<
      { teacher_id: string; classroom_state: string }[]
    >`
      SELECT teacher_id, classroom_state
      FROM classroom_sessions
      WHERE id = ${params.classroomSessionId}::uuid
      FOR UPDATE`;
    if (!classroom) return result({ status: 'not_found' });
    if (classroom.teacher_id !== params.teacherId) {
      return result({ status: 'not_owner' });
    }

    const participant = await tx.participant.findFirst({
      where: {
        id: params.participantId,
        classroomSessionId: params.classroomSessionId,
      },
      select: { admissionState: true },
    });

    // Checked under the lock, so a retry that raced its own first request
    // sees the operation the first one wrote.
    const existing = await tx.classOperation.findUnique({
      where: {
        classroomSessionId_operationId: {
          classroomSessionId: params.classroomSessionId,
          operationId: params.operationId,
        },
      },
      select: {
        action: true,
        participantId: true,
        resultState: true,
        externalOperationReference: true,
        startedAt: true,
      },
    });
    if (existing) {
      if (
        existing.action !== rule.operation ||
        existing.participantId !== params.participantId ||
        !participant
      ) {
        return result({ status: 'operation_id_reused' });
      }
      // A replay describes the original operation, not the student's
      // current state: they may have asked to join again since.
      return result({
        status: 'done',
        admissionState: rule.to,
        at: existing.startedAt,
        mediaAccess: mediaAccessOf(existing),
        operationId: params.operationId,
      });
    }

    if (!ACTIVE_CLASS_STATES.includes(classroom.classroom_state)) {
      return result({ status: 'class_not_open' });
    }
    if (!participant) return result({ status: 'not_found' });
    if (
      !(rule.from as readonly string[]).includes(participant.admissionState)
    ) {
      return result({ status: 'not_allowed' });
    }

    await tx.participant.update({
      where: { id: params.participantId },
      data:
        rule.to === 'REMOVED'
          ? { admissionState: 'REMOVED', removedAt: now }
          : { admissionState: 'BLOCKED', blockedAt: now },
    });

    // Revoke all active viewing grants atomically with removal/blocking so the
    // participant immediately loses media credentials even if SFU verification
    // is delayed or unresolved (T16.06, T17.03, BR08).
    await tx.mediaGrant.updateMany({
      where: {
        classroomSessionId: params.classroomSessionId,
        participantId: params.participantId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    // An admitted student holds media access. So may one whose earlier
    // remove, block or revoke was not confirmed by the media server (D23).
    const hadMedia =
      participant.admissionState === 'ADMITTED' ||
      (await tx.classOperation.findFirst({
        where: {
          classroomSessionId: params.classroomSessionId,
          participantId: params.participantId,
          action: { in: [...MEDIA_ENDING_OPERATIONS] },
          resultState: { not: 'CONFIRMED' },
        },
        select: { id: true },
      })) !== null;
    const operation = await tx.classOperation.create({
      data: {
        classroomSessionId: params.classroomSessionId,
        participantId: params.participantId,
        operationId: params.operationId,
        action: rule.operation,
        startedAt: now,
        ...(hadMedia
          ? { progressState: 'IN_PROGRESS', resultState: 'PENDING' }
          : {
              progressState: 'COMPLETED',
              resultState: 'CONFIRMED',
              completedAt: now,
              externalOperationReference: NO_MEDIA,
            }),
      },
      select: { id: true },
    });

    if (!hadMedia) {
      await this.audit(tx, params, 'CONFIRMED');
      return result({
        status: 'done',
        admissionState: rule.to,
        at: now,
        mediaAccess: 'NONE',
        operationId: params.operationId,
      });
    }

    await this.audit(tx, params, 'REQUESTED');
    return { kind: 'revoke', operationRowId: operation.id };
  }

  private async audit(
    tx: Prisma.TransactionClient,
    params: Params,
    outcome: 'REQUESTED' | 'CONFIRMED' | 'UNRESOLVED',
  ) {
    await recordAudit(tx, {
      actorKind: 'USER',
      actorUserId: params.teacherId,
      action: RULES[params.action].operation,
      outcome,
      classroomSessionId: params.classroomSessionId,
      operationId: params.operationId,
    });
  }
}
