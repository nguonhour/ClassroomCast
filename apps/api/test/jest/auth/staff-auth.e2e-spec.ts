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
import { PrismaService } from '../../../src/common/database/prisma.service';
import {
  STAFF_ACCESS_TOKEN_PURPOSE,
  STAFF_JWT_AUDIENCE,
  STAFF_JWT_ISSUER,
} from '../../../src/common/security/jwt-security';
import { SecurityEventsService } from '../../../src/common/security/security-events.service';
import { StaffSessionCleanupService } from '../../../src/modules/auth/staff-session-cleanup.service';

describe('staff login and logout (HTTP and PostgreSQL)', () => {
  const username = `staff-auth-${randomUUID()}`;
  const password = randomUUID();
  let app: INestApplication<App>;
  let db: PrismaService;
  let userId: string;
  let webOrigin: string;
  let usernameAttemptLimit: number;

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
    const config = app.get(ConfigService);
    webOrigin = config.getOrThrow<string>('WEB_ORIGIN');
    usernameAttemptLimit = config.getOrThrow<number>(
      'STAFF_LOGIN_USERNAME_MAX_ATTEMPTS',
    );
    config.set('STAFF_LOGIN_USERNAME_MAX_ATTEMPTS', 200);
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
      app
        .get(ConfigService)
        .set('STAFF_LOGIN_USERNAME_MAX_ATTEMPTS', usernameAttemptLimit);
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
      .set('Origin', webOrigin)
      .set('X-Forwarded-For', ip)
      .send(body);
  const post = (path: string) =>
    request(app.getHttpServer()).post(path).set('Origin', webOrigin);
  const listSessions = (cookie: string) =>
    request(app.getHttpServer())
      .get('/api/auth/sessions')
      .set('Cookie', cookie);
  const deleteSession = (cookie: string, sessionId: string) =>
    request(app.getHttpServer())
      .delete(`/api/auth/sessions/${sessionId}`)
      .set('Origin', webOrigin)
      .set('Cookie', cookie);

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
        issuer: STAFF_JWT_ISSUER,
        audience: STAFF_JWT_AUDIENCE,
      });
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', accessCookie)
      .expect(200);
    const refreshCookie = response
      .get('Set-Cookie')!
      .find((c) => c.startsWith('staff_refresh='))!
      .split(';')[0];
    return { accessCookie, refreshCookie, sessionId: sid };
  }

  it('T16.99: provisions staff through SYS, records assignments and hides credentials', async () => {
    const input = {
      username: `provisioned-${randomUUID()}`,
      fullName: 'Provisioned Staff',
      password: randomUUID(),
      roles: ['TCH', 'NET'],
    };
    const cookie = (await loginForExpiryTest()).accessCookie;
    const createStaff = () => post('/api/admin/staff').set('Cookie', cookie);
    await createStaff().send(input).expect(403);
    await request(app.getHttpServer())
      .get('/api/admin/staff')
      .set('Cookie', cookie)
      .expect(403);

    for (const code of ['SYS', 'TCH', 'NET']) {
      await db.role.upsert({
        where: { code },
        update: {},
        create: { code, name: code, status: 'ACTIVE' },
      });
    }
    const sys = await db.role.findUniqueOrThrow({ where: { code: 'SYS' } });
    const assignment = await db.userRole.create({
      data: { userId, roleId: sys.id, assignedBy: userId },
    });
    try {
      await createStaff()
        .send({ ...input, roles: ['SYS'] })
        .expect(400);
      const created = await createStaff().send(input).expect(201);
      expect(created.body).toMatchObject({
        username: input.username,
        accountStatus: 'ACTIVE',
        roles: ['TCH', 'NET'],
      });
      expect(created.body).not.toHaveProperty('password');
      expect(created.body).not.toHaveProperty('passwordHash');

      const saved = await db.user.findUniqueOrThrow({
        where: { username: input.username },
        include: { roleAssignments: { include: { role: true } } },
      });
      expect(saved.roleAssignments).toHaveLength(2);
      expect(
        saved.roleAssignments.every((role) => role.assignedBy === userId),
      ).toBe(true);
      expect(
        await db.auditEvent.count({
          where: {
            actorUserId: userId,
            action: 'CREATE_STAFF',
            operationId: saved.id,
          },
        }),
      ).toBe(1);
      await createStaff().send(input).expect(409);

      // T16.100: SYS lists accounts with current status and roles only.
      const listStaff = () =>
        request(app.getHttpServer())
          .get('/api/admin/staff')
          .set('Cookie', cookie);
      const entry = async () =>
        ((await listStaff().expect(200)).body as { id: string }[]).find(
          (staff) => staff.id === saved.id,
        );
      expect(await entry()).toEqual({
        id: saved.id,
        username: input.username,
        fullName: input.fullName,
        email: null,
        accountStatus: 'ACTIVE',
        roles: ['NET', 'TCH'],
      });
      await db.userRole.updateMany({
        where: { userId: saved.id, role: { code: 'NET' } },
        data: { revokedAt: new Date(), revokedBy: userId },
      });
      await db.user.update({
        where: { id: saved.id },
        data: { accountStatus: 'DISABLED' },
      });
      expect(await entry()).toMatchObject({
        accountStatus: 'DISABLED',
        roles: ['TCH'],
      });
      await db.user.update({
        where: { id: saved.id },
        data: { accountStatus: 'ACTIVE' },
      });
      await request(app.getHttpServer()).get('/api/admin/staff').expect(401);

      // T16.101: only the name and email change, and each change is audited.
      const edit = (body: object, id = saved.id) =>
        request(app.getHttpServer())
          .patch(`/api/admin/staff/${id}`)
          .set('Origin', webOrigin)
          .set('Cookie', cookie)
          .send(body);
      const email = `${randomUUID()}@school.test`;
      const change = { fullName: 'Renamed Staff', email };
      expect((await edit(change).expect(200)).body).toMatchObject({
        ...change,
        username: input.username,
        roles: ['TCH'],
      });
      await edit(change).expect(200);
      expect(
        await db.auditEvent.count({
          where: { action: 'EDIT_STAFF', operationId: saved.id },
        }),
      ).toBe(1);
      expect((await edit({ email: null }).expect(200)).body).toMatchObject({
        fullName: 'Renamed Staff',
        email: null,
      });
      await db.user.update({ where: { id: userId }, data: { email } });
      await edit({ email }).expect(409);
      await db.user.update({ where: { id: userId }, data: { email: null } });
      for (const body of [
        {},
        { fullName: ' ' },
        { username: 'other' },
        { accountStatus: 'DISABLED' },
        { roles: ['SYS'] },
      ]) {
        await edit(body).expect(400);
      }
      await edit(change, randomUUID()).expect(404);
      await edit(change, 'not-a-uuid').expect(400);
      await request(app.getHttpServer())
        .patch(`/api/admin/staff/${saved.id}`)
        .set('Cookie', cookie)
        .send(change)
        .expect(403);
      // T16.103: SYS sets TCH and NET only, and SYS itself is never changed.
      const setRoles = (id: string, roles: string[], as = cookie) =>
        request(app.getHttpServer())
          .put(`/api/admin/staff/${id}/roles`)
          .set('Origin', webOrigin)
          .set('Cookie', as)
          .send({ roles });
      expect(
        (await setRoles(saved.id, ['TCH', 'NET']).expect(200)).body,
      ).toMatchObject({ roles: ['NET', 'TCH'] });
      await setRoles(saved.id, ['NET', 'TCH']).expect(200);
      await setRoles(saved.id, ['SYS']).expect(400);
      await setRoles(randomUUID(), ['TCH']).expect(404);
      const history = await db.userRole.findMany({
        where: { userId: saved.id },
      });
      expect(history).toHaveLength(3);
      expect(history.filter((role) => !role.revokedAt)).toHaveLength(2);
      expect(
        await db.auditEvent.count({
          where: { action: 'CHANGE_STAFF_ROLES', operationId: saved.id },
        }),
      ).toBe(1);

      expect((await setRoles(userId, ['TCH']).expect(200)).body).toMatchObject({
        roles: ['SYS', 'TCH'],
      });
      expect((await setRoles(userId, []).expect(200)).body).toMatchObject({
        roles: ['SYS'],
      });
      await db.auditEvent.deleteMany({
        where: { actorUserId: userId, operationId: userId },
      });
      await db.userRole.deleteMany({
        where: { userId, id: { not: assignment.id } },
      });

      const signedIn = await login({
        username: input.username,
        password: input.password,
      }).expect(200);

      // T16.102: disabling ends access at once and blocks new sign-ins.
      const cookieFor = (name: string) =>
        signedIn
          .get('Set-Cookie')!
          .find((value) => value.startsWith(`${name}=`))!
          .split(';')[0];
      const disable = (id: string) =>
        post(`/api/admin/staff/${id}/disable`).set('Cookie', cookie);
      const own = cookieFor('staff_access');
      await setRoles(saved.id, [], own).expect(403);
      await setRoles(userId, ['TCH'], own).expect(403);
      expect(
        await db.userRole.count({
          where: { userId: saved.id, revokedAt: null },
        }),
      ).toBe(2);
      await disable(userId).expect(409);
      await disable(randomUUID()).expect(404);
      expect((await disable(saved.id).expect(200)).body).toMatchObject({
        id: saved.id,
        accountStatus: 'DISABLED',
      });
      await disable(saved.id).expect(200);
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', cookieFor('staff_access'))
        .expect(401);
      await post('/api/auth/refresh')
        .set('Cookie', cookieFor('staff_refresh'))
        .expect(401);
      await login({
        username: input.username,
        password: input.password,
      }).expect(401);
      expect(
        await db.authSession.count({
          where: { userId: saved.id, revokedAt: null },
        }),
      ).toBe(0);
      expect(
        await db.auditEvent.count({
          where: { action: 'DISABLE_STAFF', operationId: saved.id },
        }),
      ).toBe(1);
    } finally {
      const saved = await db.user.findUnique({
        where: { username: input.username },
      });
      if (saved) {
        const createdUserId = saved.id;
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: createdUserId } },
        });
        await db.authSession.deleteMany({ where: { userId: createdUserId } });
        await db.auditEvent.deleteMany({
          where: { actorUserId: userId, operationId: createdUserId },
        });
        await db.userRole.deleteMany({ where: { userId: createdUserId } });
        await db.user.delete({ where: { id: createdUserId } });
      }
      await db.userRole.delete({ where: { id: assignment.id } });
      await db.authSessionToken.deleteMany({
        where: { authSession: { userId } },
      });
      await db.authSession.deleteMany({ where: { userId } });
    }
  });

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

  it('returns indistinguishable unknown-user failures and logs no credentials', async () => {
    const rawPassword = `must-not-appear-${randomUUID()}`;
    const events = app.get(SecurityEventsService);
    const record = jest
      .spyOn(events, 'record')
      .mockImplementation(() => undefined);
    try {
      const known = await login(
        { username, password: rawPassword },
        `${clientIp}:log-known`,
      ).expect(401);
      const unknown = await login(
        { username: `unknown-${randomUUID()}`, password: rawPassword },
        `${clientIp}:log-unknown`,
      ).expect(401);

      expect(known.body).toEqual(unknown.body);
      expect(known.body).toEqual({ code: 'INVALID_CREDENTIALS' });
      expect(record).toHaveBeenCalledWith({ event: 'auth.login.failed' });
      const serializedEvents = JSON.stringify(record.mock.calls);
      expect(serializedEvents).not.toContain(rawPassword);
      expect(serializedEvents).not.toContain(username);
    } finally {
      record.mockRestore();
    }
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

  it('limits distributed attempts for one normalized username, including unknown users', async () => {
    const config = app.get(ConfigService);
    const ipLimit = config.getOrThrow<number>('STAFF_LOGIN_MAX_ATTEMPTS');
    const ipWindow = config.getOrThrow<number>('STAFF_LOGIN_WINDOW_SECONDS');
    const usernameLimit = config.getOrThrow<number>(
      'STAFF_LOGIN_USERNAME_MAX_ATTEMPTS',
    );
    const usernameWindow = config.getOrThrow<number>(
      'STAFF_LOGIN_USERNAME_WINDOW_SECONDS',
    );
    const attemptedUsername = `unknown-${randomUUID()}`;
    try {
      config.set('STAFF_LOGIN_MAX_ATTEMPTS', 100);
      config.set('STAFF_LOGIN_USERNAME_MAX_ATTEMPTS', 2);
      config.set('STAFF_LOGIN_USERNAME_WINDOW_SECONDS', 2);

      const attempts = await Promise.all([
        login(
          { username: attemptedUsername, password: 'wrong' },
          `${clientIp}:u1`,
        ),
        login(
          { username: attemptedUsername.toUpperCase(), password: 'wrong' },
          `${clientIp}:u2`,
        ),
      ]);
      expect(attempts.map(({ status, body }) => [status, body])).toEqual([
        [401, { code: 'INVALID_CREDENTIALS' }],
        [401, { code: 'INVALID_CREDENTIALS' }],
      ]);

      const limited = await login(
        { username: attemptedUsername, password: 'wrong' },
        `${clientIp}:u3`,
      ).expect(429, { code: 'RATE_LIMITED' });
      expect(Number(limited.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    } finally {
      config.set('STAFF_LOGIN_MAX_ATTEMPTS', ipLimit);
      config.set('STAFF_LOGIN_WINDOW_SECONDS', ipWindow);
      config.set('STAFF_LOGIN_USERNAME_MAX_ATTEMPTS', usernameLimit);
      config.set('STAFF_LOGIN_USERNAME_WINDOW_SECONDS', usernameWindow);
    }
  });

  it('allows multiple legitimate staff users behind the same client IP', async () => {
    const config = app.get(ConfigService);
    const ipLimit = config.getOrThrow<number>('STAFF_LOGIN_MAX_ATTEMPTS');
    const ipWindow = config.getOrThrow<number>('STAFF_LOGIN_WINDOW_SECONDS');
    const usernameLimit = config.getOrThrow<number>(
      'STAFF_LOGIN_USERNAME_MAX_ATTEMPTS',
    );
    const userIp = `${clientIp}:shared`;
    const otherUsername = `staff-shared-${randomUUID()}`;
    const otherPassword = randomUUID();
    const otherUser = await db.user.create({
      data: {
        username: otherUsername,
        fullName: 'Second test staff',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(otherPassword),
      },
    });
    try {
      config.set('STAFF_LOGIN_MAX_ATTEMPTS', 2);
      config.set('STAFF_LOGIN_WINDOW_SECONDS', 30);
      config.set('STAFF_LOGIN_USERNAME_MAX_ATTEMPTS', 10);

      await login({ username, password }, userIp).expect(200);
      await login(
        { username: otherUsername, password: otherPassword },
        userIp,
      ).expect(200);
      await login({ username: randomUUID(), password }, userIp).expect(429);
    } finally {
      config.set('STAFF_LOGIN_MAX_ATTEMPTS', ipLimit);
      config.set('STAFF_LOGIN_WINDOW_SECONDS', ipWindow);
      config.set('STAFF_LOGIN_USERNAME_MAX_ATTEMPTS', usernameLimit);
      await db.authSessionToken.deleteMany({
        where: { authSession: { userId: otherUser.id } },
      });
      await db.authSession.deleteMany({ where: { userId: otherUser.id } });
      await db.user.delete({ where: { id: otherUser.id } });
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

  it('rejects login when browser origin metadata is missing', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ username, password })
      .expect(403, { code: 'ACCESS_DENIED' });
  });

  it('rejects missing Origin on refresh and logout without changing the session', async () => {
    const { refreshCookie } = await loginForExpiryTest();
    const server = app.getHttpServer();
    await request(server)
      .post('/api/auth/refresh')
      .set('Cookie', refreshCookie)
      .expect(403, { code: 'ACCESS_DENIED' });
    await request(server)
      .post('/api/auth/logout')
      .set('Cookie', refreshCookie)
      .expect(403, { code: 'ACCESS_DENIED' });
    await post('/api/auth/refresh').set('Cookie', refreshCookie).expect(200);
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
        accessExpiresAt: expect.any(String) as unknown,
        sessionExpiresAt: expect.any(String) as unknown,
        serverTime: expect.any(String) as unknown,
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
      const claims = app.get(JwtService).verify<{
        sub: string;
        sid: string;
        iat: number;
        exp: number;
        iss: string;
        aud: string;
        token_use: string;
      }>(access, {
        algorithms: ['HS256'],
        issuer: STAFF_JWT_ISSUER,
        audience: STAFF_JWT_AUDIENCE,
      });
      expect(claims.sub).toBe(userId);
      expect(claims.exp - claims.iat).toBe(900);
      expect(claims.iss).toBe(STAFF_JWT_ISSUER);
      expect(claims.aud).toBe(STAFF_JWT_AUDIENCE);
      expect(claims.token_use).toBe(STAFF_ACCESS_TOKEN_PURPOSE);
      const refreshHeader = cookies.find((c) =>
        c.startsWith('staff_refresh='),
      )!;
      const metadata = res.body as {
        accessExpiresAt: string;
        sessionExpiresAt: string;
        serverTime: string;
      };
      const sessionExpiresAt = new Date(metadata.sessionExpiresAt);
      const accessExpiresAt = new Date(metadata.accessExpiresAt);
      const serverTime = new Date(metadata.serverTime);
      const eightHours = 8 * 60 * 60 * 1000;
      expect(sessionExpiresAt.getTime()).toBeGreaterThanOrEqual(
        start + eightHours,
      );
      expect(sessionExpiresAt.getTime()).toBeLessThanOrEqual(end + eightHours);
      expect(serverTime.getTime()).toBeGreaterThanOrEqual(start);
      expect(serverTime.getTime()).toBeLessThanOrEqual(end);
      expect(accessExpiresAt.getTime()).toBe(claims.exp * 1000);
      expect(refreshHeader.split('; ')).toEqual(
        expect.arrayContaining([
          'Path=/api/auth',
          `Expires=${sessionExpiresAt.toUTCString()}`,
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
      post('/api/auth/logout').set('Cookie', cookie);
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
    await logout(a.cookie).expect(204);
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

    const profile = await getMe().expect(200);
    expect(profile.body).toMatchObject({
      id: userId,
      username,
      fullName: 'Test Teacher',
      roles: [],
      accessExpiresAt: expect.any(String),
      sessionExpiresAt: expect.any(String),
      serverTime: expect.any(String),
    });

    await post('/api/auth/logout').set('Cookie', refresh).expect(204);
    await getMe().expect(401);
  });

  it('rejects an expired access JWT while its staff session is active', async () => {
    const { sessionId } = await loginForExpiryTest();
    const expiredToken = app.get(JwtService).sign(
      {
        sub: userId,
        sid: sessionId,
        token_use: STAFF_ACCESS_TOKEN_PURPOSE,
      },
      { algorithm: 'HS256', expiresIn: -1 },
    );
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', `staff_access=${expiredToken}`)
      .expect(401, { code: 'SESSION_EXPIRED' });
  });

  it('rejects invalid JWT issuer, audience, algorithm, and token purpose', async () => {
    const { sessionId } = await loginForExpiryTest();
    const jwt = app.get(JwtService);
    const payload = {
      sub: userId,
      sid: sessionId,
      token_use: STAFF_ACCESS_TOKEN_PURPOSE,
    };
    const tokens = [
      jwt.sign(payload, {
        algorithm: 'HS256',
        issuer: 'untrusted-issuer',
        audience: STAFF_JWT_AUDIENCE,
        expiresIn: '5m',
      }),
      jwt.sign(payload, {
        algorithm: 'HS256',
        issuer: STAFF_JWT_ISSUER,
        audience: 'untrusted-audience',
        expiresIn: '5m',
      }),
      jwt.sign(payload, {
        algorithm: 'HS384',
        issuer: STAFF_JWT_ISSUER,
        audience: STAFF_JWT_AUDIENCE,
        expiresIn: '5m',
      }),
      jwt.sign(
        { ...payload, token_use: 'participant_session' },
        { algorithm: 'HS256', expiresIn: '5m' },
      ),
    ];
    const events = app.get(SecurityEventsService);
    const record = jest
      .spyOn(events, 'record')
      .mockImplementation(() => undefined);
    try {
      for (const token of tokens) {
        await request(app.getHttpServer())
          .get('/api/auth/me')
          .set('Cookie', `staff_access=${token}`)
          .expect(401, { code: 'SESSION_EXPIRED' });
      }
      const reasons = record.mock.calls.map(([event]) =>
        event.event === 'security.jwt.rejected' ? event.reason : undefined,
      );
      expect(reasons).toEqual([
        'invalid_issuer',
        'invalid_audience',
        'invalid_algorithm',
        'invalid_token_purpose',
      ]);
    } finally {
      record.mockRestore();
    }
  });

  it('renews expired access and rotates the cookie within the original session deadline', async () => {
    const { sessionId, refreshCookie } = await loginForExpiryTest();
    const expired = app.get(JwtService).sign(
      {
        sub: userId,
        sid: sessionId,
        token_use: STAFF_ACCESS_TOKEN_PURPOSE,
      },
      { expiresIn: -1 },
    );
    const server = app.getHttpServer();
    await request(server)
      .get('/api/auth/me')
      .set('Cookie', 'staff_access=' + expired)
      .expect(401);
    const renewed = await post('/api/auth/refresh')
      .set('Cookie', refreshCookie)
      .expect(200);
    expect(renewed.body).toMatchObject({
      accessExpiresAt: expect.any(String),
      sessionExpiresAt: expect.any(String),
      serverTime: expect.any(String),
    });
    const cookies = renewed.get('Set-Cookie')!;
    const access = cookies
      .find((c) => c.startsWith('staff_access='))!
      .split(';')[0];
    const profile = await request(server)
      .get('/api/auth/me')
      .set('Cookie', access)
      .expect(200);
    expect(profile.body).toMatchObject({
      accessExpiresAt: renewed.body.accessExpiresAt,
      sessionExpiresAt: renewed.body.sessionExpiresAt,
      serverTime: expect.any(String),
    });
    const renewedAccess = app
      .get(JwtService)
      .verify<{ exp: number }>(access.slice('staff_access='.length), {
        algorithms: ['HS256'],
        issuer: STAFF_JWT_ISSUER,
        audience: STAFF_JWT_AUDIENCE,
      });
    expect(renewed.body.accessExpiresAt).toBe(
      new Date(renewedAccess.exp * 1000).toISOString(),
    );
    const session = await db.authSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: { tokens: true },
    });
    expect(session.tokens).toHaveLength(2);
    expect(session.tokens.filter((t) => t.usedAt === null)).toHaveLength(1);
    expect(
      session.tokens.every(
        (t) => t.expiresAt.getTime() === session.expiresAt.getTime(),
      ),
    ).toBe(true);
    const successor = cookies
      .find((c) => c.startsWith('staff_refresh='))!
      .split(';')[0];
    expect(successor).not.toBe(refreshCookie);
    const events = app.get(SecurityEventsService);
    const record = jest
      .spyOn(events, 'record')
      .mockImplementation(() => undefined);
    try {
      await post('/api/auth/refresh').set('Cookie', refreshCookie).expect(401);
      expect(record).toHaveBeenCalledWith({
        event: 'auth.refresh.reuse_detected',
      });
    } finally {
      record.mockRestore();
    }
    await post('/api/auth/refresh').set('Cookie', successor).expect(401);
    await request(server).get('/api/auth/me').set('Cookie', access).expect(401);
  });

  it('rejects refresh after logout or session expiry, and requires a trusted origin', async () => {
    const { refreshCookie } = await loginForExpiryTest();
    const renew = (cookie: string) =>
      post('/api/auth/refresh').set('Cookie', cookie);
    await renew(refreshCookie)
      .set('Origin', 'https://other.invalid')
      .expect(403);
    await post('/api/auth/logout').set('Cookie', refreshCookie).expect(204);
    await renew(refreshCookie).expect(401, { code: 'SESSION_EXPIRED' });
    const second = await loginForExpiryTest();
    await db.authSession.update({
      where: { id: second.sessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await renew(second.refreshCookie).expect(401, { code: 'SESSION_EXPIRED' });
    expect(
      await db.authSessionToken.count({
        where: { authSessionId: second.sessionId },
      }),
    ).toBe(1);
  });

  it('serializes simultaneous use of the same refresh token', async () => {
    const { refreshCookie, sessionId } = await loginForExpiryTest();
    const renew = () => post('/api/auth/refresh').set('Cookie', refreshCookie);
    const responses = await Promise.all([renew(), renew()]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
    const tokens = await db.authSessionToken.findMany({
      where: { authSessionId: sessionId },
    });
    expect(tokens).toHaveLength(2);
    expect(tokens.every((t) => t.revokedAt !== null)).toBe(true);
  });

  it('revokes the session when logout races a completed refresh', async () => {
    const { refreshCookie, sessionId } = await loginForExpiryTest();
    const server = app.getHttpServer();
    const [renewed, loggedOut] = await Promise.all([
      post('/api/auth/refresh').set('Cookie', refreshCookie),
      post('/api/auth/logout').set('Cookie', refreshCookie),
    ]);

    expect(loggedOut.status).toBe(204);
    expect([200, 401]).toContain(renewed.status);
    const session = await db.authSession.findUniqueOrThrow({
      where: { id: sessionId },
    });
    expect(session.revokedAt).not.toBeNull();
    if (renewed.status === 200) {
      const access = renewed
        .get('Set-Cookie')!
        .find((cookie) => cookie.startsWith('staff_access='))!
        .split(';')[0];
      await request(server)
        .get('/api/auth/me')
        .set('Cookie', access)
        .expect(401);
    }
  });

  it('confirms logout using the access cookie when the refresh cookie is missing', async () => {
    const { accessCookie, sessionId } = await loginForExpiryTest();
    await post('/api/auth/logout').set('Cookie', accessCookie).expect(204);
    const session = await db.authSession.findUniqueOrThrow({
      where: { id: sessionId },
    });
    expect(session.revokedAt).not.toBeNull();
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

  it('lists only the account’s sessions with non-sensitive current-session metadata', async () => {
    const current = await loginForExpiryTest();
    const other = await loginForExpiryTest();
    await db.authSession.update({
      where: { id: other.sessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const response = await listSessions(current.accessCookie).expect(200);
    const currentRecord = response.body.find(
      (session: { id: string }) => session.id === current.sessionId,
    );
    const otherRecord = response.body.find(
      (session: { id: string }) => session.id === other.sessionId,
    );

    expect(currentRecord).toMatchObject({
      id: current.sessionId,
      status: 'active',
      isCurrent: true,
      createdAt: expect.any(String),
      lastUsedAt: expect.any(String),
      expiresAt: expect.any(String),
      revokedAt: null,
    });
    expect(otherRecord).toMatchObject({
      id: other.sessionId,
      status: 'expired',
      isCurrent: false,
    });
    expect(Object.keys(currentRecord).sort()).toEqual(
      [
        'createdAt',
        'expiresAt',
        'id',
        'isCurrent',
        'lastUsedAt',
        'revokedAt',
        'status',
      ].sort(),
    );
    expect(JSON.stringify(response.body)).not.toMatch(
      /refreshToken|tokenHash|staff_access|staff_refresh/i,
    );
  });

  it('revokes an owned other session and rejects its access and refresh credentials', async () => {
    const current = await loginForExpiryTest();
    const other = await loginForExpiryTest();

    await deleteSession(current.accessCookie, other.sessionId).expect(204);

    const revoked = await db.authSession.findUniqueOrThrow({
      where: { id: other.sessionId },
      include: { tokens: true },
    });
    expect(revoked.revocationReason).toBe('SELF_SERVICE');
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.tokens.length).toBeGreaterThan(0);
    expect(revoked.tokens.every((token) => token.revokedAt !== null)).toBe(
      true,
    );
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', other.accessCookie)
      .expect(401, { code: 'SESSION_EXPIRED' });
    await post('/api/auth/refresh')
      .set('Cookie', other.refreshCookie)
      .expect(401, { code: 'SESSION_EXPIRED' });
    const listed = await listSessions(current.accessCookie).expect(200);
    expect(listed.body).toContainEqual(
      expect.objectContaining({
        id: other.sessionId,
        status: 'revoked',
        isCurrent: false,
      }),
    );
  });

  it('prevents current-session and cross-account revocation and rejects missing Origin', async () => {
    const current = await loginForExpiryTest();
    const other = await loginForExpiryTest();
    const usernameOther = `staff-session-owner-${randomUUID()}`;
    const passwordOther = randomUUID();
    const userOther = await db.user.create({
      data: {
        username: usernameOther,
        fullName: 'Other session owner',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(passwordOther),
      },
    });
    try {
      await deleteSession(current.accessCookie, current.sessionId).expect(409, {
        code: 'CURRENT_SESSION',
      });
      await request(app.getHttpServer())
        .delete(`/api/auth/sessions/${other.sessionId}`)
        .set('Cookie', current.accessCookie)
        .expect(403, { code: 'ACCESS_DENIED' });

      const ownerLogin = await login({
        username: usernameOther,
        password: passwordOther,
      }).expect(200);
      const ownerCookie = ownerLogin
        .get('Set-Cookie')!
        .find((cookie) => cookie.startsWith('staff_access='))!
        .split(';')[0];
      await deleteSession(ownerCookie, current.sessionId).expect(404, {
        code: 'SESSION_NOT_FOUND',
      });
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', current.accessCookie)
        .expect(200);
    } finally {
      await db.authSessionToken.deleteMany({
        where: { authSession: { userId: userOther.id } },
      });
      await db.authSession.deleteMany({ where: { userId: userOther.id } });
      await db.user.delete({ where: { id: userOther.id } });
    }
  });

  it('updates lastUsedAt no more than once per five minutes', async () => {
    const session = await loginForExpiryTest();
    const oldActivity = new Date(Date.now() - 5 * 60 * 1000 - 1000);
    await db.authSession.update({
      where: { id: session.sessionId },
      data: { lastUsedAt: oldActivity },
    });

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', session.accessCookie)
      .expect(200);
    const updatedAt = (
      await db.authSession.findUniqueOrThrow({
        where: { id: session.sessionId },
      })
    ).lastUsedAt!;
    expect(updatedAt.getTime()).toBeGreaterThan(oldActivity.getTime());

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', session.accessCookie)
      .expect(200);
    const throttledAt = (
      await db.authSession.findUniqueOrThrow({
        where: { id: session.sessionId },
      })
    ).lastUsedAt!;
    expect(throttledAt.getTime()).toBe(updatedAt.getTime());
  });

  it('retains terminal sessions and token hashes for 90 days, then removes them in batches', async () => {
    const active = await loginForExpiryTest();
    const now = new Date();
    const expiredAt = new Date(now.getTime() - 91 * 24 * 60 * 60 * 1000);
    const recentRevocation = new Date(now.getTime() - 89 * 24 * 60 * 60 * 1000);
    const expired = await db.authSession.create({
      data: {
        userId,
        expiresAt: expiredAt,
        tokens: {
          create: {
            tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
            issuedAt: new Date(expiredAt.getTime() - 60_000),
            expiresAt: expiredAt,
          },
        },
      },
      include: { tokens: true },
    });
    const retained = await db.authSession.create({
      data: {
        userId,
        expiresAt: expiredAt,
        revokedAt: recentRevocation,
        revocationReason: 'SELF_SERVICE',
        tokens: {
          create: {
            tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
            issuedAt: new Date(expiredAt.getTime() - 60_000),
            expiresAt: expiredAt,
            revokedAt: recentRevocation,
          },
        },
      },
    });

    const recentExpiry = await db.authSession.create({
      data: { userId, expiresAt: recentRevocation },
    });
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM auth_sessions WHERE id = ${expired.id}::uuid FOR UPDATE`;
      await Promise.all([
        app.get(StaffSessionCleanupService).cleanupExpiredSessions(now),
        request(app.getHttpServer())
          .get('/api/auth/me')
          .set('Cookie', active.accessCookie)
          .expect(200),
      ]);
      expect(
        await tx.authSession.findUnique({ where: { id: expired.id } }),
      ).not.toBeNull();
    });
    expect(
      await db.authSession.findUnique({ where: { id: recentExpiry.id } }),
    ).not.toBeNull();
    const deleted = await app
      .get(StaffSessionCleanupService)
      .cleanupExpiredSessions(now);

    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(
      await db.authSession.findUnique({ where: { id: expired.id } }),
    ).toBeNull();
    expect(
      await db.authSessionToken.findUnique({
        where: { tokenHash: expired.tokens[0].tokenHash },
      }),
    ).toBeNull();
    expect(
      await db.authSession.findUnique({ where: { id: retained.id } }),
    ).not.toBeNull();
    expect(
      await db.authSession.findUnique({
        where: { id: active.sessionId },
      }),
    ).not.toBeNull();
  });
});
