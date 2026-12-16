import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ConfigService } from '@nestjs/config';

/**
 * T12.17: a staff session lives in PostgreSQL, not in the API process. It
 * survives an API restart, and each request reads the account and roles from
 * the database rather than trusting what was true at sign-in.
 */
describe('staff session persistence (HTTP and PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let webOrigin: string;
  const userIds: string[] = [];

  async function startApp() {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const next = mod.createNestApplication<INestApplication<App>>();
    next.setGlobalPrefix('api');
    await next.init();
    app = next;
    db = next.get(PrismaService);
    webOrigin = next.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
  }

  /** Stops the API and starts a fresh instance against the same database. */
  async function restartApp() {
    await app.close();
    await startApp();
  }

  async function createStaff(options: { teacher?: boolean } = {}) {
    const username = `e2e-persist-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Persistence test staff',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    userIds.push(user.id);
    if (options.teacher) {
      const role = await db.role.upsert({
        where: { code: 'TCH' },
        update: {},
        create: { code: 'TCH', name: 'Teacher', status: 'ACTIVE' },
      });
      await db.userRole.create({
        data: { userId: user.id, roleId: role.id, assignedBy: user.id },
      });
    }
    return { id: user.id, username, password };
  }

  async function signIn(staff: { username: string; password: string }) {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username: staff.username, password: staff.password })
      .expect(200);
    const cookies = response.get('Set-Cookie')!;
    const cookie = (name: string) =>
      cookies.find((value) => value.startsWith(`${name}=`))!.split(';')[0];
    const access = cookie('staff_access');
    const refresh = cookie('staff_refresh');
    const { sid } = app
      .get(JwtService)
      .verify<{ sid: string }>(access.slice('staff_access='.length), {
        algorithms: ['HS256'],
      });
    return {
      access,
      refresh,
      refreshToken: refresh.slice('staff_refresh='.length),
      sessionId: sid,
    };
  }

  const me = (access: string) =>
    request(app.getHttpServer()).get('/api/auth/me').set('Cookie', access);

  const logout = (refresh: string) =>
    request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Origin', webOrigin)
      .set('Cookie', refresh);

  const sessionRow = (id: string) =>
    db.authSession.findUniqueOrThrow({
      where: { id },
      include: { tokens: true },
    });

  beforeAll(startApp);

  afterAll(async () => {
    try {
      if (userIds.length) {
        const userId = { in: userIds };
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId } },
        });
        await db.authSession.deleteMany({ where: { userId } });
        await db.userRole.deleteMany({ where: { userId } });
        await db.user.deleteMany({ where: { id: userId } });
      }
    } finally {
      await app?.close();
    }
  });

  it('keeps a signed-in session across an API restart', async () => {
    const staff = await createStaff();
    const session = await signIn(staff);
    await me(session.access).expect(200);
    const before = await sessionRow(session.sessionId);

    await restartApp();

    const profile = await me(session.access).expect(200);
    expect(profile.body).toMatchObject({
      id: staff.id,
      username: staff.username,
      fullName: 'Persistence test staff',
      roles: [],
      accessExpiresAt: expect.any(String),
      sessionExpiresAt: expect.any(String),
      serverTime: expect.any(String),
    });
    const after = await sessionRow(session.sessionId);
    expect(after).toEqual(before);
    expect(after.revokedAt).toBeNull();

    // The refresh cookie issued before the restart still signs this device out.
    await logout(session.refresh).expect(204);
    await me(session.access).expect(401, { code: 'SESSION_EXPIRED' });
  });

  it('keeps a sign-out in force after an API restart', async () => {
    const staff = await createStaff();
    const session = await signIn(staff);
    await logout(session.refresh).expect(204);

    await restartApp();

    await me(session.access).expect(401, { code: 'SESSION_EXPIRED' });
    await logout(session.refresh).expect(204);
    const row = await sessionRow(session.sessionId);
    expect(row.revokedAt).not.toBeNull();
    expect(row.revocationReason).toBe('LOGOUT');
  });

  it('stores the session with its eight-hour expiry and only a hash of the refresh token', async () => {
    const staff = await createStaff();
    const start = Date.now();
    const session = await signIn(staff);
    const row = await sessionRow(session.sessionId);

    expect(row.userId).toBe(staff.id);
    const eightHours = 8 * 60 * 60 * 1000;
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(start + eightHours);
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + eightHours,
    );
    expect(row.tokens).toHaveLength(1);
    const [token] = row.tokens;
    expect(token.tokenHash).toBe(
      createHash('sha256').update(session.refreshToken).digest('hex'),
    );
    expect(token.expiresAt).toEqual(row.expiresAt);
    expect(JSON.stringify(row)).not.toContain(session.refreshToken);
  });

  it('ends an active session as soon as the account is disabled', async () => {
    const staff = await createStaff();
    const session = await signIn(staff);
    await me(session.access).expect(200);

    await db.user.update({
      where: { id: staff.id },
      data: { accountStatus: 'DISABLED' },
    });

    await me(session.access).expect(401, { code: 'SESSION_EXPIRED' });
  });

  it('reads roles from the database on every request, not from sign-in', async () => {
    const staff = await createStaff({ teacher: true });
    const session = await signIn(staff);
    await me(session.access)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ roles: ['TCH'] }));

    await db.userRole.updateMany({
      where: { userId: staff.id, revokedAt: null },
      data: { revokedAt: new Date(), revokedBy: staff.id },
    });

    await me(session.access)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ roles: [] }));
  });
});
