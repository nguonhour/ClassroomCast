import { auditClassroom } from '../audit/classroom-audit';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  BroadcastOperationSummary,
  CloseClassroomMediaResponse,
  RoomTerminationOutcome,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import type { AuthenticatedTeacher } from '../auth/teacher-session.guard';
import { RealtimeServer } from '../realtime/realtime.server';
import { recordAudit } from '../audit/audit.service';

const CLOSE_ACTION = 'CLOSE_CLASSROOM_MEDIA';
const MAX_OPERATION_ID_LENGTH = 128;

// TODO(D27): classroom state vocabulary (candidate CREATED/OPEN/ENDING/ENDED)
// is not finalized; update these values if they change.
const CLOSABLE_STATES = ['CREATED', 'OPEN', 'ENDING'];

interface OperationRow {
  id: string;
  operationId: string;
  action: string;
  progressState: string;
  resultState: string;
  requestedVersion: number | null;
  completedAt: Date | null;
}

function toOperationSummary(row: OperationRow): BroadcastOperationSummary {
  return {
    id: row.id,
    operationId: row.operationId,
    action: row.action,
    progressState: row.progressState,
    resultState: row.resultState,
    requestedVersion: row.requestedVersion,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

/**
 * Executes F13 classroom media closure & grant revocation
 * (docs/architecture/02-system-workflows.md F13, D23, D24):
 *
 * 1. Marks `ClassroomSession.classroomState = 'ENDING'` immediately so all
 *    token issuance, stream connect, broadcast control, and join endpoints
 *    reject future requests.
 * 2. Terminates every active LiveKit room for the classroom (`deleteRoom`)
 *    and verifies closure (`listRooms`).
 * 3. Only marks `ClassroomSession = 'ENDED'`, broadcasts `STOPPED`, and
 *    connected participants `DISCONNECTED` after LiveKit confirms termination.
 *    If LiveKit fails or is unreachable, the class remains `ENDING` with
 *    `UNRESOLVED` status so the teacher can safely retry.
 * 4. Preserves all historical rows without physical deletion (D24). Policy
 *    restoration remains a separate lifecycle tracked on `PolicyLease`.
 */
@Injectable()
export class MediaClosureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitRooms: LiveKitRoomService,
    @Optional() private readonly realtime?: RealtimeServer,
  ) {}

  async closeClassroomMedia(params: {
    classroomSessionId: string;
    teacher: AuthenticatedTeacher;
    operationId: string;
    now?: Date;
  }): Promise<CloseClassroomMediaResponse> {
    const operationId = params.operationId.trim();
    if (!operationId || operationId.length > MAX_OPERATION_ID_LENGTH) {
      throw new BadRequestException(
        `operationId must be a non-empty string up to ${MAX_OPERATION_ID_LENGTH} characters`,
      );
    }

    const now = params.now ?? new Date();
    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: {
        id: true,
        teacherId: true,
        classroomState: true,
        endedAt: true,
      },
    });

    if (!classroom) {
      throw new NotFoundException('Classroom session not found');
    }

    if (classroom.teacherId !== params.teacher.userId) {
      throw new ForbiddenException(
        'Only the owning teacher can close media for this classroom',
      );
    }

    // Idempotency check (docs/architecture/05-api-design.md §3).
    const existingOperation = await this.prisma.classOperation.findUnique({
      where: {
        classroomSessionId_operationId: {
          classroomSessionId: classroom.id,
          operationId,
        },
      },
      select: {
        id: true,
        operationId: true,
        action: true,
        progressState: true,
        resultState: true,
        requestedVersion: true,
        completedAt: true,
      },
    });

    if (existingOperation) {
      if (existingOperation.action !== CLOSE_ACTION) {
        throw new ConflictException(
          'Operation ID was already used for a different action',
        );
      }

      return {
        classroomSessionId: classroom.id,
        classroomState: classroom.classroomState,
        endedAt: classroom.endedAt ? classroom.endedAt.toISOString() : null,
        mediaClosureStatus:
          existingOperation.resultState === 'CONFIRMED'
            ? 'CONFIRMED'
            : 'UNRESOLVED',
        terminatedBroadcastCount: 0,
        disconnectedParticipantCount: 0,
        rooms: [],
        operation: toOperationSummary(existingOperation),
        idempotentReplay: true,
      };
    }

    if (classroom.classroomState === 'ENDED') {
      throw new ConflictException('Classroom session has already ended');
    }

    if (!CLOSABLE_STATES.includes(classroom.classroomState)) {
      throw new ConflictException(
        'Classroom session cannot be closed from its current state',
      );
    }

    // F13 step N2: mark ENDING immediately to block all future SFU tokens,
    // joins, and broadcast starts while SFU teardown runs.
    if (classroom.classroomState !== 'ENDING') {
      await this.prisma.$transaction(async (tx) => {
        const transition = await tx.classroomSession.updateMany({
          where: {
            id: classroom.id,
            classroomState: { in: ['CREATED', 'OPEN'] },
          },
          data: {
            classroomState: 'ENDING',
          },
        });
        if (!transition.count)
          throw new ConflictException('Classroom state changed during closure');
        await auditClassroom(
          tx,
          params.teacher.userId,
          classroom.id,
          'BEGIN_CLASSROOM_CLOSURE',
          operationId,
        );
      });
    }

    const activeBroadcasts = await this.prisma.broadcastSession.findMany({
      where: {
        classroomSessionId: classroom.id,
        endedAt: null,
      },
      select: {
        id: true,
        sfuRoomReference: true,
      },
    });

    const roomSet = new Set<string>();
    for (const broadcast of activeBroadcasts) {
      const ref = broadcast.sfuRoomReference.trim();
      if (ref) {
        roomSet.add(ref);
      }
    }
    // Always include the deterministic classroom room so even a teacher who
    // connected before calling START_BROADCAST is terminated on closure.
    roomSet.add(`classroom-${classroom.id}`);

    // F13 step N3: terminate and verify every SFU room outside the DB tx.
    const rooms: RoomTerminationOutcome[] = [];
    for (const roomName of roomSet) {
      const outcome = await this.livekitRooms.terminateRoom({ roomName });
      if (outcome.status === 'terminated') {
        rooms.push({ roomName, status: 'terminated' });
      } else {
        rooms.push({
          roomName,
          status: 'unresolved',
          reason: outcome.reason,
        });
      }
    }

    const confirmedClosed = rooms.every((room) => room.status === 'terminated');
    const resultState: 'CONFIRMED' | 'UNRESOLVED' = confirmedClosed
      ? 'CONFIRMED'
      : 'UNRESOLVED';
    const progressState = confirmedClosed ? 'COMPLETED' : 'FAILED';

    const response = await this.prisma.$transaction(async (tx) => {
      // Concurrent retries can finish out of order. Only the first confirmation sets endedAt.
      const transition = await tx.classroomSession.updateMany({
        where: { id: classroom.id, classroomState: 'ENDING' },
        data: confirmedClosed
          ? { classroomState: 'ENDED', endedAt: now }
          : { classroomState: 'ENDING' },
      });
      if (!transition.count)
        throw new ConflictException('Classroom closure already completed');

      // TODO(CR-02): mark all active classroom viewing grants revoked on
      // closure; ClassroomSession.classroomState remains authoritative.
      await tx.mediaGrant.updateMany({
        where: {
          classroomSessionId: classroom.id,
          revokedAt: null,
          issuedAt: { lte: now },
        },
        data: { revokedAt: now },
      });

      let terminatedBroadcastCount = 0;
      let disconnectedParticipantCount = 0;
      let finalClassroomState = 'ENDING';
      let finalEndedAt: Date | null = null;

      if (confirmedClosed) {
        const stoppedBroadcasts = await tx.broadcastSession.updateMany({
          where: {
            classroomSessionId: classroom.id,
            endedAt: null,
          },
          data: {
            broadcastState: 'STOPPED',
            endedAt: now,
            publicationVersion: { increment: 1 },
          },
        });
        terminatedBroadcastCount = stoppedBroadcasts.count;

        // Disconnect active participants without deleting rows or modifying
        // historical admissionState (D24).
        const disconnectedParticipants = await tx.participant.updateMany({
          where: {
            classroomSessionId: classroom.id,
            connectionState: 'CONNECTED',
          },
          data: {
            connectionState: 'DISCONNECTED',
            lastSeenAt: now,
          },
        });
        disconnectedParticipantCount = disconnectedParticipants.count;

        await auditClassroom(
          tx,
          params.teacher.userId,
          classroom.id,
          'END_CLASSROOM',
          operationId,
        );
        finalClassroomState = 'ENDED';
        finalEndedAt = now;
      } else {
        await tx.broadcastSession.updateMany({
          where: {
            classroomSessionId: classroom.id,
            endedAt: null,
          },
          data: {
            broadcastState: 'UNRESOLVED',
            publicationVersion: { increment: 1 },
          },
        });
      }

      // Classroom-wide operation: participantId and broadcastSessionId are
      // both null (matches class_operation_target_xor_ck in schema.prisma).
      const operation = await tx.classOperation.create({
        data: {
          classroomSessionId: classroom.id,
          participantId: null,
          broadcastSessionId: null,
          operationId,
          action: CLOSE_ACTION,
          progressState,
          resultState,
          requestedVersion: null,
          startedAt: now,
          completedAt: now,
          verifiedAt: confirmedClosed ? now : null,
        },
        select: {
          id: true,
          operationId: true,
          action: true,
          progressState: true,
          resultState: true,
          requestedVersion: true,
          completedAt: true,
        },
      });

      await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: params.teacher.userId,
        action: CLOSE_ACTION,
        outcome: resultState,
        classroomSessionId: classroom.id,
        operationId,
        occurredAt: now,
      });

      return {
        classroomSessionId: classroom.id,
        classroomState: finalClassroomState,
        endedAt: finalEndedAt ? finalEndedAt.toISOString() : null,
        mediaClosureStatus: resultState,
        terminatedBroadcastCount,
        disconnectedParticipantCount,
        rooms,
        operation: toOperationSummary(operation),
        idempotentReplay: false,
      };
    });

    if (this.realtime && activeBroadcasts.length > 0) {
      await this.realtime.notifyBroadcastState({
        classroomSessionId: classroom.id,
        broadcastId: activeBroadcasts[0]?.id ?? null,
        state: confirmedClosed ? 'STOPPED' : 'FAILED',
        publicationVersion: null,
        occurredAt: now.toISOString(),
      });
    }

    return response;
  }
}
