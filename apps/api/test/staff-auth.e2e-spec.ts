import { randomUUID, createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma.service';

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

  const login = (body: object) =>
    request(app.getHttpServer()).post('/api/auth/login').send(body);

  it('validates request shape and rejects invalid credentials without a session', async () => {
    await login({ username, password: [] }).expect(400);
    await login({ username, password: 'wrong' }).expect(401, {
      code: 'INVALID_CREDENTIALS',
    });
    await login({ username: randomUUID(), password }).expect(401, {
      code: 'INVALID_CREDENTIALS',
    });
    await db.user.update({
      where: { id: userId },
      data: { accountStatus: 'DISABLED' },
    });
    try {
      await login({ username, password }).expect(401, {
        code: 'INVALID_CREDENTIALS',
      });
    } finally {
      await db.user.update({
        where: { id: userId },
        data: { accountStatus: 'ACTIVE' },
      });
    }
    expect(await db.authSession.count({ where: { userId } })).toBe(0);
  });

  it('issues protected cookies and revokes only the presenting device', async () => {
    async function signIn() {
      const res = await login({ username, password }).expect(200);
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
      }
      const access = cookies
        .find((c) => c.startsWith('staff_access='))!
        .split(';')[0]
        .slice('staff_access='.length);
      const claims = app
        .get(JwtService)
        .verify<{ sub: string; sid: string; iat: number; exp: number }>(
          access,
          { algorithms: ['HS256'] },
        );
      expect(claims.sub).toBe(userId);
      expect(claims.exp - claims.iat).toBe(900);
      const cookie = cookies
        .find((c) => c.startsWith('staff_refresh='))!
        .split(';')[0];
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
    expect(res.get('Set-Cookie')).toHaveLength(2);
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
});
