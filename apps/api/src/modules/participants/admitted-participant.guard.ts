import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../common/database/prisma.service';

const ADMITTED_STATE = 'ADMITTED';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuthenticatedParticipant {
  participantId: string;
  classroomSessionId: string;
  displayName: string | null;
}

export interface RequestWithParticipant extends Request {
  /**
   * Populated by `ParticipantSessionMiddleware` from the admitted
   * participant session cookie (T13.47; provisional until D03). Never
   * populated from untrusted request body or query fields.
   */
  participantSession?: {
    classroomSessionId: string;
    participantId?: string;
    identityReference?: string;
  };
  /** Server-verified `ADMITTED` participant set by `AdmittedParticipantGuard`. */
  admittedParticipant?: AuthenticatedParticipant;
}

/**
 * Enforces that only a currently `ADMITTED` student participant belonging to
 * the requested classroom session (`:id`) can obtain a subscribe token
 * (docs/requirements/roles-and-permissions.md §2–§3,
 * docs/database/detailed-database-design.md `Participant`).
 *
 * Default-deny: requests without a server-populated participant session are
 * rejected with 401; participants who are `PENDING`, `REJECTED`, `REMOVED`,
 * `BLOCKED`, or belong to another classroom are rejected with 403.
 *
 * TODO(D03): guest identity and reconnect semantics remain provisional.
 */
@Injectable()
export class AdmittedParticipantGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithParticipant>();
    const session = request.participantSession;

    const participantId = session?.participantId?.trim();
    const identityReference = session?.identityReference?.trim();

    if (!participantId && !identityReference) {
      throw new UnauthorizedException('Student classroom session required');
    }

    if (participantId && !UUID_PATTERN.test(participantId)) {
      throw new UnauthorizedException('Invalid student classroom session');
    }

    const rawClassroomId = request.params?.id;
    const classroomSessionId =
      typeof rawClassroomId === 'string' ? rawClassroomId : '';
    if (!UUID_PATTERN.test(classroomSessionId)) {
      throw new BadRequestException('Validation failed (uuid is expected)');
    }

    if (session?.classroomSessionId !== classroomSessionId.toLowerCase()) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    const participant = participantId
      ? await this.prisma.participant.findFirst({
          where: {
            id: participantId,
            classroomSessionId,
          },
          select: {
            id: true,
            classroomSessionId: true,
            displayName: true,
            admissionState: true,
          },
        })
      : await this.prisma.participant.findFirst({
          where: {
            classroomSessionId,
            identityReference,
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            classroomSessionId: true,
            displayName: true,
            admissionState: true,
          },
        });

    if (!participant || participant.admissionState !== ADMITTED_STATE) {
      throw new ForbiddenException(
        'Participant is not admitted to this classroom',
      );
    }

    request.admittedParticipant = {
      participantId: participant.id,
      classroomSessionId: participant.classroomSessionId,
      displayName: participant.displayName,
    };
    return true;
  }
}
