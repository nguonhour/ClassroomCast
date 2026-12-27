import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type { AuditLogResponse } from '@classroomcast/shared';
import type { Express } from 'express';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { recordAudit } from '../../../src/modules/audit/audit.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

describe('GET /api/audit-logs (HTTP and PostgreSQL, T16.106)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  const staffIds: string[] = [];
  type Staff = { id: string; cookie: string };
  let sys: Staff;
  let teacher: Staff;
  let network: Staff;
  let nobody: Staff;
  let ownClass: string;
  let otherClass: string;
  let grantedScope: string;
  let otherScope: string;

  async function signIn(code?: string): Promise<Staff> {
    const username = `e2e-audit-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: `Audit ${code ?? 'nobody'}`,
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
    if (code) {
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

  const get = (staff: Staff, query: object = {}) =>
    request(app.getHttpServer())
      .get('/api/audit-logs')
      .set('Cookie', staff.cookie)
      .query(query);
  const page = async (staff: Staff, query: object = {}) =>
    (await get(staff, query).expect(200)).body as AuditLogResponse;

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
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    sys = await signIn('SYS');
    teacher = await signIn('TCH');
    network = await signIn('NET');
    nobody = await signIn();
    const otherTeacher = await signIn('TCH');

    grantedScope = await fixtures.createScope();
    otherScope = await fixtures.createScope();
    await db.userScopeGrant.create({
      data: { userId: network.id, scopeId: grantedScope, grantedBy: sys.id },
    });
    const create = (teacherId: string) =>
      fixtures.createClassroom({ teacherId, issuedAt: new Date() });
    ownClass = (await create(teacher.id)).id;
    otherClass = (await create(otherTeacher.id)).id;

    // Far in the future, so these are the newest rows in a shared database.
    const at = (second: number) => new Date(Date.UTC(2999, 0, 1, 0, 0, second));
    await recordAudit(db, {
      actorUserId: teacher.id,
      action: 'CORRECT_ATTENDANCE',
      classroomSessionId: ownClass,
      occurredAt: at(4),
      correctionDetails: {
        rosterEntryId: randomUUID(),
        oldStatus: 'ABSENT',
        newStatus: 'PRESENT',
        reason: 'Arrived with a note',
      },
    });
    await recordAudit(db, {
      actorUserId: otherTeacher.id,
      action: 'START_CLASSROOM',
      classroomSessionId: otherClass,
      occurredAt: at(3),
    });
    await recordAudit(db, {
      actorKind: 'SERVICE',
      actorReference: 'policy-enforcement-service',
      action: 'RESTORE_POLICY',
      scopeId: grantedScope,
      occurredAt: at(2),
    });
    await recordAudit(db, {
      actorUserId: sys.id,
      action: 'APPLY_POLICY',
      scopeId: otherScope,
      occurredAt: at(1),
    });
  });

  afterAll(async () => {
    try {
      const staff = { in: staffIds };
      await db.auditEvent.deleteMany({
        where: {
          OR: [
            { actorUserId: staff },
            { scopeId: { in: [grantedScope, otherScope].filter(Boolean) } },
          ],
        },
      });
      await db.userScopeGrant.deleteMany({ where: { userId: staff } });
      await db.classroomSession.deleteMany({ where: { teacherId: staff } });
      await fixtures?.cleanup();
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

  const actions = (response: AuditLogResponse) =>
    response.entries.map(({ action }) => action);

  it('shows SYS every record, newest first, without attendance details', async () => {
    const { entries } = await page(sys, { limit: 4 });
    expect(entries.map(({ action }) => action)).toEqual([
      'CORRECT_ATTENDANCE',
      'START_CLASSROOM',
      'RESTORE_POLICY',
      'APPLY_POLICY',
    ]);
    expect(entries[0].correctionDetails).toBeNull();
    expect(entries[2].actor).toEqual({
      kind: 'SERVICE',
      userId: null,
      name: 'policy-enforcement-service',
    });
  });

  it('shows a teacher only their own classes, with correction details', async () => {
    const response = await page(teacher);
    expect(actions(response)).toEqual(['CORRECT_ATTENDANCE']);
    expect(response.entries[0]).toMatchObject({
      classroom: { id: ownClass, title: 'Test class' },
      actor: { userId: teacher.id, name: 'Audit TCH' },
      correctionDetails: { reason: 'Arrived with a note' },
    });
    expect(response.nextCursor).toBeNull();
  });

  it('shows NET only granted scopes, and nothing once the grant is revoked', async () => {
    expect(actions(await page(network))).toEqual(['RESTORE_POLICY']);
    await db.userScopeGrant.updateMany({
      where: { userId: network.id },
      data: { revokedAt: new Date(), revokedBy: sys.id },
    });
    expect(await page(network)).toEqual({ entries: [], nextCursor: null });
  });

  it('pages through records without repeating any', async () => {
    const first = await page(sys, { limit: 2 });
    const second = await page(sys, { limit: 2, cursor: first.nextCursor });
    expect([...actions(first), ...actions(second)]).toEqual([
      'CORRECT_ATTENDANCE',
      'START_CLASSROOM',
      'RESTORE_POLICY',
      'APPLY_POLICY',
    ]);
  });

  it('refuses signed-out callers, staff without a role and bad queries', async () => {
    await request(app.getHttpServer()).get('/api/audit-logs').expect(401);
    await get(nobody).expect(403);
    await get(sys, { limit: 0 }).expect(400);
    await get(sys, { limit: 101 }).expect(400);
    await get(sys, { cursor: 'no' }).expect(400);
    await get(sys, { everything: true }).expect(400);
  });
});
