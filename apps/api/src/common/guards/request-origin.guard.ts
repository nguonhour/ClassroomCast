import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { SecurityEventsService } from '../security/security-events.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class RequestOriginGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method)) {
      return true;
    }

    const origin = request.headers.origin;
    const fetchSite = request.headers['sec-fetch-site'];
    const docsOrigin =
      this.config.get<string>('NODE_ENV') === 'development'
        ? `http://localhost:${this.config.getOrThrow<number>('PORT')}`
        : undefined;
    const trustedOrigins = new Set([
      this.config.getOrThrow<string>('WEB_ORIGIN'),
      docsOrigin,
    ]);
    let rejectionReason:
      'missing_origin' | 'untrusted_origin' | 'unsafe_fetch_site' | undefined;

    if (!origin) {
      rejectionReason = 'missing_origin';
    } else if (!trustedOrigins.has(origin)) {
      rejectionReason = 'untrusted_origin';
    } else if (
      fetchSite !== undefined &&
      !['same-origin', 'same-site'].includes(fetchSite)
    ) {
      rejectionReason = 'unsafe_fetch_site';
    }

    if (rejectionReason) {
      this.securityEvents.record({
        event: 'security.request_origin.rejected',
        reason: rejectionReason,
      });
      throw new ForbiddenException({ code: 'ACCESS_DENIED' });
    }

    return true;
  }
}
