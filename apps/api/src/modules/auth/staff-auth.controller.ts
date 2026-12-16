import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiTags,
  ApiOperation,
  ApiBody,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiCookieAuth,
  ApiTooManyRequestsResponse,
  ApiServiceUnavailableResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';
import {
  StaffProfileDoc,
  StaffLoginDoc,
  StaffRefreshDoc,
  StaffSessionDoc,
} from './staff-auth.openapi';
import { errorBody } from '../../common/openapi/error-body';
import type { StaffAuthMetadata } from '@classroomcast/shared';
import { RedisService } from '../../common/database/redis.service';
import { JwtService } from '@nestjs/jwt';
import type { CookieOptions, Response } from 'express';
import { StaffAuthGuard, type StaffRequest } from './staff-auth.guard';
import { StaffCredentialsService } from './staff-credentials.service';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffSessionsService } from './staff-sessions.service';
import {
  STAFF_ACCESS_TOKEN_PURPOSE,
  STAFF_ACCESS_TOKEN_TTL_SECONDS,
  STAFF_JWT_AUDIENCE,
  STAFF_JWT_ISSUER,
} from '../../common/security/jwt-security';
import { createHmac } from 'node:crypto';
import { SecurityEventsService } from '../../common/security/security-events.service';

const ACCESS_SECONDS = STAFF_ACCESS_TOKEN_TTL_SECONDS;
const SESSION_MS = 8 * 60 * 60 * 1000;
const accessCookie: CookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: 'strict',
  path: '/api',
};
const refreshCookie: CookieOptions = { ...accessCookie, path: '/api/auth' };
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readRefreshCookie(cookies?: string): string | undefined {
  return cookies?.match(
    /(?:^|;\s*)staff_refresh=([A-Za-z0-9_-]{43})(?:;|$)/,
  )?.[1];
}

function readAccessCookie(cookies?: string): string | undefined {
  return cookies?.match(/(?:^|;\s*)staff_access=([^;\s]+)(?:;|$)/)?.[1];
}

@ApiTags('Staff authentication')
@Controller('auth')
export class StaffAuthController {
  constructor(
    private readonly redis: RedisService,
    private readonly credentials: StaffCredentialsService,
    private readonly sessions: StaffSessionsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  @ApiOperation({ summary: 'Sign in with a staff account' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['username', 'password'],
      properties: {
        username: { type: 'string', minLength: 1, example: 'teacher' },
        password: {
          type: 'string',
          format: 'password',
          writeOnly: true,
          minLength: 1,
        },
      },
    },
  })
  @ApiOkResponse({
    type: StaffLoginDoc,
    description:
      'Sets Secure, HttpOnly, SameSite=Strict cookies: staff_access for 15 minutes and staff_refresh for the eight-hour session.',
  })
  @ApiBadRequestResponse({ schema: errorBody('INVALID_REQUEST') })
  @ApiUnauthorizedResponse({ schema: errorBody('INVALID_CREDENTIALS') })
  @ApiForbiddenResponse({ schema: errorBody('ACCESS_DENIED') })
  @ApiTooManyRequestsResponse({
    schema: errorBody('RATE_LIMITED'),
    headers: {
      'Retry-After': {
        schema: { type: 'integer' },
        description: 'Seconds until the next login attempt is allowed.',
      },
    },
  })
  @ApiServiceUnavailableResponse({
    schema: errorBody('AUTH_SERVICE_UNAVAILABLE'),
    description:
      'Login is denied when the shared Redis rate limiter is unavailable.',
  })
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(RequestOriginGuard)
  async login(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (
      !body ||
      typeof body !== 'object' ||
      !('username' in body) ||
      typeof body.username !== 'string' ||
      !body.username.trim() ||
      !('password' in body) ||
      typeof body.password !== 'string' ||
      !body.password
    ) {
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    }
    const rawIp = res.req.ip ?? res.req.socket.remoteAddress ?? 'unknown';
    const clientIp = rawIp.replace(/^::ffff:/i, '').toLowerCase();
    const normalizedUsername = body.username
      .normalize('NFKC')
      .trim()
      .toLowerCase();
    const usernameKey = createHmac(
      'sha256',
      this.config.getOrThrow<string>('STAFF_JWT_SECRET'),
    )
      .update('classroomcast:staff-login-rate-limit:v1\0')
      .update(normalizedUsername)
      .digest('hex');
    let retryAfter: number;
    try {
      retryAfter = await this.redis.loginRetryAfter(
        clientIp,
        usernameKey,
        this.config.getOrThrow<number>('STAFF_LOGIN_MAX_ATTEMPTS'),
        this.config.getOrThrow<number>('STAFF_LOGIN_WINDOW_SECONDS'),
        this.config.getOrThrow<number>('STAFF_LOGIN_USERNAME_MAX_ATTEMPTS'),
        this.config.getOrThrow<number>('STAFF_LOGIN_USERNAME_WINDOW_SECONDS'),
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
    if (retryAfter > 0) {
      this.securityEvents.record({ event: 'auth.login.rate_limited' });
      res.setHeader('Retry-After', retryAfter);
      throw new HttpException(
        { code: 'RATE_LIMITED' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const userId = await this.credentials.validate(
      body.username,
      body.password,
    );
    if (!userId) {
      this.securityEvents.record({ event: 'auth.login.failed' });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' });
    }

    const expiresAt = new Date(Date.now() + SESSION_MS);
    const { sessionId, refreshToken, profile } = await this.sessions.issue(
      userId,
      expiresAt,
    );
    const metadata = this.setSessionCookies(
      res,
      userId,
      sessionId,
      refreshToken,
      expiresAt,
    );
    return { ...profile, ...metadata };
  }

  private setSessionCookies(
    res: Response,
    userId: string,
    sessionId: string,
    refreshToken: string,
    sessionExpiresAt: Date,
  ): StaffAuthMetadata {
    const serverTime = Date.now();
    const issuedAt = Math.floor(serverTime / 1000);
    const seconds = Math.min(
      ACCESS_SECONDS,
      Math.max(0, Math.floor(sessionExpiresAt.getTime() / 1000) - issuedAt),
    );
    const accessToken = this.jwt.sign(
      {
        sub: userId,
        sid: sessionId,
        iat: issuedAt,
        token_use: STAFF_ACCESS_TOKEN_PURPOSE,
      },
      {
        algorithm: 'HS256',
        issuer: STAFF_JWT_ISSUER,
        audience: STAFF_JWT_AUDIENCE,
        expiresIn: seconds,
      },
    );
    res.cookie('staff_access', accessToken, {
      ...accessCookie,
      maxAge: seconds * 1000,
    });
    res.cookie('staff_refresh', refreshToken, {
      ...refreshCookie,
      expires: sessionExpiresAt,
    });
    return {
      accessExpiresAt: new Date((issuedAt + seconds) * 1000).toISOString(),
      sessionExpiresAt: sessionExpiresAt.toISOString(),
      serverTime: new Date(serverTime).toISOString(),
    };
  }

  @ApiOperation({ summary: 'Renew access for the current staff session' })
  @ApiCookieAuth('staff_refresh')
  @ApiOkResponse({
    type: StaffRefreshDoc,
    description:
      'Rotates both cookies and returns non-sensitive expiry metadata within the original session deadline.',
  })
  @ApiUnauthorizedResponse({ schema: errorBody('SESSION_EXPIRED') })
  @ApiForbiddenResponse({ schema: errorBody('ACCESS_DENIED') })
  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(RequestOriginGuard)
  async refresh(
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const presentedRefreshToken = readRefreshCookie(cookies);
    if (!presentedRefreshToken)
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    const { userId, sessionId, refreshToken, expiresAt } =
      await this.sessions.renew(presentedRefreshToken);
    const metadata = this.setSessionCookies(
      res,
      userId,
      sessionId,
      refreshToken,
      expiresAt,
    );
    return metadata;
  }

  @ApiOperation({ summary: 'Sign out the current device' })
  @ApiCookieAuth('staff_refresh')
  @ApiNoContentResponse({
    description:
      'Revokes this session or confirms it is already inactive, then clears both cookies.',
  })
  @ApiUnauthorizedResponse({ schema: errorBody('SESSION_EXPIRED') })
  @ApiForbiddenResponse({ schema: errorBody('ACCESS_DENIED') })
  @Post('logout')
  @HttpCode(204)
  @UseGuards(RequestOriginGuard)
  async logout(
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = readRefreshCookie(cookies);
    let result = refreshToken
      ? await this.sessions.revoke(refreshToken)
      : 'unknown';

    if (result === 'unknown') {
      const accessToken = readAccessCookie(cookies);
      if (accessToken) {
        let claims:
          { sub?: unknown; sid?: unknown; token_use?: unknown } | undefined;
        try {
          claims = await this.jwt.verifyAsync<{
            sub?: unknown;
            sid?: unknown;
            token_use?: unknown;
          }>(accessToken, {
            algorithms: ['HS256'],
            issuer: STAFF_JWT_ISSUER,
            audience: STAFF_JWT_AUDIENCE,
            ignoreExpiration: true,
          });
        } catch (error) {
          this.logJwtClaimRejection(error);
          // An invalid access cookie cannot identify a session to revoke.
        }
        if (
          claims &&
          typeof claims.sub === 'string' &&
          UUID_PATTERN.test(claims.sub) &&
          typeof claims.sid === 'string' &&
          UUID_PATTERN.test(claims.sid) &&
          claims.token_use === STAFF_ACCESS_TOKEN_PURPOSE
        ) {
          result = await this.sessions.revokeBySession(claims.sub, claims.sid);
        } else if (claims && claims.token_use !== STAFF_ACCESS_TOKEN_PURPOSE) {
          this.securityEvents.record({
            event: 'security.jwt.rejected',
            reason: 'invalid_token_purpose',
          });
        }
      }
    }

    if (result === 'unknown')
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });

    res.clearCookie('staff_access', accessCookie);
    res.clearCookie('staff_refresh', refreshCookie);
  }

  @ApiOperation({ summary: 'Read the signed-in staff profile' })
  @ApiCookieAuth('staff_access')
  @ApiOkResponse({
    type: StaffProfileDoc,
    description:
      'Returns the staff profile and non-sensitive session expiry metadata.',
  })
  @ApiUnauthorizedResponse({ schema: errorBody('SESSION_EXPIRED') })
  @Get('me')
  @UseGuards(StaffAuthGuard)
  @Header('Cache-Control', 'no-store')
  me(@Req() request: StaffRequest) {
    return { ...request.user, ...request.authMetadata };
  }

  @ApiOperation({ summary: 'List this account’s staff sessions' })
  @ApiCookieAuth('staff_access')
  @ApiOkResponse({ type: StaffSessionDoc, isArray: true })
  @ApiUnauthorizedResponse({ schema: errorBody('SESSION_EXPIRED') })
  @Get('sessions')
  @UseGuards(StaffAuthGuard)
  @Header('Cache-Control', 'no-store')
  listSessions(@Req() request: StaffRequest) {
    return this.sessions.listForUser(request.user.id, request.sessionId);
  }

  @ApiOperation({ summary: 'Revoke another session belonging to this account' })
  @ApiCookieAuth('staff_access')
  @ApiNoContentResponse({
    description: 'The other active session and its refresh tokens are revoked.',
  })
  @ApiConflictResponse({ schema: errorBody('CURRENT_SESSION') })
  @ApiNotFoundResponse({ schema: errorBody('SESSION_NOT_FOUND') })
  @ApiUnauthorizedResponse({ schema: errorBody('SESSION_EXPIRED') })
  @Delete('sessions/:sessionId')
  @HttpCode(204)
  @UseGuards(RequestOriginGuard, StaffAuthGuard)
  async revokeOtherSession(
    @Req() request: StaffRequest,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    await this.sessions.revokeOtherSession(
      request.user.id,
      request.sessionId,
      sessionId,
    );
  }

  private logJwtClaimRejection(error: unknown): void {
    if (!(error instanceof Error)) return;
    const message = error.message.toLowerCase();
    const reason: 'invalid_issuer' | 'invalid_audience' | undefined =
      message.includes('issuer')
        ? 'invalid_issuer'
        : message.includes('audience')
          ? 'invalid_audience'
          : undefined;
    if (reason)
      this.securityEvents.record({ event: 'security.jwt.rejected', reason });
  }
}
