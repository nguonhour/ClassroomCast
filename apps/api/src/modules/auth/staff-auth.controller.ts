import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { CookieOptions, Response } from 'express';
import { StaffCredentialsService } from './staff-credentials.service';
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

@Controller('auth')
export class StaffAuthController {
  constructor(
    private readonly credentials: StaffCredentialsService,
    private readonly sessions: StaffSessionsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private checkOrigin(origin?: string, fetchSite?: string) {
    if (
      fetchSite === 'cross-site' ||
      (origin && origin !== this.config.getOrThrow<string>('WEB_ORIGIN'))
    ) {
      throw new ForbiddenException({ code: 'ACCESS_DENIED' });
    }
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(
    @Body() body: unknown,
    @Headers('origin') origin: string | undefined,
    @Headers('sec-fetch-site') fetchSite: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.checkOrigin(origin, fetchSite);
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

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Headers('cookie') cookies: string | undefined,
    @Headers('origin') origin: string | undefined,
    @Headers('sec-fetch-site') fetchSite: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.checkOrigin(origin, fetchSite);
    const refreshToken = cookies?.match(
      /(?:^|;\s*)staff_refresh=([A-Za-z0-9_-]{43})(?:;|$)/,
    )?.[1];
    if (!refreshToken)
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    await this.sessions.revoke(refreshToken);
    res.clearCookie('staff_access', accessCookie);
    res.clearCookie('staff_refresh', refreshCookie);
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  async me(@Headers('cookie') cookies: string | undefined) {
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

    return this.sessions.currentUser(claims.sub, claims.sid);
  }
}
