import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  BroadcastAction,
  BroadcastActionResponse,
  BroadcastEventState,
  BroadcastOperationSummary,
  BroadcastStatusResponse,
  BroadcastSummary,
  BroadcastVerificationResponse,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import type { AuthenticatedTeacher } from '../auth/teacher-session.guard';
import { RealtimeServer } from '../realtime/realtime.server';

// Classroom states in which the owning teacher may control broadcasting.
// TODO(D27): classroom state vocabulary (candidate CREATED/OPEN/ENDING/ENDED)
// is not finalized; update this list if it changes.
const ACTIVE_CLASSROOM_STATES = ['CREATED', 'OPEN'];

// TODO(D27): broadcast/operation state vocabularies are candidate sets.
const BROADCAST_STATES = {
  BROADCASTING: 'BROADCASTING',
  PAUSED: 'PAUSED',
  STOPPED: 'STOPPED',
  UNRESOLVED: 'UNRESOLVED',
} as const;

const STOPPABLE_BROADCAST_STATES: readonly string[] = [
  BROADCAST_STATES.BROADCASTING,
  BROADCAST_STATES.PAUSED,
  BROADCAST_STATES.UNRESOLVED,
];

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
 * LiveKit SFU termination verification, `ClassOperation` idempotency, and
 * `AuditEvent` recording.
 *
 * Stopping or pausing a broadcast leaves `ClassroomSession` and student
 * admission intact (BR05, docs/architecture/02-system-workflows.md F07).
 *
 * TODO(D08): pause/audio semantics remain pending; this service tracks the
 * server-side broadcast state transition independently of browser capture.
 */
@Injectable()
export class BroadcastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitRooms: LiveKitRoomService,
    @Optional() private readonly realtime?: RealtimeServer,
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

  /**
   * Executes the F07 verified stop operation for the classroom's active
   * broadcast. Delegates to `applyAction` with `action: 'STOP_BROADCAST'`.
   */
  async stopBroadcast(params: {
    classroomSessionId: string;
    teacher: AuthenticatedTeacher;
    operationId: string;
    expectedVersion?: number;
    now?: Date;
  }): Promise<BroadcastActionResponse> {
    return this.applyAction({
      classroomSessionId: params.classroomSessionId,
      teacher: params.teacher,
      operationId: params.operationId,
      action: 'STOP_BROADCAST',
      expectedVersion: params.expectedVersion,
      now: params.now,
    });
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

    const allowedStates =
      params.action === 'RESUME_BROADCAST' ? ['OPEN'] : ACTIVE_CLASSROOM_STATES;
    if (!allowedStates.includes(classroom.classroomState)) {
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

    const action = params.action;
    if (action === 'STOP_BROADCAST') {
      return this.executeVerifiedStop({
        classroomSessionId: classroom.id,
        teacher: params.teacher,
        operationId,
        expectedVersion: params.expectedVersion,
        now,
      });
    }

    const response = await this.prisma.$transaction(async (tx) => {
      // Lock the classroom row on every broadcast transition so a concurrent
      // classroom closure (ENDING) cannot race with start, pause, or resume.
      const [active] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM classroom_sessions
        WHERE id = ${classroom.id}::uuid
          AND teacher_id = ${params.teacher.userId}::uuid
          AND classroom_state IN ('CREATED', 'OPEN')
          AND (${action} <> 'RESUME_BROADCAST' OR classroom_state = 'OPEN')
        FOR UPDATE`;
      if (!active)
        throw new ConflictException('Classroom is closed to broadcasting');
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

      if (action === 'START_BROADCAST') {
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
          action,
        );
        const nextVersion = activeBroadcast.publicationVersion + 1;
        const nextEndedAt = activeBroadcast.endedAt;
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

    await this.emitBroadcastEvent({
      classroomSessionId: classroom.id,
      broadcastId: response.broadcast.id,
      state: this.toEventState(response.broadcast.broadcastState),
      publicationVersion: response.broadcast.publicationVersion,
      occurredAt: now,
    });

    return response;
  }

  /**
   * F07 Stop Broadcast (docs/architecture/05-api-design.md §4, D23):
   * bind current publication -> check version -> request LiveKit SFU
   * termination -> verify actual result -> recheck version & record
   * `STOPPED`/`CONFIRMED` or `UNRESOLVED` (recoverable). Student admission
   * and classroom state remain untouched.
   */
  private async executeVerifiedStop(params: {
    classroomSessionId: string;
    teacher: AuthenticatedTeacher;
    operationId: string;
    expectedVersion?: number;
    now: Date;
  }): Promise<BroadcastActionResponse> {
    const activeBroadcast = await this.prisma.broadcastSession.findFirst({
      where: {
        classroomSessionId: params.classroomSessionId,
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

    if (!activeBroadcast) {
      throw new ConflictException('No active broadcast in this classroom');
    }

    if (!STOPPABLE_BROADCAST_STATES.includes(activeBroadcast.broadcastState)) {
      throw new ConflictException('Broadcast is already stopped');
    }

    if (
      params.expectedVersion !== undefined &&
      activeBroadcast.publicationVersion !== params.expectedVersion
    ) {
      throw new ConflictException(
        'Broadcast state has changed; refresh and retry with the current version',
      );
    }

    // Request SFU termination & verify outside the DB transaction so network
    // latency never holds database locks.
    const teacherIdentity = `teacher:${params.teacher.userId}`;
    const revocation = await this.livekitRooms.revokeParticipant({
      roomName: activeBroadcast.sfuRoomReference,
      participantIdentity: teacherIdentity,
    });

    let confirmedStopped = false;
    if (revocation.status === 'revoked') {
      const verification = await this.livekitRooms.verifyTeacherStopped({
        roomName: activeBroadcast.sfuRoomReference,
        participantIdentity: teacherIdentity,
      });
      confirmedStopped = verification.status === 'stopped';
    }

    const nextState = confirmedStopped
      ? BROADCAST_STATES.STOPPED
      : BROADCAST_STATES.UNRESOLVED;
    const nextVersion = activeBroadcast.publicationVersion + 1;
    const nextEndedAt = confirmedStopped ? params.now : null;
    const progressState = confirmedStopped ? 'COMPLETED' : 'FAILED';
    const resultState = confirmedStopped ? 'CONFIRMED' : 'UNRESOLVED';

    const response = await this.prisma.$transaction(async (tx) => {
      // F07 step N5: recheck version on response so a stale stop cannot
      // overwrite a newer broadcast transition.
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
        },
      });

      if (count !== 1) {
        throw new ConflictException(
          'Broadcast state changed concurrently; retry with the latest version',
        );
      }

      const updatedBroadcast: BroadcastRow = {
        ...activeBroadcast,
        broadcastState: nextState,
        publicationVersion: nextVersion,
        endedAt: nextEndedAt,
      };

      const operation = await tx.classOperation.create({
        data: {
          classroomSessionId: params.classroomSessionId,
          participantId: null,
          broadcastSessionId: updatedBroadcast.id,
          operationId: params.operationId,
          action: 'STOP_BROADCAST',
          progressState,
          resultState,
          requestedVersion: params.expectedVersion ?? null,
          startedAt: params.now,
          completedAt: params.now,
          verifiedAt: confirmedStopped ? params.now : null,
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
          action: 'STOP_BROADCAST',
          outcome: resultState,
          classroomSessionId: params.classroomSessionId,
          operationId: params.operationId,
          occurredAt: params.now,
        },
      });

      return {
        broadcast: toBroadcastSummary(updatedBroadcast),
        operation: toOperationSummary(operation),
        idempotentReplay: false,
      };
    });

    await this.emitBroadcastEvent({
      classroomSessionId: params.classroomSessionId,
      broadcastId: response.broadcast.id,
      state: confirmedStopped ? 'STOPPED' : 'FAILED',
      publicationVersion: response.broadcast.publicationVersion,
      occurredAt: params.now,
    });

    return response;
  }

  private toEventState(broadcastState: string): BroadcastEventState {
    switch (broadcastState) {
      case BROADCAST_STATES.BROADCASTING:
        return 'LIVE';
      case BROADCAST_STATES.PAUSED:
        return 'PAUSED';
      case BROADCAST_STATES.STOPPED:
        return 'STOPPED';
      default:
        return 'FAILED';
    }
  }

  private async emitBroadcastEvent(params: {
    classroomSessionId: string;
    broadcastId: string | null;
    state: BroadcastEventState;
    publicationVersion: number | null;
    occurredAt: Date;
  }): Promise<void> {
    if (!this.realtime) return;
    await this.realtime.notifyBroadcastState({
      classroomSessionId: params.classroomSessionId,
      broadcastId: params.broadcastId,
      state: params.state,
      publicationVersion: params.publicationVersion,
      occurredAt: params.occurredAt.toISOString(),
    });
  }

  private resolveNextState(
    currentState: string,
    action: Exclude<BroadcastAction, 'START_BROADCAST' | 'STOP_BROADCAST'>,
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
    }
  }
}
