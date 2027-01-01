import { Injectable } from '@nestjs/common';
import type { AdmissionState, ClassState } from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { classStateOf } from './class-state';
import { participantReference } from '../participants/participant-credential';
import { ParticipantSessionService } from '../participants/participant-session.service';

export type AdmissionStatus =
  | {
      status: 'found';
      participantId: string;
      admissionState: AdmissionState;
      classState: ClassState;
      requestedAt: Date;
      admittedAt: Date | null;
    }
  /** This credential never asked to join this class. */
  | { status: 'not_found' };

export type SessionExchange =
  | { status: 'issued'; participantId: string; token: string; expiresAt: Date }
  | { status: 'not_found' }
  /** Waiting, declined, removed or blocked: no session. */
  | { status: 'not_admitted'; admissionState: AdmissionState }
  /** The class is ending or has ended: no session (T20.04). */
  | { status: 'class_ended' };

/**
 * What a student's browser may ask with its pending credential (T13.46):
 * its own admission status (T13.48) and, once admitted, an admitted
 * participant session (T13.47). A student who lost the connection comes
 * back the same way, on the same row (T20.04, T20.05). It sees only its
 * own row, never the roster.
 */
@Injectable()
export class StudentAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: ParticipantSessionService,
  ) {}

  private findOwn(credential: string, classroomSessionId: string) {
    return this.prisma.participant.findFirst({
      where: {
        classroomSessionId,
        identityReference: participantReference(credential, classroomSessionId),
      },
      // Rows made before T13.49 may repeat a reference; the newest counts.
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        admissionState: true,
        requestedAt: true,
        admittedAt: true,
        classroomSession: { select: { classroomState: true } },
      },
    });
  }

  async status(params: {
    credential: string;
    classroomSessionId: string;
  }): Promise<AdmissionStatus> {
    const own = await this.findOwn(
      params.credential,
      params.classroomSessionId,
    );
    if (!own) return { status: 'not_found' };
    return {
      status: 'found',
      participantId: own.id,
      admissionState: own.admissionState as AdmissionState,
      classState: classStateOf(own.classroomSession.classroomState),
      requestedAt: own.requestedAt,
      admittedAt: own.admittedAt,
    };
  }

  async exchange(params: {
    credential: string;
    classroomSessionId: string;
    now?: Date;
  }): Promise<SessionExchange> {
    const own = await this.findOwn(
      params.credential,
      params.classroomSessionId,
    );
    if (!own) return { status: 'not_found' };
    if (own.admissionState !== 'ADMITTED') {
      return {
        status: 'not_admitted',
        admissionState: own.admissionState as AdmissionState,
      };
    }
    if (classStateOf(own.classroomSession.classroomState) === 'ENDED') {
      return { status: 'class_ended' };
    }
    const session = this.sessions.issue(
      {
        participantId: own.id,
        classroomSessionId: params.classroomSessionId,
      },
      params.now,
    );
    return { status: 'issued', participantId: own.id, ...session };
  }
}
