import { Injectable } from '@nestjs/common';
import {
  PendingRequestService,
  type PendingRequest,
} from './pending-request.service';
import { SeatAllocationService } from './seat-allocation.service';

export type StudentJoin =
  | {
      status: 'admitted';
      participantId: string;
      classroomSessionId: string;
      /** The pending credential for this browser to keep (T13.46). */
      credential: string;
      identityReference: string;
      admittedAt: Date;
    }
  | PendingRequest;

/**
 * A student asks to join a class with its code (T13.42). The request is
 * saved as pending first (T13.43). In an `AUTO` class the student is then
 * admitted straight away through `SeatAllocationService`, so automatic
 * admission takes the same class-row lock and seat limit as a teacher's
 * approval. In a `MANUAL` class the student waits for the teacher.
 *
 * A student in an `AUTO` class stays `PENDING` when the class has not
 * started, or when the last seat went to someone else while they joined.
 * Admission grants no media access by itself.
 */
@Injectable()
export class StudentJoinService {
  constructor(
    private readonly pendingRequests: PendingRequestService,
    private readonly seats: SeatAllocationService,
  ) {}

  async join(params: {
    code: string;
    displayName: string;
    /** What the student typed; see `PendingRequestService`. */
    studentReference?: string | null;
    /** The pending credential the browser sent, if any (T13.46). */
    credential?: string;
    /** The browser's join request key, if it sent one (T13.49). */
    requestKey?: string;
    now?: Date;
  }): Promise<StudentJoin> {
    const now = params.now ?? new Date();
    const request = await this.pendingRequests.request({ ...params, now });
    if (request.status !== 'pending' || request.admissionMode !== 'AUTO') {
      return request;
    }

    // TODO: students left waiting in an AUTO class are not admitted when
    // the class starts or a seat frees up; the start-class operation does
    // not exist yet. TODO(D02): seat reservation and request timeout are
    // unresolved, so they wait until the teacher acts.
    const seat = await this.seats.admit({
      classroomSessionId: request.classroomSessionId,
      participantId: request.participantId,
      now,
    });
    if (seat.status !== 'admitted') {
      return request;
    }
    return {
      status: 'admitted',
      participantId: request.participantId,
      classroomSessionId: request.classroomSessionId,
      credential: request.credential,
      identityReference: request.identityReference,
      admittedAt: seat.admittedAt,
    };
  }
}
