import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma.service';
import { syncAttendance } from '../attendance/attendance-sync';

export type SeatAllocation =
  | { status: 'admitted'; admittedAt: Date }
  /** No such class, or the student is not in this class. */
  | { status: 'not_found' }
  /** The class has not started, or is ending or ended. */
  | { status: 'class_not_open' }
  /** The student is no longer waiting (already admitted, rejected, ...). */
  | { status: 'not_pending' }
  /** The class join code has expired; the student keeps waiting. */
  | { status: 'code_expired' }
  /** This browser is blocked in this class; the student keeps waiting. */
  | { status: 'blocked' }
  /** Admitted students fill every seat; the student keeps waiting. */
  | { status: 'class_full' };

/**
 * Gives a waiting student one of the class's seats (T13.41). Capacity is
 * set when the class is created (D30) and only `ADMITTED` students hold a
 * seat.
 *
 * The class row is locked for the whole check-then-admit, so concurrent
 * admissions to one class run one at a time and can never fill more seats
 * than the capacity. Every path that admits a student must come through
 * here, or take the same lock.
 *
 * This is the final recheck of BR03 and the "Teacher admitting a
 * student" flow of the detailed database design: class state, pending
 * state, join code, block and capacity, under one lock (T13.44). Teacher
 * ownership is checked by the caller. A seat is not media access.
 *
 * Attendance is updated in the same transaction (T16.25–T16.27).
 */
@Injectable()
export class SeatAllocationService {
  constructor(private readonly prisma: PrismaService) {}

  async admit(params: {
    classroomSessionId: string;
    participantId: string;
    now?: Date;
  }): Promise<SeatAllocation> {
    return this.prisma.$transaction(async (tx) => {
      // Locks the class row until commit; the reads below run after the
      // lock, so they see every admission committed before it.
      const [classroom] = await tx.$queryRaw<
        {
          capacity: number;
          classroom_state: string;
          join_code_expires_at: Date;
        }[]
      >`
        SELECT capacity, classroom_state, join_code_expires_at
        FROM classroom_sessions
        WHERE id = ${params.classroomSessionId}::uuid
        FOR UPDATE`;
      const participant = await tx.participant.findFirst({
        where: {
          id: params.participantId,
          classroomSessionId: params.classroomSessionId,
        },
        select: { admissionState: true, identityReference: true },
      });
      if (!classroom || !participant) {
        return { status: 'not_found' };
      }
      // TODO(D27): the state vocabulary is a candidate set; students are
      // admitted only once the class has started (OPEN).
      if (classroom.classroom_state !== 'OPEN') {
        return { status: 'class_not_open' };
      }
      if (participant.admissionState !== 'PENDING') {
        return { status: 'not_pending' };
      }

      const now = params.now ?? new Date();
      // TODO: the student may have joined with a code that was rotated
      // since; no field records which code they used, so only the class's
      // current code is checked (D29).
      if (classroom.join_code_expires_at <= now) {
        return { status: 'code_expired' };
      }

      // TODO(D03): a block reaches only rows that share this browser's
      // identity reference; reference reuse is unresolved.
      const blocked = await tx.participant.count({
        where: {
          classroomSessionId: params.classroomSessionId,
          identityReference: participant.identityReference,
          admissionState: 'BLOCKED',
        },
      });
      if (blocked > 0) {
        return { status: 'blocked' };
      }

      // TODO(D02): seats are not reserved for waiting students; whether
      // they should be is unresolved.
      const seatsTaken = await tx.participant.count({
        where: {
          classroomSessionId: params.classroomSessionId,
          admissionState: 'ADMITTED',
        },
      });
      if (seatsTaken >= classroom.capacity) {
        return { status: 'class_full' };
      }

      await tx.participant.update({
        where: { id: params.participantId },
        data: { admissionState: 'ADMITTED', admittedAt: now },
      });
      await syncAttendance(tx, params.classroomSessionId);
      return { status: 'admitted', admittedAt: now };
    });
  }
}
