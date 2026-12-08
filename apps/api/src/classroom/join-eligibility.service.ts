import { Injectable } from '@nestjs/common';
import { ClassroomCodeService } from './classroom-code.service';
import { PrismaService } from '../prisma.service';

export type JoinEligibility =
  | {
      status: 'eligible';
      classroomSessionId: string;
      admissionMode: string;
      /**
       * False while the class is created but not started: the request is
       * kept and the student waits ("Class hasn't started", UI35).
       */
      classStarted: boolean;
    }
  /** No class uses this code, or it was replaced ("Code not found"). */
  | { status: 'code_not_found' }
  | { status: 'code_expired' }
  /** The class is ending or has ended ("Class ended"). */
  | { status: 'class_ended' }
  /** The teacher blocked this browser in this class ("Blocked"). */
  | { status: 'blocked' };

/**
 * Checks whether a student may ask to join a class: steps 1–2 of the
 * student-joining flow in the detailed database design (T94, T95). It
 * writes nothing; creating the pending participant is the next step. A
 * result of `eligible` is not admission and grants no media access.
 *
 * Checks run in the order the V1.0 student join screen (UI12) uses.
 */
@Injectable()
export class JoinEligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly classroomCodes: ClassroomCodeService,
  ) {}

  async check(params: {
    code: string;
    /** The classroom-scoped reference this browser already holds, if any. */
    identityReference?: string;
    now?: Date;
  }): Promise<JoinEligibility> {
    const found = await this.classroomCodes.findByCode(params.code, params.now);
    switch (found.status) {
      case 'invalid':
        return { status: 'code_not_found' };
      case 'expired':
        return { status: 'code_expired' };
      case 'closed':
        return { status: 'class_ended' };
    }

    // TODO(CR-01): "Joining is closed" (UI35) needs a flag the teacher sets
    // to stop new students joining; no field stores it yet.

    // TODO(D03): how the identity reference is issued, and whether a block
    // survives the student clearing browser data, is unresolved. A block
    // applies only within its own classroom.
    if (params.identityReference) {
      const blocked = await this.prisma.participant.count({
        where: {
          classroomSessionId: found.classroomSessionId,
          identityReference: params.identityReference,
          admissionState: 'BLOCKED',
        },
      });
      if (blocked > 0) {
        return { status: 'blocked' };
      }
    }

    // TODO(CR-01): "Class is full" (UI35) needs ClassroomSession.capacity;
    // no capacity is stored yet. The final capacity check must also run
    // again, atomically, when the teacher admits the student.

    return {
      status: 'eligible',
      classroomSessionId: found.classroomSessionId,
      admissionMode: found.admissionMode,
      // TODO(D27): state vocabulary is a candidate set (CREATED/OPEN).
      classStarted: found.classroomState === 'OPEN',
    };
  }
}
