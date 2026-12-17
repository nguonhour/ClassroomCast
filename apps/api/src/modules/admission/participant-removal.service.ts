import { Injectable } from '@nestjs/common';
import type { MediaAccessResult } from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';

// TODO(D03): a block reaches only rows sharing this browser's
// classroom-scoped reference. Clearing browser data or using another device
// makes a new request the teacher sees and can decline.
// TODO(D27): REMOVE_PARTICIPANT / BLOCK_PARTICIPANT, REQUESTED and the
// progress/result values are candidate vocabulary.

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

/** Marks an operation that had no media access to end. */
const NO_MEDIA = 'NO_MEDIA';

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
    const revocation = await this.livekitRooms.revokeParticipant({
      roomName:
        room?.sfuRoomReference.trim() ||
        `classroom-${params.classroomSessionId}`,
      participantIdentity: `student:${params.participantId}`,
    });
    const confirmed = revocation.status === 'revoked';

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
        await tx.participant.update({
          where: { id: params.participantId },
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
      select: { admissionState: true, removedAt: true, blockedAt: true },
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
      const at =
        rule.to === 'REMOVED' ? participant.removedAt : participant.blockedAt;
      return result({
        status: 'done',
        admissionState: rule.to,
        at: at ?? now,
        mediaAccess:
          existing.externalOperationReference === NO_MEDIA
            ? 'NONE'
            : existing.resultState === 'CONFIRMED'
              ? 'ENDED'
              : 'UNRESOLVED',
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

    const hadMedia = participant.admissionState === 'ADMITTED';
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
    await tx.auditEvent.create({
      data: {
        actorKind: 'USER',
        actorUserId: params.teacherId,
        action: RULES[params.action].operation,
        outcome,
        classroomSessionId: params.classroomSessionId,
        operationId: params.operationId,
      },
    });
  }
}
