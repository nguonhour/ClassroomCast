import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';

export type SeatAllocation =
  | { status: 'admitted'; admittedAt: Date }
  /** No such class, or the student is not in this class. */
  | { status: 'not_found' }
  /** The class has not started, or is ending or ended. */
  | { status: 'class_not_open' }
  /** The student is no longer waiting (already admitted, rejected, ...). */
  | { status: 'not_pending' }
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
 * This is the capacity and state part of the final recheck in the
 * "Teacher admitting a student" flow of the detailed database design.
 * Teacher ownership is checked by the caller. A seat is not media access.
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
        { capacity: number; classroom_state: string }[]
      >`
        SELECT capacity, classroom_state
        FROM classroom_sessions
        WHERE id = ${params.classroomSessionId}::uuid
        FOR UPDATE`;
      const participant = await tx.participant.findFirst({
        where: {
          id: params.participantId,
          classroomSessionId: params.classroomSessionId,
        },
        select: { admissionState: true },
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

      const admittedAt = params.now ?? new Date();
      await tx.participant.update({
        where: { id: params.participantId },
        data: { admissionState: 'ADMITTED', admittedAt },
      });
      return { status: 'admitted', admittedAt };
    });
  }
}
