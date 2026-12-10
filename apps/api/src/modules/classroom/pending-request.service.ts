import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  JoinEligibilityService,
  type JoinEligibility,
} from './join-eligibility.service';
import { PrismaService } from '../../prisma.service';

/** The V1.0 student join screen (UI12) asks for at least 2 characters. */
const MIN_NAME_LENGTH = 2;
/** `participants.display_name` is `varchar(200)`. */
const MAX_NAME_LENGTH = 200;

export type PendingRequest =
  | {
      status: 'pending';
      participantId: string;
      classroomSessionId: string;
      /** Opaque classroom-scoped reference for this browser to keep. */
      identityReference: string;
      /** `AUTO` classes admit the student next (T13.42); `MANUAL` waits. */
      admissionMode: string;
      /** False while the class is created but not started (UI35). */
      classStarted: boolean;
      requestedAt: Date;
    }
  /** Blank, under 2 characters or over 200 after trimming. */
  | { status: 'invalid_name' }
  | Exclude<JoinEligibility, { status: 'eligible' }>;

/**
 * Records a student's request to join a class (T13.43): step 3 of the
 * student-joining flow in the detailed database design. The student is
 * saved as a `PENDING` participant; that is not admission and grants no
 * seat or media access. Admission goes through `SeatAllocationService`.
 *
 * The join code, class state, seat limit and block are checked by
 * `JoinEligibilityService` first, and nothing is saved when they fail.
 */
@Injectable()
export class PendingRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eligibility: JoinEligibilityService,
  ) {}

  async request(params: {
    code: string;
    displayName: string;
    now?: Date;
  }): Promise<PendingRequest> {
    const displayName = params.displayName.trim();
    if (
      displayName.length < MIN_NAME_LENGTH ||
      displayName.length > MAX_NAME_LENGTH
    ) {
      return { status: 'invalid_name' };
    }

    const now = params.now ?? new Date();
    const eligibility = await this.eligibility.check({
      code: params.code,
      now,
    });
    if (eligibility.status !== 'eligible') {
      return eligibility;
    }

    // TODO(D03): how the reference reaches and stays with the browser
    // (T13.46), and whether a browser that already holds one reuses its
    // row instead of adding another (T13.49), is unresolved. Until then
    // every request adds a new participant, so a block can be bypassed by
    // asking again from a browser without its reference.
    const identityReference = randomBytes(32).toString('base64url');

    // TODO(D02): pending-request timeout is unresolved; requests do not
    // expire.
    const participant = await this.prisma.participant.create({
      data: {
        classroomSessionId: eligibility.classroomSessionId,
        identityReference,
        displayName,
        admissionState: 'PENDING',
        connectionState: 'DISCONNECTED',
        requestedAt: now,
      },
      select: { id: true },
    });

    return {
      status: 'pending',
      participantId: participant.id,
      classroomSessionId: eligibility.classroomSessionId,
      identityReference,
      admissionMode: eligibility.admissionMode,
      classStarted: eligibility.classStarted,
      requestedAt: now,
    };
  }
}
