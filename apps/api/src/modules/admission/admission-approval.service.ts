import { Injectable } from '@nestjs/common';
import {
  SeatAllocationService,
  type SeatAllocation,
} from './seat-allocation.service';
import { PrismaService } from '../../common/database/prisma.service';

export type AdmissionApproval =
  | SeatAllocation
  /** The class belongs to another teacher; nothing changes (TC-ADM04). */
  | { status: 'not_owner' };

export type AdmissionRejection =
  | { status: 'rejected'; rejectedAt: Date }
  | { status: 'not_found' }
  | { status: 'not_owner' }
  | { status: 'not_pending' };

/**
 * A teacher approves (T13.44) or rejects (T13.45) a waiting student. Only
 * the teacher who owns the class may decide; the role itself is checked
 * by the teacher guard before this runs.
 *
 * An approval goes through `SeatAllocationService`, which rechecks class state, pending state,
 * join code, block and capacity under the class-row lock (BR03), so
 * nothing that changed while the student waited is bypassed (TC-ADM05).
 *
 * Admission grants no media access by itself.
 */
@Injectable()
export class AdmissionApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seats: SeatAllocationService,
  ) {}

  async approve(params: {
    teacherId: string;
    classroomSessionId: string;
    participantId: string;
    now?: Date;
  }): Promise<AdmissionApproval> {
    // A class never changes owner, so this read needs no lock.
    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: { teacherId: true },
    });
    if (!classroom) {
      return { status: 'not_found' };
    }
    if (classroom.teacherId !== params.teacherId) {
      return { status: 'not_owner' };
    }

    // TODO: the decision is not written to the audit log yet; the
    // detailed design's admission flow does not list an audit event.
    return this.seats.admit({
      classroomSessionId: params.classroomSessionId,
      participantId: params.participantId,
      now: params.now,
    });
  }

  /**
   * A teacher turns down a waiting student (T13.45). Only the owning
   * teacher may reject, and only a student who is still `PENDING`.
   *
   * The class row is locked like `SeatAllocationService.admit()` does, so
   * an approval and a rejection of the same student run one after the
   * other and only the first one changes the student.
   */
  async reject(params: {
    teacherId: string;
    classroomSessionId: string;
    participantId: string;
    now?: Date;
  }): Promise<AdmissionRejection> {
    return this.prisma.$transaction(async (tx) => {
      const [classroom] = await tx.$queryRaw<{ teacher_id: string }[]>`
        SELECT teacher_id
        FROM classroom_sessions
        WHERE id = ${params.classroomSessionId}::uuid
        FOR UPDATE`;
      if (!classroom) {
        return { status: 'not_found' };
      }
      if (classroom.teacher_id !== params.teacherId) {
        return { status: 'not_owner' };
      }

      const participant = await tx.participant.findFirst({
        where: {
          id: params.participantId,
          classroomSessionId: params.classroomSessionId,
        },
        select: { admissionState: true },
      });
      if (!participant) {
        return { status: 'not_found' };
      }
      if (participant.admissionState !== 'PENDING') {
        return { status: 'not_pending' };
      }

      // TODO: the decision is not written to the audit log yet, as for
      // approval.
      const rejectedAt = params.now ?? new Date();
      await tx.participant.update({
        where: { id: params.participantId },
        data: { admissionState: 'REJECTED', rejectedAt },
      });
      return { status: 'rejected', rejectedAt };
    });
  }
}
