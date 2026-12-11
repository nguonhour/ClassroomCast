import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class RequestOriginGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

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

    if (
      fetchSite === 'cross-site' ||
      (origin &&
        origin !== this.config.getOrThrow<string>('WEB_ORIGIN') &&
        origin !== docsOrigin)
    ) {
      throw new ForbiddenException({ code: 'ACCESS_DENIED' });
    }

    return true;
  }
}
