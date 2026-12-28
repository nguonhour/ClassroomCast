import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type { Express } from 'express';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';

type Staff = { id: string; cookie: string };

describe('privilege escalation is refused (T16.114, T17.09)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let webOrigin: string;
  const staffIds: string[] = [];
  const attemptedUsername = `e2e-escalation-new-${randomUUID()}`;
  let sys: Staff;
  let formerSys: Staff;
  let teacher: Staff;
  let network: Staff;
  let nobody: Staff;
  let target: Staff;

  async function signIn(codes: string[]): Promise<Staff> {
    const username = `e2e-escalation-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Escalation test staff',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
    for (const code of codes) {
      const role = await db.role.upsert({
        where: { code },
        update: {},
        create: { code, name: code, status: 'ACTIVE' },
      });
      await db.userRole.create({
        data: { userId: user.id, roleId: role.id, assignedBy: user.id },
      });
    }
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      // Its own client address, so other tests do not use up the login limit.
      .set('X-Forwarded-For', `fd00::${randomUUID().slice(0, 4)}`)
      .send({ username, password })
      .expect(200);
    const cookie = response
      .get('Set-Cookie')!
      .find((value) => value.startsWith('staff_access='))!
      .split(';')[0];
    return { id: user.id, cookie };
  }

  const send = (
    staff: Staff,
    method: 'post' | 'put' | 'patch',
    path: string,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      [method](`/api/admin/staff${path}`)
      .set('Origin', webOrigin)
      .set('Cookie', staff.cookie)
      .send(body);
  const newStaff = (roles: string[]) => ({
    username: attemptedUsername,
    fullName: 'Should not exist',
    password: randomUUID(),
    roles,
  });
  const rolesOf = async (staff: Staff) =>
    (
      await db.userRole.findMany({
        where: { userId: staff.id, revokedAt: null },
        select: { role: { select: { code: true } } },
      })
    )
      .map(({ role }) => role.code)
      .sort();

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    (app.getHttpAdapter().getInstance() as Express).set(
      'trust proxy',
      'loopback',
    );
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    sys = await signIn(['SYS']);
    teacher = await signIn(['TCH']);
    network = await signIn(['NET']);
    nobody = await signIn([]);
    target = await signIn(['TCH']);
    // Signed in while SYS, then the role was taken away: the old cookie
    // must not keep the old authority.
    formerSys = await signIn(['SYS']);
    await db.userRole.updateMany({
      where: { userId: formerSys.id },
      data: { revokedAt: new Date(), revokedBy: sys.id },
    });
  });

  afterAll(async () => {
    try {
      const staff = { in: staffIds };
      await db.auditEvent.deleteMany({ where: { actorUserId: staff } });
      await db.userRole.deleteMany({ where: { userId: staff } });
      await db.authSessionToken.deleteMany({
        where: { authSession: { userId: staff } },
      });
      await db.authSession.deleteMany({ where: { userId: staff } });
      await db.user.deleteMany({ where: { id: staff } });
    } finally {
      await app?.close();
    }
  });

  /** Nothing was granted, taken away, created or recorded as done. */
  async function expectNothingChanged() {
    expect(await rolesOf(target)).toEqual(['TCH']);
    expect(await rolesOf(teacher)).toEqual(['TCH']);
    expect(await rolesOf(network)).toEqual(['NET']);
    expect(await rolesOf(nobody)).toEqual([]);
    expect(await rolesOf(formerSys)).toEqual([]);
    expect(await rolesOf(sys)).toEqual(['SYS']);
    expect(
      await db.user.count({ where: { username: attemptedUsername } }),
    ).toBe(0);
    expect(
      await db.auditEvent.count({ where: { actorUserId: { in: staffIds } } }),
    ).toBe(0);
    // The target's permissions still are a teacher's.
    await request(app.getHttpServer())
      .get('/api/admin/staff')
      .set('Cookie', target.cookie)
      .expect(403);
  }

  it.each([
    ['a teacher', () => teacher],
    ['a network administrator', () => network],
    ['staff with no role', () => nobody],
    ['a former SYS with an old session', () => formerSys],
  ])('refuses %s who grants or removes any role', async (_who, caller) => {
    const staff = caller();
    for (const roles of [['TCH', 'NET'], ['NET'], []]) {
      await send(staff, 'put', `/${target.id}/roles`, { roles }).expect(403);
      await send(staff, 'put', `/${staff.id}/roles`, { roles }).expect(403);
    }
    await send(staff, 'put', `/${staff.id}/roles`, { roles: ['SYS'] }).expect(
      403,
    );
    await send(staff, 'post', '', newStaff(['TCH'])).expect(403);
    await expectNothingChanged();
  });

  it('refuses SYS itself when the role is outside what it may assign', async () => {
    for (const roles of [['SYS'], ['TCH', 'SYS'], ['ROOT']]) {
      await send(sys, 'put', `/${target.id}/roles`, { roles }).expect(400);
      await send(sys, 'post', '', newStaff(roles)).expect(400);
    }
    await expectNothingChanged();
  });

  it('refuses roles slipped into other requests', async () => {
    await send(sys, 'patch', `/${target.id}`, {
      fullName: 'Changed',
      roles: ['SYS'],
    }).expect(400);
    await send(sys, 'put', `/${target.id}/roles`, {
      roles: ['TCH'],
      userId: teacher.id,
    }).expect(400);
    await expectNothingChanged();
  });
});
