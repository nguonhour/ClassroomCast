import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import type { RequestWithParticipant } from '../media/admitted-participant.guard';
import { readCookie, SESSION_COOKIE } from './participant-credential';
import { ParticipantSessionService } from './participant-session.service';

/**
 * Puts the admitted participant session (T13.47) on the request for
 * `AdmittedParticipantGuard`. A missing, expired or forged token leaves
 * the request without one, and the guard refuses it with 401.
 *
 * Only the session cookie counts: the pending credential never reaches the
 * media routes, and nothing is read from the body or query.
 */
@Injectable()
export class ParticipantSessionMiddleware implements NestMiddleware {
  constructor(private readonly sessions: ParticipantSessionService) {}

  use(request: RequestWithParticipant, _: Response, next: NextFunction) {
    delete request.participantSession;
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    const claims = token ? this.sessions.verify(token) : null;
    if (claims) {
      request.participantSession = { participantId: claims.participantId };
    }
    next();
  }
}
