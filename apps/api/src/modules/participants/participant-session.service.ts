import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  PARTICIPANT_JWT_AUDIENCE,
  PARTICIPANT_JWT_ISSUER,
  PARTICIPANT_SESSION_TOKEN_PURPOSE,
  PARTICIPANT_SESSION_TOKEN_TTL_SECONDS,
} from '../../common/security/jwt-security';
import { SecurityEventsService } from '../../common/security/security-events.service';

/**
 * TODO(D03): provisional lifetime. The browser exchanges its pending
 * credential again (T13.47) while it is still admitted.
 */
export const SESSION_SECONDS = PARTICIPANT_SESSION_TOKEN_TTL_SECONDS;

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
    private readonly securityEvents: SecurityEventsService,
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
        token_use: PARTICIPANT_SESSION_TOKEN_PURPOSE,
      },
      {
        secret: this.secret,
        algorithm: 'HS256',
        issuer: PARTICIPANT_JWT_ISSUER,
        audience: PARTICIPANT_JWT_AUDIENCE,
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
    const verified = this.verifyWithExpiry(token);
    if (!verified) return null;
    return {
      participantId: verified.participantId,
      classroomSessionId: verified.classroomSessionId,
    };
  }

  verifyWithExpiry(token: string) {
    try {
      const claims = this.jwt.verify<{
        sub?: unknown;
        cid?: unknown;
        exp?: unknown;
        token_use?: unknown;
      }>(token, {
        secret: this.secret,
        algorithms: ['HS256'],
        issuer: PARTICIPANT_JWT_ISSUER,
        audience: PARTICIPANT_JWT_AUDIENCE,
        maxAge: SESSION_SECONDS,
      });
      if (
        typeof claims.sub !== 'string' ||
        typeof claims.cid !== 'string' ||
        typeof claims.exp !== 'number' ||
        !Number.isSafeInteger(claims.exp) ||
        claims.token_use !== PARTICIPANT_SESSION_TOKEN_PURPOSE
      ) {
        if (claims.token_use !== PARTICIPANT_SESSION_TOKEN_PURPOSE) {
          this.securityEvents.record({
            event: 'security.jwt.rejected',
            reason: 'invalid_token_purpose',
          });
        }
        return null;
      }
      return {
        participantId: claims.sub,
        classroomSessionId: claims.cid,
        expiresAt: claims.exp * 1000,
      };
    } catch (error) {
      this.logJwtClaimRejection(error);
      return null;
    }
  }

  private logJwtClaimRejection(error: unknown): void {
    if (!(error instanceof Error)) return;
    const message = error.message.toLowerCase();
    const reason:
      'invalid_issuer' | 'invalid_audience' | 'invalid_algorithm' | undefined =
      message.includes('issuer')
        ? 'invalid_issuer'
        : message.includes('audience')
          ? 'invalid_audience'
          : message.includes('algorithm')
            ? 'invalid_algorithm'
            : undefined;
    if (reason)
      this.securityEvents.record({ event: 'security.jwt.rejected', reason });
  }
}
