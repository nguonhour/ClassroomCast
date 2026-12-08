import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PublishMediaTokenResponse } from '@classroomcast/shared';
import { PrismaService } from '../../prisma.service';
import { LiveKitTokenService } from './livekit-token.service';
import type { AuthenticatedTeacher } from './teacher-session.guard';

// Classroom states in which the owning teacher may obtain a publish token.
// TODO(D27): the classroom state vocabulary (candidate CREATED/OPEN/ENDING/
// ENDED) is not finalized; update this list if it changes.
const PUBLISHABLE_CLASSROOM_STATES = ['CREATED', 'OPEN'];

/**
 * Coordinates authorization and room binding before minting a short-lived
 * LiveKit publish token for a classroom's owning teacher.
 *
 * Follows docs/architecture/05-api-design.md (`POST /api/sessions/:id/media-token`)
 * and docs/database/detailed-database-design.md (`BroadcastSession` and deferred
 * `MediaGrant`: credentials are short-lived and never persisted).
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
    const classroom = await this.prisma.classroomSession.findUnique({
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
      activeBroadcast?.sfuRoomReference.trim() || `classroom-${classroom.id}`;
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
  }
}
