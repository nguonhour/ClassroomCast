import { randomUUID, createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Express } from 'express';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/prisma.service';

describe('staff login and logout (HTTP and PostgreSQL)', () => {
  const username = `staff-auth-${randomUUID()}`;
  const password = randomUUID();
  let app: INestApplication<App>;
  let db: PrismaService;
  let userId: string;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    // Supertest connects over loopback. Give each run its own test client addresses.
    (app.getHttpAdapter().getInstance() as Express).set(
      'trust proxy',
      'loopback',
    );
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Test Teacher',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    try {
      if (userId) {
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId } },
        });
        await db.authSession.deleteMany({ where: { userId } });
        await db.user.delete({ where: { id: userId } });
      }
    } finally {
      await app?.close();
    }
  });

  const clientIp = `fd00::${randomUUID().slice(0, 4)}:${randomUUID().slice(0, 4)}`;
  const login = (body: object, ip = clientIp) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', ip)
      .send(body);

  async function loginForExpiryTest() {
    const response = await login({ username, password }).expect(200);
    const accessCookie = response
      .get('Set-Cookie')!
      .find((cookie) => cookie.startsWith('staff_access='))!
      .split(';')[0];
    const { sid } = app
      .get(JwtService)
      .verify<{ sid: string }>(accessCookie.slice('staff_access='.length), {
        algorithms: ['HS256'],
      });
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', accessCookie)
      .expect(200);
    return { accessCookie, sessionId: sid };
  }

  it('validates request shape and rejects invalid credentials without a session', async () => {
    await login({ username, password: [] }).expect(400);
    const denied = async (body: object) => {
      const response = await login(body).expect(401, {
        code: 'INVALID_CREDENTIALS',
      });
      expect(response.get('Set-Cookie')).toBeUndefined();
    };
    await denied({ username, password: 'wrong' });
    await denied({ username: randomUUID(), password });
    await db.user.update({
      where: { id: userId },
      data: { accountStatus: 'DISABLED' },
    });
    try {
      await denied({ username, password });
    } finally {
      await db.user.update({
        where: { id: userId },
        data: { accountStatus: 'ACTIVE' },
      });
    }
    expect(await db.authSession.count({ where: { userId } })).toBe(0);
  });

  it('limits concurrent login attempts and allows login again after the window', async () => {
    const config = app.get(ConfigService);
    const limit = config.getOrThrow<number>('STAFF_LOGIN_MAX_ATTEMPTS');
    const window = config.getOrThrow<number>('STAFF_LOGIN_WINDOW_SECONDS');
    const ip = `${clientIp}:1`;
    const sessionsBefore = await db.authSession.count({ where: { userId } });
    try {
      config.set('STAFF_LOGIN_MAX_ATTEMPTS', 1);
      config.set('STAFF_LOGIN_WINDOW_SECONDS', 2);
      const responses = await Promise.all([
        login({ username, password: 'wrong' }, ip),
        login({ username: randomUUID(), password }, ip),
      ]);
      expect(responses.map(({ status }) => status).sort()).toEqual([401, 429]);
      const blocked = await login({ username, password }, ip).expect(429, {
        code: 'RATE_LIMITED',
      });
      const retryAfter = Number(blocked.get('Retry-After'));
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(2);
      expect(blocked.get('Set-Cookie')).toBeUndefined();
      expect(await db.authSession.count({ where: { userId } })).toBe(
        sessionsBefore,
      );
      await login({ username, password }, `${clientIp}:2`).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 2100));
      await login({ username, password }, ip).expect(200);
    } finally {
      config.set('STAFF_LOGIN_MAX_ATTEMPTS', limit);
      config.set('STAFF_LOGIN_WINDOW_SECONDS', window);
    }
  });

  it('rejects login from an untrusted origin without creating a session', async () => {
    const sessionsBefore = await db.authSession.count({ where: { userId } });
    const response = await login({ username, password })
      .set('Origin', 'https://other.invalid')
      .expect(403, { code: 'ACCESS_DENIED' });

    expect(response.get('Set-Cookie')).toBeUndefined();
    expect(await db.authSession.count({ where: { userId } })).toBe(
      sessionsBefore,
    );
  });

  it('issues protected cookies and revokes only the presenting device', async () => {
    async function signIn() {
      const start = Date.now();
      const res = await login({ username, password }).expect(200);
      const end = Date.now();
      expect(res.body).toEqual({
        id: userId,
        username,
        fullName: 'Test Teacher',
        roles: [],
        expiresAt: expect.any(String) as unknown,
      });
      const cookies = res.get('Set-Cookie')!;
      expect(cookies).toHaveLength(2);
      for (const cookie of cookies) {
        expect(cookie).toMatch(/; Secure/);
        expect(cookie).toMatch(/; HttpOnly/);
        expect(cookie).toMatch(/; SameSite=Strict/);
        expect(cookie).not.toMatch(/;\s*Domain=/i);
      }
      const accessHeader = cookies.find((c) => c.startsWith('staff_access='))!;
      expect(accessHeader.split('; ')).toEqual(
        expect.arrayContaining(['Path=/api', 'Max-Age=900']),
      );
      const access = accessHeader.split(';')[0].slice('staff_access='.length);
      const claims = app
        .get(JwtService)
        .verify<{ sub: string; sid: string; iat: number; exp: number }>(
          access,
          { algorithms: ['HS256'] },
        );
      expect(claims.sub).toBe(userId);
      expect(claims.exp - claims.iat).toBe(900);
      const refreshHeader = cookies.find((c) =>
        c.startsWith('staff_refresh='),
      )!;
      const expiresAt = new Date((res.body as { expiresAt: string }).expiresAt);
      const eightHours = 8 * 60 * 60 * 1000;
      expect(expiresAt.getTime()).toBeGreaterThanOrEqual(start + eightHours);
      expect(expiresAt.getTime()).toBeLessThanOrEqual(end + eightHours);
      expect(refreshHeader.split('; ')).toEqual(
        expect.arrayContaining([
          'Path=/api/auth',
          `Expires=${expiresAt.toUTCString()}`,
        ]),
      );
      expect(refreshHeader).not.toMatch(/;\s*Max-Age=/i);
      const cookie = refreshHeader.split(';')[0];
      const digest = createHash('sha256')
        .update(cookie.slice('staff_refresh='.length))
        .digest('hex');
      const token = await db.authSessionToken.findUniqueOrThrow({
        where: { tokenHash: digest },
      });
      expect(token.authSessionId).toBe(claims.sid);
      return { cookie, sessionId: claims.sid };
    }
    const a = await signIn();
    const b = await signIn();
    const logout = (cookie: string) =>
      request(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Cookie', cookie);
    await logout(a.cookie).set('Origin', 'https://other.invalid').expect(403);
    const res = await logout(a.cookie)
      .send({ sessionId: b.sessionId })
      .expect(204);
    const cleared = res.get('Set-Cookie')!;
    expect(cleared).toHaveLength(2);
    for (const [name, path] of [
      ['staff_access', '/api'],
      ['staff_refresh', '/api/auth'],
    ]) {
      const header = cleared.find((value) => value.startsWith(`${name}=`))!;
      const parts = header.split('; ');
      expect(parts[0]).toBe(`${name}=`);
      expect(parts).toContain(`Path=${path}`);
      expect(header).not.toMatch(/;\s*Domain=/i);
      const expiry = parts.find((part) => part.startsWith('Expires='))!;
      expect(Date.parse(expiry.slice('Expires='.length))).toBeLessThan(
        Date.now(),
      );
      expect(header).not.toMatch(/;\s*Max-Age=[1-9]/i);
    }
    await logout(a.cookie).expect(401);
    for (const [device, revoked] of [
      [a, true],
      [b, false],
    ] as const) {
      const session = await db.authSession.findUniqueOrThrow({
        where: { id: device.sessionId },
        include: { tokens: true },
      });
      expect(Boolean(session.revokedAt)).toBe(revoked);
      expect(
        session.tokens.every((t) => Boolean(t.revokedAt) === revoked),
      ).toBe(true);
    }
    await logout(b.cookie).expect(204);
  });

  it('requires a staff session to read the current user', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });

  it('returns the current staff profile and rejects the same access cookie after logout', async () => {
    const server = app.getHttpServer();
    const res = await login({ username, password }).expect(200);
    const cookies = res.get('Set-Cookie')!;
    const access = cookies
      .find((c) => c.startsWith('staff_access='))!
      .split(';')[0];
    const refresh = cookies
      .find((c) => c.startsWith('staff_refresh='))!
      .split(';')[0];

    const getMe = () =>
      request(server).get('/api/auth/me').set('Cookie', access);

    await getMe().expect(200, {
      id: userId,
      username,
      fullName: 'Test Teacher',
      roles: [],
    });

    await request(server)
      .post('/api/auth/logout')
      .set('Cookie', refresh)
      .expect(204);
    await getMe().expect(401);
  });

  it('rejects an expired access JWT while its staff session is active', async () => {
    const { sessionId } = await loginForExpiryTest();
    const expiredToken = app
      .get(JwtService)
      .sign(
        { sub: userId, sid: sessionId },
        { algorithm: 'HS256', expiresIn: -1 },
      );
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', `staff_access=${expiredToken}`)
      .expect(401, { code: 'SESSION_EXPIRED' });
  });

  it('rejects a fresh access JWT after its database session expires', async () => {
    const { accessCookie, sessionId } = await loginForExpiryTest();
    await db.authSession.update({
      where: { id: sessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', accessCookie)
      .expect(401, { code: 'SESSION_EXPIRED' });
  });
});
