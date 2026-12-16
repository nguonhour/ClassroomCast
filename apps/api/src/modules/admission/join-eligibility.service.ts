import { Injectable } from '@nestjs/common';
import { ClassroomCodeService } from '../classroom/classroom-code.service';
import { participantReference } from '../participants/participant-credential';
import { PrismaService } from '../../common/database/prisma.service';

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
  | { status: 'blocked' }
  /** Admitted students fill every seat ("Class is full"). */
  | { status: 'class_full' };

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
    /** The browser's pending credential (T13.46), if it sent one. */
    credential?: string;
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

    // TODO: "Joining is closed" (UI35) needs a flag the teacher sets to stop
    // new students joining; no field stores it and CR-01 does not list it.

    // TODO(D03): how the identity reference is issued, and whether a block
    // survives the student clearing browser data, is unresolved. A block
    // applies only within its own classroom.
    const identityReference =
      params.identityReference ??
      (params.credential
        ? participantReference(params.credential, found.classroomSessionId)
        : undefined);
    let holdsSeat = false;
    if (identityReference) {
      const states = await this.prisma.participant.findMany({
        where: {
          classroomSessionId: found.classroomSessionId,
          identityReference,
          admissionState: { in: ['BLOCKED', 'ADMITTED'] },
        },
        select: { admissionState: true },
      });
      if (states.some((row) => row.admissionState === 'BLOCKED')) {
        return { status: 'blocked' };
      }
      // An admitted student asking again keeps their seat (T13.49).
      holdsSeat = states.length > 0;
    }

    // Seat limit (D30). Only admitted students hold a seat.
    // TODO(D02): seat reservation for pending requests is unresolved. This
    // is an early answer for the student; admission must check capacity
    // again, atomically, before it admits anyone.
    const classroom = await this.prisma.classroomSession.findUniqueOrThrow({
      where: { id: found.classroomSessionId },
      select: {
        capacity: true,
        _count: {
          select: { participants: { where: { admissionState: 'ADMITTED' } } },
        },
      },
    });
    if (!holdsSeat && classroom._count.participants >= classroom.capacity) {
      return { status: 'class_full' };
    }

    return {
      status: 'eligible',
      classroomSessionId: found.classroomSessionId,
      admissionMode: found.admissionMode,
      // TODO(D27): state vocabulary is a candidate set (CREATED/OPEN).
      classStarted: found.classroomState === 'OPEN',
    };
  }
}
