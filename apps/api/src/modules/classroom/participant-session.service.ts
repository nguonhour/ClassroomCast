import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

/**
 * TODO(D03): provisional lifetime. The browser exchanges its pending
 * credential again (T13.47) while it is still admitted.
 */
export const SESSION_SECONDS = 15 * 60;

const AUDIENCE = 'classroomcast-participant';

export interface ParticipantSessionClaims {
  participantId: string;
  classroomSessionId: string;
}

/**
 * Signs and reads the admitted participant session (T13.47): a short-lived
 * token naming one participant in one class. It proves who the browser is,
 * not that it may still watch: `AdmittedParticipantGuard` rereads the
 * participant's admission state on every request.
 *
 * The signing key is derived from `STAFF_JWT_SECRET`, so a student token
 * never verifies as a staff token or the other way round.
 */
@Injectable()
export class ParticipantSessionService {
  private readonly secret: string;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.secret = createHmac(
      'sha256',
      config.getOrThrow<string>('STAFF_JWT_SECRET'),
    )
      .update('classroomcast:participant-session')
      .digest('base64url');
  }

  issue(claims: ParticipantSessionClaims, now = new Date()) {
    const issuedAt = Math.floor(now.getTime() / 1000);
    const token = this.jwt.sign(
      {
        sub: claims.participantId,
        cid: claims.classroomSessionId,
        iat: issuedAt,
      },
      {
        secret: this.secret,
        algorithm: 'HS256',
        audience: AUDIENCE,
        expiresIn: SESSION_SECONDS,
      },
    );
    return {
      token,
      expiresAt: new Date((issuedAt + SESSION_SECONDS) * 1000),
    };
  }

  /** The claims of a valid, unexpired token, or null. */
  verify(token: string): ParticipantSessionClaims | null {
    try {
      const claims = this.jwt.verify<{ sub?: unknown; cid?: unknown }>(token, {
        secret: this.secret,
        algorithms: ['HS256'],
        audience: AUDIENCE,
      });
      if (typeof claims.sub !== 'string' || typeof claims.cid !== 'string') {
        return null;
      }
      return { participantId: claims.sub, classroomSessionId: claims.cid };
    } catch {
      return null;
    }
  }
}
