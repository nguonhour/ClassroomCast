import { withClassroomLock } from './with-classroom-lock';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  PublishMediaTokenResponse,
  SubscribeMediaTokenResponse,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import type { AuthenticatedParticipant } from '../participants/admitted-participant.guard';
import { LiveKitTokenService } from '../../adapters/livekit/livekit-token.service';
import type { AuthenticatedTeacher } from '../auth/teacher-session.guard';

// Classroom states in which the owning teacher may obtain a publish token.
// TODO(D27): the classroom state vocabulary (candidate CREATED/OPEN/ENDING/
// ENDED) is not finalized; update this list if it changes.
const PUBLISHABLE_CLASSROOM_STATES = ['CREATED', 'OPEN'];

// Classroom state in which admitted students may obtain a subscribe token.
// TODO(D27): classroom state vocabulary is not finalized.
const SUBSCRIBABLE_CLASSROOM_STATE = 'OPEN';

/**
 * Coordinates authorization and room binding before minting short-lived
 * LiveKit tokens for classroom teachers (publish) and admitted students
 * (subscribe-only).
 *
 * Follows docs/architecture/05-api-design.md (`POST /api/sessions/:id/media-token`)
 * and docs/database/detailed-database-design.md (`BroadcastSession`,
 * `Participant`, and deferred `MediaGrant`: credentials are short-lived and
 * never persisted).
 */
@Injectable()
export class MediaTokenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly livekitTokens: LiveKitTokenService,
  ) {}

  async issueTeacherPublishToken(params: {
    classroomSessionId: string;
    teacher: AuthenticatedTeacher;
    now?: Date;
  }): Promise<PublishMediaTokenResponse> {
    return withClassroomLock<PublishMediaTokenResponse>(
      this.prisma,
      params.classroomSessionId,
      async (tx) => {
        const classroom = await tx.classroomSession.findUnique({
          where: { id: params.classroomSessionId },
          select: {
            id: true,
            teacherId: true,
            classroomState: true,
            broadcasts: {
              where: { endedAt: null },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: {
                id: true,
                sfuRoomReference: true,
              },
            },
          },
        });

        if (!classroom) {
          throw new NotFoundException('Classroom session not found');
        }

        if (classroom.teacherId !== params.teacher.userId) {
          throw new ForbiddenException(
            'Only the owning teacher can publish in this classroom',
          );
        }

        if (!PUBLISHABLE_CLASSROOM_STATES.includes(classroom.classroomState)) {
          throw new ConflictException(
            'Classroom session is not open for publishing',
          );
        }

        const activeBroadcast = classroom.broadcasts[0];
        const roomName =
          activeBroadcast?.sfuRoomReference.trim() ||
          `classroom-${classroom.id}`;
        const participantIdentity = `teacher:${params.teacher.userId}`;

        const issued = await this.livekitTokens.issueTeacherPublishToken({
          roomName,
          participantIdentity,
          participantName: params.teacher.fullName,
          now: params.now,
        });

        return {
          token: issued.token,
          livekitUrl: issued.livekitUrl,
          roomName: issued.roomName,
          participantIdentity: issued.participantIdentity,
          role: 'publisher',
          expiresAt: issued.expiresAt.toISOString(),
        };
      },
    );
  }

  /**
   * Rechecks classroom and active broadcast state before issuing a short-lived,
   * subscribe-only LiveKit token for a server-verified `ADMITTED` participant.
   */
  async issueStudentSubscribeToken(params: {
    classroomSessionId: string;
    participant: AuthenticatedParticipant;
    now?: Date;
  }): Promise<SubscribeMediaTokenResponse> {
    if (params.participant.classroomSessionId !== params.classroomSessionId) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    return withClassroomLock<SubscribeMediaTokenResponse>(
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
        if (!roomName) {
          throw new ConflictException('No active broadcast in this classroom');
        }

        const participantIdentity = `student:${params.participant.participantId}`;
        const issued = await this.livekitTokens.issueStudentSubscribeToken({
          roomName,
          participantIdentity,
          participantName: params.participant.displayName ?? undefined,
          now: params.now,
        });

        return {
          token: issued.token,
          livekitUrl: issued.livekitUrl,
          roomName: issued.roomName,
          participantIdentity: issued.participantIdentity,
          role: 'subscriber',
          expiresAt: issued.expiresAt.toISOString(),
        };
      },
    );
  }
}
