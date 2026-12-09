import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  BroadcastAction,
  BroadcastActionResponse,
  BroadcastOperationSummary,
  BroadcastStatusResponse,
  BroadcastSummary,
  BroadcastVerificationResponse,
} from '@classroomcast/shared';
import { PrismaService } from '../../prisma.service';
import { LiveKitRoomService } from './livekit-room.service';
import type { AuthenticatedTeacher } from './teacher-session.guard';

// Classroom states in which the owning teacher may control broadcasting.
// TODO(D27): classroom state vocabulary (candidate CREATED/OPEN/ENDING/ENDED)
// is not finalized; update this list if it changes.
const ACTIVE_CLASSROOM_STATES = ['CREATED', 'OPEN'];

// TODO(D27): broadcast/operation state vocabularies are candidate sets.
const BROADCAST_STATES = {
  BROADCASTING: 'BROADCASTING',
  PAUSED: 'PAUSED',
  STOPPED: 'STOPPED',
} as const;

const MAX_OPERATION_ID_LENGTH = 128;

export const VALID_BROADCAST_ACTIONS: readonly BroadcastAction[] = [
  'START_BROADCAST',
  'PAUSE_BROADCAST',
  'RESUME_BROADCAST',
  'STOP_BROADCAST',
];

interface BroadcastRow {
  id: string;
  classroomSessionId: string;
  sfuRoomReference: string;
  publicationReference: string | null;
  broadcastState: string;
  publicationVersion: number;
  startedAt: Date | null;
  endedAt: Date | null;
}

interface OperationRow {
  id: string;
  operationId: string;
  action: string;
  progressState: string;
  resultState: string;
  requestedVersion: number | null;
  completedAt: Date | null;
  broadcastSessionId: string | null;
}

function toBroadcastSummary(row: BroadcastRow): BroadcastSummary {
  return {
    id: row.id,
    classroomSessionId: row.classroomSessionId,
    sfuRoomReference: row.sfuRoomReference,
    publicationReference: row.publicationReference,
    broadcastState: row.broadcastState,
    publicationVersion: row.publicationVersion,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
  };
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
 * Manages the teacher's `BroadcastSession` lifecycle (F06 Start, F07 Pause /
 * Resume / Stop) with ownership verification, optimistic version checks,
 * `ClassOperation` idempotency, and `AuditEvent` recording.
 *
 * Stopping or pausing a broadcast leaves `ClassroomSession` and student
 * admission intact (BR05, docs/architecture/02-system-workflows.md F07).
 *
 * TODO(D08): pause/audio semantics remain pending; this service tracks the
 * server-side broadcast state transition independently of browser capture.
 * TODO(D23): live SFU publication termination verification via LiveKit
 * RoomServiceClient will hook into STOP_BROADCAST once SFU control is added.
 */
@Injectable()
export class BroadcastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitRooms: LiveKitRoomService,
  ) {}

  async verifyBroadcastPublication(params: {
    classroomSessionId: string;
    teacher: AuthenticatedTeacher;
  }): Promise<BroadcastVerificationResponse> {
    const status = await this.getBroadcastStatus(params);
    if (!status.broadcast) {
      return {
        classroomSessionId: params.classroomSessionId,
        broadcastId: null,
        roomName: null,
        sfuStatus: 'not_found',
      };
    }

    const verification = await this.livekitRooms.verifyTeacherPublication({
      roomName: status.broadcast.sfuRoomReference,
      participantIdentity: `teacher:${params.teacher.userId}`,
      trackSid: status.broadcast.publicationReference ?? undefined,
    });

    if (verification.status === 'confirmed') {
      return {
        classroomSessionId: params.classroomSessionId,
        broadcastId: status.broadcast.id,
        roomName: status.broadcast.sfuRoomReference,
        sfuStatus: 'confirmed',
        trackSid: verification.trackSid,
        trackCount: verification.trackCount,
      };
    }

    if (verification.status === 'unreachable') {
      return {
        classroomSessionId: params.classroomSessionId,
        broadcastId: status.broadcast.id,
        roomName: status.broadcast.sfuRoomReference,
        sfuStatus: 'unreachable',
        reason: verification.reason,
      };
    }

    return {
      classroomSessionId: params.classroomSessionId,
      broadcastId: status.broadcast.id,
      roomName: status.broadcast.sfuRoomReference,
      sfuStatus: 'not_found',
    };
  }

  async getBroadcastStatus(params: {
    classroomSessionId: string;
    teacher: AuthenticatedTeacher;
  }): Promise<BroadcastStatusResponse> {
    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: {
        id: true,
        teacherId: true,
        broadcasts: {
          where: { endedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            classroomSessionId: true,
            sfuRoomReference: true,
            publicationReference: true,
            broadcastState: true,
            publicationVersion: true,
            startedAt: true,
            endedAt: true,
          },
        },
      },
    });

    if (!classroom) {
      throw new NotFoundException('Classroom session not found');
    }

    if (classroom.teacherId !== params.teacher.userId) {
      throw new ForbiddenException(
        'Only the owning teacher can view broadcast status for this classroom',
      );
    }

    const active = classroom.broadcasts[0] ?? null;
    return {
      classroomSessionId: classroom.id,
      broadcast: active ? toBroadcastSummary(active) : null,
    };
  }

  async applyAction(params: {
    classroomSessionId: string;
    teacher: AuthenticatedTeacher;
    operationId: string;
    action: BroadcastAction;
    expectedVersion?: number;
    publicationReference?: string;
    now?: Date;
  }): Promise<BroadcastActionResponse> {
    const operationId = params.operationId.trim();
    if (!operationId || operationId.length > MAX_OPERATION_ID_LENGTH) {
      throw new BadRequestException(
        `operationId must be a non-empty string up to ${MAX_OPERATION_ID_LENGTH} characters`,
      );
    }

    if (!VALID_BROADCAST_ACTIONS.includes(params.action)) {
      throw new BadRequestException('Unsupported broadcast action');
    }

    if (
      params.expectedVersion !== undefined &&
      (!Number.isInteger(params.expectedVersion) || params.expectedVersion < 1)
    ) {
      throw new BadRequestException(
        'expectedVersion must be a positive integer',
      );
    }

    const now = params.now ?? new Date();
    const publicationReference =
      params.publicationReference?.trim() || undefined;

    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: {
        id: true,
        teacherId: true,
        classroomState: true,
      },
    });

    if (!classroom) {
      throw new NotFoundException('Classroom session not found');
    }

    if (classroom.teacherId !== params.teacher.userId) {
      throw new ForbiddenException(
        'Only the owning teacher can control broadcasting in this classroom',
      );
    }

    if (!ACTIVE_CLASSROOM_STATES.includes(classroom.classroomState)) {
      throw new ConflictException(
        'Classroom session is not open for broadcast control',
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
        broadcastSessionId: true,
      },
    });

    if (existingOperation) {
      if (
        existingOperation.action !== params.action ||
        (params.expectedVersion !== undefined &&
          existingOperation.requestedVersion !== params.expectedVersion)
      ) {
        throw new ConflictException(
          'Operation ID was already used with a different action or version',
        );
      }

      if (!existingOperation.broadcastSessionId) {
        throw new ConflictException(
          'Operation ID is not associated with a broadcast session',
        );
      }

      const existingBroadcast = await this.prisma.broadcastSession.findUnique({
        where: { id: existingOperation.broadcastSessionId },
        select: {
          id: true,
          classroomSessionId: true,
          sfuRoomReference: true,
          publicationReference: true,
          broadcastState: true,
          publicationVersion: true,
          startedAt: true,
          endedAt: true,
        },
      });

      if (!existingBroadcast) {
        throw new ConflictException(
          'Recorded broadcast for this operation could not be found',
        );
      }

      return {
        broadcast: toBroadcastSummary(existingBroadcast),
        operation: toOperationSummary(existingOperation),
        idempotentReplay: true,
      };
    }

    return this.prisma.$transaction(async (tx) => {
      const activeBroadcast = await tx.broadcastSession.findFirst({
        where: {
          classroomSessionId: classroom.id,
          endedAt: null,
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          classroomSessionId: true,
          sfuRoomReference: true,
          publicationReference: true,
          broadcastState: true,
          publicationVersion: true,
          startedAt: true,
          endedAt: true,
        },
      });

      let updatedBroadcast: BroadcastRow;

      if (params.action === 'START_BROADCAST') {
        if (activeBroadcast) {
          throw new ConflictException(
            'A broadcast is already active in this classroom',
          );
        }

        updatedBroadcast = await tx.broadcastSession.create({
          data: {
            classroomSessionId: classroom.id,
            sfuRoomReference: `classroom-${classroom.id}`,
            publicationReference: publicationReference ?? null,
            broadcastState: BROADCAST_STATES.BROADCASTING,
            publicationVersion: 1,
            startedAt: now,
            endedAt: null,
          },
          select: {
            id: true,
            classroomSessionId: true,
            sfuRoomReference: true,
            publicationReference: true,
            broadcastState: true,
            publicationVersion: true,
            startedAt: true,
            endedAt: true,
          },
        });
      } else {
        if (!activeBroadcast) {
          throw new ConflictException('No active broadcast in this classroom');
        }

        if (
          params.expectedVersion !== undefined &&
          activeBroadcast.publicationVersion !== params.expectedVersion
        ) {
          throw new ConflictException(
            'Broadcast state has changed; refresh and retry with the current version',
          );
        }

        const nextState = this.resolveNextState(
          activeBroadcast.broadcastState,
          params.action,
        );
        const nextVersion = activeBroadcast.publicationVersion + 1;
        const nextEndedAt =
          params.action === 'STOP_BROADCAST' ? now : activeBroadcast.endedAt;
        const nextPublicationRef =
          publicationReference ?? activeBroadcast.publicationReference;

        const { count } = await tx.broadcastSession.updateMany({
          where: {
            id: activeBroadcast.id,
            publicationVersion: activeBroadcast.publicationVersion,
            endedAt: null,
          },
          data: {
            broadcastState: nextState,
            publicationVersion: nextVersion,
            endedAt: nextEndedAt,
            publicationReference: nextPublicationRef,
          },
        });

        if (count !== 1) {
          throw new ConflictException(
            'Broadcast state changed concurrently; retry with the latest version',
          );
        }

        updatedBroadcast = {
          ...activeBroadcast,
          broadcastState: nextState,
          publicationVersion: nextVersion,
          endedAt: nextEndedAt,
          publicationReference: nextPublicationRef,
        };
      }

      const operation = await tx.classOperation.create({
        data: {
          classroomSessionId: classroom.id,
          participantId: null,
          broadcastSessionId: updatedBroadcast.id,
          operationId,
          action: params.action,
          progressState: 'COMPLETED',
          resultState: 'CONFIRMED',
          requestedVersion: params.expectedVersion ?? null,
          startedAt: now,
          completedAt: now,
          verifiedAt: now,
        },
        select: {
          id: true,
          operationId: true,
          action: true,
          progressState: true,
          resultState: true,
          requestedVersion: true,
          completedAt: true,
          broadcastSessionId: true,
        },
      });

      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: params.teacher.userId,
          action: params.action,
          outcome: 'CONFIRMED',
          classroomSessionId: classroom.id,
          operationId,
          occurredAt: now,
        },
      });

      return {
        broadcast: toBroadcastSummary(updatedBroadcast),
        operation: toOperationSummary(operation),
        idempotentReplay: false,
      };
    });
  }

  private resolveNextState(
    currentState: string,
    action: Exclude<BroadcastAction, 'START_BROADCAST'>,
  ): string {
    switch (action) {
      case 'PAUSE_BROADCAST':
        if (currentState !== BROADCAST_STATES.BROADCASTING) {
          throw new ConflictException('Only a live broadcast can be paused');
        }
        return BROADCAST_STATES.PAUSED;
      case 'RESUME_BROADCAST':
        if (currentState !== BROADCAST_STATES.PAUSED) {
          throw new ConflictException('Only a paused broadcast can be resumed');
        }
        return BROADCAST_STATES.BROADCASTING;
      case 'STOP_BROADCAST':
        if (
          currentState !== BROADCAST_STATES.BROADCASTING &&
          currentState !== BROADCAST_STATES.PAUSED
        ) {
          throw new ConflictException('Broadcast is already stopped');
        }
        return BROADCAST_STATES.STOPPED;
    }
  }
}
