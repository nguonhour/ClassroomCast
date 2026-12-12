import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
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
} from '@nestjs/swagger';
import {
  StaffProfileDoc,
  StaffLoginDoc,
  errorBody,
} from './staff-auth.openapi';
import { RedisService } from '../../redis.service';
import { JwtService } from '@nestjs/jwt';
import type { CookieOptions, Response } from 'express';
import { StaffAuthGuard, type StaffRequest } from './staff-auth.guard';
import { StaffCredentialsService } from './staff-credentials.service';
import { RequestOriginGuard } from './request-origin.guard';
import { StaffSessionsService } from './staff-sessions.service';

const ACCESS_SECONDS = 15 * 60;
const SESSION_MS = 8 * 60 * 60 * 1000;
const accessCookie: CookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: 'strict',
  path: '/api',
};
const refreshCookie: CookieOptions = { ...accessCookie, path: '/api/auth' };

@ApiTags('Staff authentication')
@Controller('auth')
export class StaffAuthController {
  constructor(
    private readonly redis: RedisService,
    private readonly credentials: StaffCredentialsService,
    private readonly sessions: StaffSessionsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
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
    const retryAfter = await this.redis.loginRetryAfter(
      res.req.ip ?? res.req.socket.remoteAddress ?? 'unknown',
      this.config.getOrThrow<number>('STAFF_LOGIN_MAX_ATTEMPTS'),
      this.config.getOrThrow<number>('STAFF_LOGIN_WINDOW_SECONDS'),
    );
    if (retryAfter > 0) {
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
    if (!userId)
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' });

    const expiresAt = new Date(Date.now() + SESSION_MS);
    const { sessionId, refreshToken, profile } = await this.sessions.issue(
      userId,
      expiresAt,
    );
    const accessToken = this.jwt.sign(
      { sub: userId, sid: sessionId },
      {
        algorithm: 'HS256',
        expiresIn: ACCESS_SECONDS,
      },
    );
    res.cookie('staff_access', accessToken, {
      ...accessCookie,
      maxAge: ACCESS_SECONDS * 1000,
    });
    res.cookie('staff_refresh', refreshToken, {
      ...refreshCookie,
      expires: expiresAt,
    });
    return { ...profile, expiresAt };
  }

  @ApiOperation({ summary: 'Sign out the current device' })
  @ApiCookieAuth('staff_refresh')
  @ApiNoContentResponse({
    description: 'Revokes this session and clears both cookies.',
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
    const refreshToken = cookies?.match(
      /(?:^|;\s*)staff_refresh=([A-Za-z0-9_-]{43})(?:;|$)/,
    )?.[1];
    if (!refreshToken)
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    await this.sessions.revoke(refreshToken);
    res.clearCookie('staff_access', accessCookie);
    res.clearCookie('staff_refresh', refreshCookie);
  }

  @ApiOperation({ summary: 'Read the signed-in staff profile' })
  @ApiCookieAuth('staff_access')
  @ApiOkResponse({ type: StaffProfileDoc })
  @ApiUnauthorizedResponse({ schema: errorBody('SESSION_EXPIRED') })
  @Get('me')
  @UseGuards(StaffAuthGuard)
  @Header('Cache-Control', 'no-store')
  me(@Req() request: StaffRequest) {
    return request.user;
  }
}
