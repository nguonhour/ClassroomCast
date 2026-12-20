import { withClassroomLock } from './with-classroom-lock';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  StudentStreamBroadcastInfo,
  StudentStreamConnectResponse,
  StudentStreamDisconnectResponse,
  StudentStreamStatusResponse,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import type { AuthenticatedParticipant } from '../participants/admitted-participant.guard';
import { LiveKitTokenService } from '../../adapters/livekit/livekit-token.service';

// Classroom state in which admitted students may connect to the live stream.
// TODO(D27): classroom state vocabulary is not finalized.
const SUBSCRIBABLE_CLASSROOM_STATE = 'OPEN';
const ADMITTED_STATE = 'ADMITTED';

interface ActiveBroadcastRow {
  id: string;
  sfuRoomReference: string;
  broadcastState: string;
  publicationVersion: number;
  startedAt: Date | null;
}

function toBroadcastInfo(row: ActiveBroadcastRow): StudentStreamBroadcastInfo {
  return {
    id: row.id,
    broadcastState: row.broadcastState,
    publicationVersion: row.publicationVersion,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
  };
}

/**
 * Connects and disconnects an admitted guest student (`Participant`) to the
 * classroom's published LiveKit stream while keeping `admissionState` and
 * `connectionState` independent (docs/database/detailed-database-design.md,
 * docs/requirements/roles-and-permissions.md).
 */
@Injectable()
export class StudentStreamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitTokens: LiveKitTokenService,
  ) {}

  /**
   * Re-verifies classroom/broadcast state and current `ADMITTED` status,
   * marks the participant `CONNECTED`, and returns a short-lived
   * subscribe-only LiveKit token (`canPublish: false`, `canSubscribe: true`).
   */
  async connect(params: {
    classroomSessionId: string;
    participant: AuthenticatedParticipant;
    now?: Date;
  }): Promise<StudentStreamConnectResponse> {
    if (params.participant.classroomSessionId !== params.classroomSessionId) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    const now = params.now ?? new Date();
    return withClassroomLock<StudentStreamConnectResponse>(
      this.prisma,
      params.classroomSessionId,
      async (tx) => {
        const classroom = await tx.classroomSession.findUnique({
          where: { id: params.classroomSessionId },
          select: {
            id: true,
            classroomState: true,
            broadcasts: {
              where: { endedAt: null },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: {
                id: true,
                sfuRoomReference: true,
                broadcastState: true,
                publicationVersion: true,
                startedAt: true,
              },
            },
          },
        });

        if (!classroom) {
          throw new NotFoundException('Classroom session not found');
        }

        if (classroom.classroomState !== SUBSCRIBABLE_CLASSROOM_STATE) {
          throw new ConflictException(
            'Classroom session is not open for subscribing',
          );
        }

        const activeBroadcast = classroom.broadcasts[0];
        const roomName = activeBroadcast?.sfuRoomReference.trim();
        if (!activeBroadcast || !roomName) {
          throw new ConflictException('No active broadcast in this classroom');
        }

        // Atomic re-check: ensures a student removed or blocked concurrently
        // cannot transition to CONNECTED or receive a LiveKit token.
        const { count } = await tx.participant.updateMany({
          where: {
            id: params.participant.participantId,
            classroomSessionId: classroom.id,
            admissionState: ADMITTED_STATE,
          },
          data: {
            connectionState: 'CONNECTED',
            lastSeenAt: now,
          },
        });

        if (count !== 1) {
          throw new ForbiddenException(
            'Participant is not admitted to this classroom',
          );
        }

        const participantIdentity = `student:${params.participant.participantId}`;
        const issued = await this.livekitTokens.issueStudentSubscribeToken({
          roomName,
          participantIdentity,
          participantName: params.participant.displayName ?? undefined,
          now,
        });

        // TODO(CR-02): media_grants persistence is provisional pending CR-02
        // approval; Participant.admissionState remains authoritative and the
        // raw signed LiveKit JWT is never stored.
        await tx.mediaGrant.create({
          data: {
            classroomSessionId: classroom.id,
            broadcastSessionId: activeBroadcast.id,
            participantId: params.participant.participantId,
            teacherId: null,
            permission: 'SUBSCRIBE',
            sfuIdentity: issued.participantIdentity,
            issuedAt: now,
            expiresAt: issued.expiresAt,
          },
        });

        return {
          classroomSessionId: classroom.id,
          participantId: params.participant.participantId,
          token: issued.token,
          livekitUrl: issued.livekitUrl,
          roomName: issued.roomName,
          participantIdentity: issued.participantIdentity,
          role: 'subscriber',
          expiresAt: issued.expiresAt.toISOString(),
          connectionState: 'CONNECTED',
          lastSeenAt: now.toISOString(),
          broadcast: toBroadcastInfo(activeBroadcast),
        };
      },
    );
  }

  /**
   * Marks the participant `DISCONNECTED` without altering `admissionState`
   * (disconnecting is not removal or blocking).
   */
  async disconnect(params: {
    classroomSessionId: string;
    participant: AuthenticatedParticipant;
    now?: Date;
  }): Promise<StudentStreamDisconnectResponse> {
    if (params.participant.classroomSessionId !== params.classroomSessionId) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    const now = params.now ?? new Date();
    const { count } = await this.prisma.participant.updateMany({
      where: {
        id: params.participant.participantId,
        classroomSessionId: params.classroomSessionId,
        admissionState: ADMITTED_STATE,
      },
      data: {
        connectionState: 'DISCONNECTED',
        lastSeenAt: now,
      },
    });

    if (count !== 1) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    return {
      classroomSessionId: params.classroomSessionId,
      participantId: params.participant.participantId,
      admissionState: ADMITTED_STATE,
      connectionState: 'DISCONNECTED',
      lastSeenAt: now.toISOString(),
    };
  }

  /**
   * Returns only this admitted student's own session/connection state and
   * active broadcast availability (never discloses other students or roster).
   */
  async getStatus(params: {
    classroomSessionId: string;
    participant: AuthenticatedParticipant;
  }): Promise<StudentStreamStatusResponse> {
    if (params.participant.classroomSessionId !== params.classroomSessionId) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    const row = await this.prisma.participant.findFirst({
      where: {
        id: params.participant.participantId,
        classroomSessionId: params.classroomSessionId,
      },
      select: {
        id: true,
        admissionState: true,
        connectionState: true,
        lastSeenAt: true,
        classroomSession: {
          select: {
            id: true,
            classroomState: true,
            broadcasts: {
              where: { endedAt: null },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: {
                id: true,
                sfuRoomReference: true,
                broadcastState: true,
                publicationVersion: true,
                startedAt: true,
              },
            },
          },
        },
      },
    });

    if (!row || row.admissionState !== ADMITTED_STATE) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    const activeBroadcast = row.classroomSession.broadcasts[0] ?? null;
    return {
      classroomSessionId: row.classroomSession.id,
      classroomState: row.classroomSession.classroomState,
      participantId: row.id,
      admissionState: row.admissionState,
      connectionState: row.connectionState,
      lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
      broadcast: activeBroadcast ? toBroadcastInfo(activeBroadcast) : null,
    };
  }
}
