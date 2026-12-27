import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  JoinEligibilityService,
  type JoinEligibility,
} from './join-eligibility.service';
import {
  isCredential,
  newCredential,
  participantReference,
  requestKeyCredential,
} from '../participants/participant-credential';
import { PrismaService } from '../../common/database/prisma.service';
import { STUDENT_REFERENCE, typedReference } from '../roster/roster-rules';

/** The V1.0 student join screen (UI12) asks for at least 2 characters. */
const MIN_NAME_LENGTH = 2;
/** `participants.display_name` is `varchar(200)`. */
const MAX_NAME_LENGTH = 200;

export type PendingRequest =
  | {
      status: 'pending';
      newlyPending: boolean;
      participantId: string;
      classroomSessionId: string;
      /**
       * The pending credential (T13.46) for this browser to keep: the one
       * it sent, or a new one. Never stored.
       */
      credential: string;
      /** The classroom-scoped digest stored for this browser. */
      identityReference: string;
      /** `AUTO` classes admit the student next (T13.42); `MANUAL` waits. */
      admissionMode: string;
      /** False while the class is created but not started (UI35). */
      classStarted: boolean;
      /** When this browser first asked; asking again keeps it (UI12, UI35). */
      requestedAt: Date;
    }
  /** This browser already holds a seat in the class (T13.49). */
  | {
      status: 'already_admitted';
      participantId: string;
      classroomSessionId: string;
      credential: string;
      admittedAt: Date;
    }
  /** Blank, under 2 characters or over 200 after trimming. */
  | { status: 'invalid_name' }
  /** Not a student reference such as `WPA-008`. */
  | { status: 'invalid_reference' }
  | Exclude<JoinEligibility, { status: 'eligible' }>;

/**
 * Records a student's request to join a class (T13.43): step 3 of the
 * student-joining flow in the detailed database design. The student is
 * saved as a `PENDING` participant; that is not admission and grants no
 * seat or media access. Admission goes through `SeatAllocationService`.
 *
 * The join code, class state, seat limit and block are checked by
 * `JoinEligibilityService` first, and nothing is saved when they fail.
 *
 * One participant per browser per class (T13.49), as in the V1.0
 * prototype: a browser that sends its pending credential gets its own row
 * back instead of a new one. Still waiting, it keeps waiting under the
 * new name; already admitted, nothing changes; declined or removed, it
 * waits again for the teacher, keeping its first request time. Requests
 * from one browser run one at a time, so a double submit adds one row.
 *
 * A browser with no credential yet sends a request key instead, and keeps
 * sending the same one until it gets an answer. Its credential is derived
 * from the key, so a retry after a lost first response (cookie never
 * arrived) is the same browser too. A sent credential wins over a key.
 *
 * TODO(D03): provisional. A browser that lost its credential is a new
 * student, and the database does not enforce one row per reference (D28
 * keeps that index for D03).
 */
@Injectable()
export class PendingRequestService {
  /** Keys request-key credentials; derived like the participant session key. */
  private readonly requestKeySecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly eligibility: JoinEligibilityService,
    config: ConfigService,
  ) {
    this.requestKeySecret = createHmac(
      'sha256',
      config.getOrThrow<string>('STAFF_JWT_SECRET'),
    )
      .update('classroomcast:join-request-key')
      .digest('base64url');
  }

  async request(params: {
    code: string;
    displayName: string;
    /**
     * For roster matching only (D32); never proof of who the student is.
     * Left out, it keeps the one sent before; blank clears it.
     */
    studentReference?: string | null;
    /** The pending credential the browser sent, if any (T13.46). */
    credential?: string;
    /** A well-formed join request key, used when no credential was sent. */
    requestKey?: string;
    now?: Date;
  }): Promise<PendingRequest> {
    const displayName = params.displayName.trim();
    if (
      displayName.length < MIN_NAME_LENGTH ||
      displayName.length > MAX_NAME_LENGTH
    ) {
      return { status: 'invalid_name' };
    }
    const studentReference = typedReference(params.studentReference);
    if (studentReference && !STUDENT_REFERENCE.test(studentReference)) {
      return { status: 'invalid_reference' };
    }

    const now = params.now ?? new Date();
    const credential = isCredential(params.credential)
      ? params.credential
      : params.requestKey
        ? requestKeyCredential(params.requestKey, this.requestKeySecret)
        : newCredential();
    const eligibility = await this.eligibility.check({
      code: params.code,
      credential,
      now,
    });
    if (eligibility.status !== 'eligible') {
      return eligibility;
    }
    const { classroomSessionId } = eligibility;
    const identityReference = participantReference(
      credential,
      classroomSessionId,
    );

    return this.prisma.$transaction(async (tx) => {
      // Serialises requests from this browser in this class only, so
      // other students joining are not held up.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${identityReference}, 0))`;
      // Eligibility was checked before this transaction. Share the row with
      // other joiners but serialize the write with closure and cancellation.
      const [active] = await tx.$queryRaw<
        { classroom_state: string; admission_mode: string }[]
      >`
        SELECT classroom_state, admission_mode FROM classroom_sessions
        WHERE id = ${classroomSessionId}::uuid AND classroom_state IN ('CREATED', 'OPEN')
        FOR SHARE`;
      if (!active) return { status: 'class_ended' };
      const existing = await tx.participant.findFirst({
        where: { classroomSessionId, identityReference },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          admissionState: true,
          requestedAt: true,
          admittedAt: true,
        },
      });

      const pending = (participantId: string, requestedAt: Date) =>
        ({
          status: 'pending',
          newlyPending: existing?.admissionState !== 'PENDING',
          participantId,
          classroomSessionId,
          credential,
          identityReference,
          admissionMode: active.admission_mode,
          classStarted: active.classroom_state === 'OPEN',
          requestedAt,
        }) as const;

      switch (existing?.admissionState) {
        case undefined:
          break;
        case 'ADMITTED':
          return {
            status: 'already_admitted',
            participantId: existing.id,
            classroomSessionId,
            credential,
            admittedAt: existing.admittedAt ?? existing.requestedAt,
          };
        case 'BLOCKED':
          return { status: 'blocked' };
        case 'PENDING':
        case 'REJECTED':
        case 'REMOVED':
          // TODO(D02): no request timeout or cancel state yet. The time of
          // the decline or removal stays on the row.
          await tx.participant.update({
            where: { id: existing.id },
            data: { displayName, studentReference, admissionState: 'PENDING' },
          });
          return pending(existing.id, existing.requestedAt);
      }

      // TODO(D02): pending-request timeout is unresolved; requests do not
      // expire.
      const participant = await tx.participant.create({
        data: {
          classroomSessionId,
          identityReference,
          displayName,
          studentReference,
          admissionState: 'PENDING',
          connectionState: 'DISCONNECTED',
          requestedAt: now,
        },
        select: { id: true },
      });
      return pending(participant.id, now);
    });
  }
}
