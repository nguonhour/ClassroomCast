import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { StaffAuthMetadata } from '@classroomcast/shared';
import type { Request } from 'express';
import { StaffSessionsService } from './staff-sessions.service';
import {
  STAFF_ACCESS_TOKEN_PURPOSE,
  STAFF_ACCESS_TOKEN_TTL_SECONDS,
  STAFF_JWT_AUDIENCE,
  STAFF_JWT_ISSUER,
} from '../../common/security/jwt-security';
import { SecurityEventsService } from '../../common/security/security-events.service';

export interface StaffRequest extends Request {
  user: Awaited<ReturnType<StaffSessionsService['currentUser']>>['user'];
  authMetadata: StaffAuthMetadata;
  sessionId: string;
}

@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly sessions: StaffSessionsService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<StaffRequest>();
    Object.assign(request, await this.authenticate(request.headers.cookie));
    return true;
  }

  async authenticate(cookies: string | undefined) {
    const token = cookies?.match(/(?:^|;\s*)staff_access=([^;]+)/)?.[1];
    if (!token) {
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    }

    let claims: {
      sub?: string;
      sid?: string;
      exp?: number;
      token_use?: string;
    };
    try {
      claims = await this.jwt.verifyAsync(token, {
        algorithms: ['HS256'],
        issuer: STAFF_JWT_ISSUER,
        audience: STAFF_JWT_AUDIENCE,
        maxAge: STAFF_ACCESS_TOKEN_TTL_SECONDS,
      });
    } catch (error) {
      this.logJwtClaimRejection(error);
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    }

    if (
      typeof claims.sub !== 'string' ||
      typeof claims.sid !== 'string' ||
      typeof claims.exp !== 'number' ||
      !Number.isSafeInteger(claims.exp) ||
      claims.token_use !== STAFF_ACCESS_TOKEN_PURPOSE
    ) {
      if (claims.token_use !== STAFF_ACCESS_TOKEN_PURPOSE) {
        this.securityEvents.record({
          event: 'security.jwt.rejected',
          reason: 'invalid_token_purpose',
        });
      }
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    }

    const currentSession = await this.sessions.currentUser(
      claims.sub,
      claims.sid,
    );
    return {
      user: currentSession.user,
      sessionId: claims.sid,
      authMetadata: {
        accessExpiresAt: new Date(claims.exp * 1000).toISOString(),
        sessionExpiresAt: currentSession.sessionExpiresAt.toISOString(),
        serverTime: new Date().toISOString(),
      },
    };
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
