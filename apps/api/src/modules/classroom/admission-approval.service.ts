import { Injectable } from '@nestjs/common';
import {
  SeatAllocationService,
  type SeatAllocation,
} from './seat-allocation.service';
import { PrismaService } from '../../prisma.service';

export type AdmissionApproval =
  | SeatAllocation
  /** The class belongs to another teacher; nothing changes (TC-ADM04). */
  | { status: 'not_owner' };

/**
 * A teacher approves a waiting student (T13.44). Only the teacher who owns
 * the class may approve; the role itself is checked by the teacher guard
 * before this runs. The admission then goes through
 * `SeatAllocationService`, which rechecks class state, pending state,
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
}
