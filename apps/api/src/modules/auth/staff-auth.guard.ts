import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { StaffSessionsService } from './staff-sessions.service';

export interface StaffRequest extends Request {
  user: Awaited<ReturnType<StaffSessionsService['currentUser']>>;
}

@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly sessions: StaffSessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<StaffRequest>();
    const cookies = request.headers.cookie;
    const token = cookies?.match(/(?:^|;\s*)staff_access=([^;]+)/)?.[1];
    if (!token) {
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    }

    let claims: { sub?: string; sid?: string };
    try {
      claims = await this.jwt.verifyAsync(token, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    }

    if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string') {
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    }

    request.user = await this.sessions.currentUser(claims.sub, claims.sid);
    return true;
  }
}
