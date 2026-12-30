import { JoinEligibilityService } from '../../../src/modules/admission/join-eligibility.service';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ConfigService } from '@nestjs/config';
import type {
  ClassroomListResponse,
  ClassroomRecord,
  ClassroomSummaryResponse,
} from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

describe('Teacher classroom management (T13.04–T13.19)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let owner: string, other: string, admin: string;
  let ownerCredentials: { username: string; password: string } | undefined;
  const ids: string[] = [];
  const http = () => request(app.getHttpServer());

  async function login(code: 'TCH' | 'NET') {
    const id = await fixtures.createTeacher();
    ids.push(id);
    const password = randomUUID();
    const user = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    if (!user.username) throw new Error('Teacher fixture requires a username');
    const role = await db.role.upsert({
      where: { code },
      update: {},
      create: { code, name: code, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const res = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username: user.username, password })
      .expect(200);
    if (ids.length === 1) {
      ownerCredentials = { username: user.username, password };
    }
    return res
      .get('Set-Cookie')!
      .find((c) => c.startsWith('staff_access='))!
      .split(';')[0];
  }
  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    owner = await login('TCH');
    other = await login('TCH');
    admin = await login('NET');
  });
  afterAll(async () => {
    try {
      if (db) {
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: { in: ids } } },
        });
        await db.authSession.deleteMany({ where: { userId: { in: ids } } });
        await db.userRole.deleteMany({ where: { userId: { in: ids } } });
        await db.userScopeGrant.deleteMany({ where: { userId: { in: ids } } });
        const where = { classroomSession: { teacherId: { in: ids } } };
        await db.classOperation.deleteMany({ where });
        await fixtures.cleanup();
      }
    } finally {
      await app?.close();
    }
  });
  const input = async () => {
    const scopeId = await fixtures.createScope();
    await db.userScopeGrant.create({
      data: { scopeId, userId: ids[0], grantedBy: ids[2] },
    });
    return {
      title: 'Physics',
      description: 'Room 2',
      capacity: 20,
      admissionMode: 'MANUAL',
      scopeId,
      policyProfileId: null,
    };
  };
  const postPath = (path: string) => http().post(path).set('Origin', webOrigin);
  const patchPath = (path: string) =>
    http().patch(path).set('Origin', webOrigin);
  const deletePath = (path: string) =>
    http().delete(path).set('Origin', webOrigin);
  const post = (body: object) =>
    postPath('/api/sessions').set('Cookie', owner).send(body);
  it('opens once without broadcasting, preserves ownership and retries unverified closure', async () => {
    const data = await input();
    const created = (await post(data).expect(201)).body as ClassroomRecord;
    const path = '/api/sessions/' + created.id;
    const start = () => postPath(path + '/start').set('Cookie', owner);
    const end = () => postPath(path + '/end').set('Cookie', owner);
    for (const action of ['/start', '/end']) {
      await postPath(path + action).expect(401);
      await postPath(path + action)
        .set('Cookie', other)
        .expect(404);
      await postPath(path + action)
        .set('Cookie', admin)
        .expect(403);
      await http()
        .post(path + action)
        .set('Cookie', owner)
        .expect(403);
    }
    await end().expect(409);
    const results = await Promise.all([start(), start()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const opened = (await http().get(path).set('Cookie', owner).expect(200))
      .body as ClassroomRecord;
    expect(opened).toMatchObject({
      classroomState: 'OPEN',
      openedAt: expect.any(String),
      sharingState: 'NOT_SHARING',
      joinCode: '',
    });
    await deletePath(path).set('Cookie', owner).expect(409);
    const eligibility = app.get(JoinEligibilityService);
    const beforeClosure = await eligibility.check({ code: created.joinCode });
    expect(beforeClosure.status).toBe('eligible');
    await postPath(path + '/end')
      .set('Cookie', other)
      .expect(404);
    const rooms = jest
      .spyOn(app.get(LiveKitRoomService), 'terminateRoom')
      .mockResolvedValueOnce({ status: 'unresolved', reason: 'timeout' })
      .mockResolvedValueOnce({ status: 'terminated' });
    try {
      expect((await end().expect(200)).body).toMatchObject({
        classroomState: 'ENDING',
        endedAt: null,
        mediaClosureUnresolved: true,
      });
      await start().expect(409);
      await postPath(path + '/end')
        .set('Cookie', other)
        .expect(404);
      await postPath(path + '/join-code/rotate')
        .set('Cookie', owner)
        .expect(409);
      const join = () =>
        postPath('/api/sessions/join').send({
          code: created.joinCode,
          displayName: 'Guest',
        });
      // Replay an eligibility result obtained while OPEN to force the race
      // between the initial code lookup and the participant write.
      const stale = jest
        .spyOn(eligibility, 'check')
        .mockResolvedValueOnce(beforeClosure);
      try {
        await join().expect(409, { code: 'CLASS_ENDED' });
        expect(stale).toHaveBeenCalledTimes(1);
      } finally {
        stale.mockRestore();
      }
      await join().expect(409, { code: 'CLASS_ENDED' });
      for (const action of ['START_BROADCAST', 'RESUME_BROADCAST']) {
        await postPath(path + '/actions')
          .set('Cookie', owner)
          .send({ operationId: randomUUID(), action })
          .expect(409);
      }
      const where = { classroomSessionId: created.id };
      expect(await db.participant.count({ where })).toBe(0);
      expect(await db.broadcastSession.count({ where })).toBe(0);
      expect(await db.classOperation.count({ where })).toBe(1);
      expect(
        await db.auditEvent.count({
          where: { ...where, action: 'END_CLASSROOM' },
        }),
      ).toBe(0);
      await post(data).expect(409);
      expect(
        await app.get(ClassroomCodeService).findByCode(created.joinCode),
      ).toEqual({ status: 'closed' });
      expect((await end().expect(200)).body).toMatchObject({
        classroomState: 'ENDED',
        openedAt: opened.openedAt,
        endedAt: expect.any(String),
        mediaClosureUnresolved: false,
      });
      expect(rooms).toHaveBeenCalledTimes(2);
      await start().expect(409);
      await end().expect(409);
      await join().expect(409, { code: 'CLASS_ENDED' });
      const events = await db.auditEvent.findMany({ where });
      expect(events).toHaveLength(6);
      for (const event of events) {
        expect(event).toMatchObject({
          actorKind: 'USER',
          actorUserId: ids[0],
          occurredAt: expect.any(Date),
          actorReference: null,
        });
      }
      expect(events.map((e) => e.action + ':' + e.outcome).sort()).toEqual([
        'BEGIN_CLASSROOM_CLOSURE:CONFIRMED',
        'CLOSE_CLASSROOM_MEDIA:CONFIRMED',
        'CLOSE_CLASSROOM_MEDIA:UNRESOLVED',
        'CREATE_CLASSROOM:CONFIRMED',
        'END_CLASSROOM:CONFIRMED',
        'START_CLASSROOM:CONFIRMED',
      ]);
      const completed = events.find((e) => e.action === 'END_CLASSROOM')!;
      expect(completed.operationId).toEqual(expect.any(String));
      expect(events).toContainEqual(
        expect.objectContaining({
          action: 'CLOSE_CLASSROOM_MEDIA',
          outcome: 'CONFIRMED',
          operationId: completed.operationId,
        }),
      );
      await post(data).expect(201);
    } finally {
      rooms.mockRestore();
    }
  });

  it('rechecks scope access and join code expiry before opening', async () => {
    const data = await input();
    const { id } = (await post(data).expect(201)).body as ClassroomRecord;
    const start = () =>
      postPath('/api/sessions/' + id + '/start').set('Cookie', owner);
    await db.classroomSession.update({
      where: { id },
      data: { joinCodeExpiresAt: new Date(Date.now() - 1000) },
    });
    await start().expect(409);
    await postPath('/api/sessions/' + id + '/join-code/rotate')
      .set('Cookie', owner)
      .expect(200);
    await db.userScopeGrant.deleteMany({ where: { scopeId: data.scopeId } });
    await start().expect(409);
    expect(
      await db.classroomSession.findUnique({ where: { id } }),
    ).toMatchObject({ classroomState: 'CREATED', openedAt: null });
  });

  it('creates, lists, reads, edits and cancels an owned class, and releases its scope', async () => {
    const data = await input();
    const options = await http()
      .get('/api/scopes')
      .set('Cookie', owner)
      .expect(200);
    expect(options.body).toContainEqual(
      expect.objectContaining({ id: data.scopeId }),
    );
    await http().get('/api/policy-profiles').set('Cookie', owner).expect(200);
    const res = await post(data).expect(201);
    const created = res.body as ClassroomRecord & { joinUrl: string };
    expect(created).toMatchObject({
      ...data,
      classroomState: 'CREATED',
      participants: [],
    });
    expect(new URL(created.joinUrl).searchParams.get('code')).toBe(
      created.joinCode,
    );
    const codes = app.get(ClassroomCodeService);
    expect(await codes.findByCode(created.joinCode)).toMatchObject({
      status: 'found',
      classroomSessionId: created.id,
    });
    const path = '/api/sessions/' + created.id;
    const occupied = await http()
      .get('/api/scopes')
      .set('Cookie', owner)
      .expect(200);
    expect(occupied.body).not.toContainEqual(
      expect.objectContaining({ id: data.scopeId }),
    );
    await post(data).expect(409);
    const list = await http()
      .get('/api/sessions')
      .set('Cookie', owner)
      .expect(200);
    expect((list.body as ClassroomListResponse).sessions).toContainEqual(
      expect.objectContaining({ id: created.id, joinCode: '' }),
    );
    const detail = await http().get(path).set('Cookie', owner).expect(200);
    expect(detail.body).not.toHaveProperty('joinCodeHash');
    const changed = await patchPath(path)
      .set('Cookie', owner)
      .send({ title: 'Physics lab', capacity: 12 })
      .expect(200);
    expect(changed.body).toMatchObject({ title: 'Physics lab', capacity: 12 });
    await postPath(path + '/join-code/rotate')
      .set('Cookie', other)
      .expect(404);
    const rotated = await postPath(path + '/join-code/rotate')
      .set('Cookie', owner)
      .expect(200);
    expect(await codes.findByCode(created.joinCode)).toEqual({
      status: 'invalid',
    });
    await deletePath(path).set('Cookie', owner).expect(204);
    await deletePath(path).set('Cookie', owner).expect(409);
    const events = await db.auditEvent.findMany({
      where: { classroomSessionId: created.id },
    });
    expect(events.map((e) => e.action).sort()).toEqual([
      'CANCEL_CLASSROOM',
      'CREATE_CLASSROOM',
      'EDIT_CLASSROOM',
      'ROTATE_JOIN_CODE',
    ]);
    expect(
      events.every(
        (e) => e.actorUserId === ids[0] && e.outcome === 'CONFIRMED',
      ),
    ).toBe(true);
    expect(
      await codes.findByCode((rotated.body as { code: string }).code),
    ).toEqual({
      status: 'closed',
    });
    await patchPath(path)
      .set('Cookie', owner)
      .send({ capacity: 5 })
      .expect(409);
    await post(data).expect(201);
  });

  it('renews during a broadcast and reauthenticates into the same owned classroom without creating another', async () => {
    const data = await input();
    const created = (await post(data).expect(201)).body as ClassroomRecord;
    if (!ownerCredentials)
      throw new Error('Expected the owner login fixture to be initialized.');
    const startedAt = new Date();
    await db.classroomSession.update({
      where: { id: created.id },
      data: { classroomState: 'OPEN', openedAt: startedAt },
    });
    const broadcast = await db.broadcastSession.create({
      data: {
        classroomSessionId: created.id,
        sfuRoomReference: `classroom-${created.id}`,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt,
      },
    });
    const freshLogin = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send(ownerCredentials)
      .expect(200);
    const refreshCookie = freshLogin
      .get('Set-Cookie')!
      .find((cookie) => cookie.startsWith('staff_refresh='))!
      .split(';')[0];
    const session = await db.authSession.findFirstOrThrow({
      where: { userId: ids[0] },
      orderBy: { createdAt: 'desc' },
    });

    const renewed = await postPath('/api/auth/refresh')
      .set('Cookie', refreshCookie)
      .expect(200);
    const renewedAccess = renewed
      .get('Set-Cookie')!
      .find((cookie) => cookie.startsWith('staff_access='))!
      .split(';')[0];
    await postPath(`/api/sessions/${created.id}/media-token`)
      .set('Cookie', renewedAccess)
      .expect(200);
    expect(
      await db.broadcastSession.findUniqueOrThrow({
        where: { id: broadcast.id },
      }),
    ).toMatchObject({ broadcastState: 'BROADCASTING', endedAt: null });

    await db.authSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await http()
      .get(`/api/sessions/${created.id}`)
      .set('Cookie', renewedAccess)
      .expect(401, { code: 'SESSION_EXPIRED' });

    const classesBeforeReauthentication = await db.classroomSession.count({
      where: { teacherId: ids[0] },
    });
    const teacherRole = await db.role.findUniqueOrThrow({
      where: { code: 'TCH' },
    });
    const assignment = await db.userRole.findFirstOrThrow({
      where: { userId: ids[0], roleId: teacherRole.id, revokedAt: null },
    });
    await db.userRole.update({
      where: { id: assignment.id },
      data: { revokedAt: new Date(), revokedBy: ids[2] },
    });
    const withoutRole = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send(ownerCredentials)
      .expect(200);
    expect(withoutRole.body.roles).toEqual([]);
    const withoutRoleAccess = withoutRole
      .get('Set-Cookie')!
      .find((cookie) => cookie.startsWith('staff_access='))!
      .split(';')[0];
    await http()
      .get(`/api/sessions/${created.id}`)
      .set('Cookie', withoutRoleAccess)
      .expect(403, { code: 'ACCESS_DENIED' });

    await db.user.update({
      where: { id: ids[0] },
      data: { accountStatus: 'DISABLED' },
    });
    await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send(ownerCredentials)
      .expect(401, { code: 'INVALID_CREDENTIALS' });
    await db.user.update({
      where: { id: ids[0] },
      data: { accountStatus: 'ACTIVE' },
    });
    await db.userRole.update({
      where: { id: assignment.id },
      data: { revokedAt: null, revokedBy: null },
    });

    const signedIn = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send(ownerCredentials)
      .expect(200);
    const newAccess = signedIn
      .get('Set-Cookie')!
      .find((cookie) => cookie.startsWith('staff_access='))!
      .split(';')[0];
    const recovered = await http()
      .get(`/api/sessions/${created.id}`)
      .set('Cookie', newAccess)
      .expect(200);

    expect(recovered.body).toMatchObject({ id: created.id, title: 'Physics' });
    expect(
      await db.classroomSession.count({ where: { teacherId: ids[0] } }),
    ).toBe(classesBeforeReauthentication);
    expect(
      await db.broadcastSession.findUniqueOrThrow({
        where: { id: broadcast.id },
      }),
    ).toMatchObject({ broadcastState: 'BROADCASTING', endedAt: null });
  });
  it('requires an active scope and a current grant for listing and creation', async () => {
    const data = await input();
    const unavailable = async (cookie: string) => {
      const result = await http()
        .get('/api/scopes')
        .set('Cookie', cookie)
        .expect(200);
      expect(result.body).not.toContainEqual(
        expect.objectContaining({ id: data.scopeId }),
      );
      await postPath('/api/sessions')
        .set('Cookie', cookie)
        .send(data)
        .expect(400);
    };
    await unavailable(other);
    await db.enforcementScope.update({
      where: { id: data.scopeId },
      data: { status: 'INACTIVE' },
    });
    await unavailable(owner);
    await db.enforcementScope.update({
      where: { id: data.scopeId },
      data: { status: 'ACTIVE' },
    });
    await db.userScopeGrant.updateMany({
      where: { scopeId: data.scopeId, userId: ids[0] },
      data: { revokedAt: new Date(), revokedBy: ids[2] },
    });
    await unavailable(owner);
  });
  it('protects ownership, rejects forged fields and invalid input, and enforces role and origin', async () => {
    const data = await input();
    await postPath('/api/sessions').send(data).expect(401);
    await postPath('/api/sessions').set('Cookie', admin).send(data).expect(403);
    await postPath('/api/sessions')
      .set('Cookie', owner)
      .set('Origin', 'https://other.invalid')
      .send(data)
      .expect(403);
    await http()
      .post('/api/sessions')
      .set('Cookie', owner)
      .send(data)
      .expect(403);
    await post({ ...data, teacherId: ids[1] }).expect(400);
    await post({ ...data, capacity: 151 }).expect(400);
    await post({ ...data, title: ' ' }).expect(400);
    await post({ ...data, scopeId: randomUUID() }).expect(400);
    const res = await post(data).expect(201);
    const { id } = res.body as ClassroomRecord;
    const path = '/api/sessions/' + id;
    await http()
      .get('/api/sessions')
      .set('Cookie', other)
      .expect(200, { sessions: [], total: 0, nextCursor: null });
    await http().get(path).set('Cookie', other).expect(404);
    await patchPath(path)
      .set('Cookie', other)
      .send({ capacity: 2 })
      .expect(404);
    await deletePath(path).set('Cookie', other).expect(404);
    await patchPath(path)
      .set('Cookie', owner)
      .send({ classroomState: 'OPEN' })
      .expect(400);
    await patchPath(path).set('Cookie', owner).send({}).expect(400);
  });
  it('keeps admitted seats and prevents profile changes and cancellation after start', async () => {
    const res = await post(await input()).expect(201);
    const { id } = res.body as ClassroomRecord;
    await db.classroomSession.update({
      where: { id },
      data: { classroomState: 'OPEN', openedAt: new Date() },
    });
    for (let i = 0; i < 2; i++)
      await fixtures.createParticipant({
        classroomSessionId: id,
        identityReference: randomUUID(),
        admissionState: 'ADMITTED',
        requestedAt: new Date(),
      });
    const path = '/api/sessions/' + id;
    await patchPath(path)
      .set('Cookie', owner)
      .send({ capacity: 1 })
      .expect(409);
    await patchPath(path)
      .set('Cookie', owner)
      .send({ capacity: 2, policyProfileId: null })
      .expect(200);
    await patchPath(path)
      .set('Cookie', owner)
      .send({ policyProfileId: randomUUID() })
      .expect(409);
    await deletePath(path).set('Cookie', owner).expect(409);
  });
  it('summarises the details and outcomes of an owned class (T21.06)', async () => {
    const created = (await post(await input()).expect(201))
      .body as ClassroomRecord;
    const { id: classroomSessionId, scopeId } = created;
    const path = `/api/sessions/${classroomSessionId}/summary`;
    const read = async () =>
      (await http().get(path).set('Cookie', owner).expect(200))
        .body as ClassroomSummaryResponse;

    await http().get(path).expect(401);
    await http().get(path).set('Cookie', other).expect(404);
    await http().get(path).set('Cookie', admin).expect(403);
    await http()
      .get(`/api/sessions/${randomUUID()}/summary`)
      .set('Cookie', owner)
      .expect(404);

    const before = await read();
    expect(before).toMatchObject({
      classroomState: 'CREATED',
      networkState: 'NO_RESTRICTIONS',
      policyVersionNumber: null,
      participantCounts: {
        PENDING: 0,
        ADMITTED: 0,
        REJECTED: 0,
        REMOVED: 0,
        BLOCKED: 0,
      },
      attendance: { classState: 'NOT_STARTED', expected: 0 },
    });
    expect(before).not.toHaveProperty('participants');

    const profile = await db.policyProfile.create({
      data: {
        name: `e2e-summary-${randomUUID()}`,
        status: 'ACTIVE',
        versions: {
          create: {
            versionNumber: 3,
            content: {
              defaultMode: 'ALLOW_ALL',
              blockedDomains: ['blocked.test'],
              allowedDomains: [],
            },
          },
        },
      },
      include: { versions: true },
    });
    try {
      await db.classroomSession.update({
        where: { id: classroomSessionId },
        data: {
          classroomState: 'ENDED',
          openedAt: new Date(Date.now() - 60_000),
          endedAt: new Date(),
          policyProfileId: profile.id,
        },
      });
      // Class closed, network not put back: two separate results.
      await db.policyLease.create({
        data: {
          classroomSessionId,
          scopeId,
          policyVersionId: profile.versions[0].id,
          leaseState: 'UNRESOLVED',
          expiresAt: new Date(),
        },
      });
      for (const admissionState of ['ADMITTED', 'ADMITTED', 'REMOVED'])
        await fixtures.createParticipant({
          classroomSessionId,
          identityReference: randomUUID(),
          admissionState,
          requestedAt: new Date(),
        });
      await db.expectedRosterEntry.create({
        data: {
          classroomSessionId,
          name: 'Bopha Heng',
          source: 'MANUAL',
          createdBy: ids[0],
        },
      });

      expect(await read()).toMatchObject({
        title: 'Physics',
        capacity: 20,
        teacherName: 'Classroom test teacher',
        classroomState: 'ENDED',
        networkState: 'RESTORE_FAILED',
        policyProfileName: profile.name,
        policyVersionNumber: 3,
        participantCounts: {
          PENDING: 0,
          ADMITTED: 2,
          REJECTED: 0,
          REMOVED: 1,
          BLOCKED: 0,
        },
        attendance: {
          classState: 'ENDED',
          finalisedAt: null,
          expected: 1,
          pending: 1,
          absent: 0,
        },
      });
    } finally {
      await db.expectedRosterEntry.deleteMany({
        where: { classroomSessionId },
      });
      await db.policyLease.deleteMany({ where: { classroomSessionId } });
      await db.classroomSession.update({
        where: { id: classroomSessionId },
        data: { policyProfileId: null },
      });
      await db.policyVersion.deleteMany({ where: { profileId: profile.id } });
      await db.policyProfile.delete({ where: { id: profile.id } });
    }
  });
  it('searches and pages through the classes of one teacher (T21.01, T21.03)', async () => {
    const cookie = await login('TCH');
    const teacherId = ids[ids.length - 1];
    const read = async (query: Record<string, string | number> = {}) =>
      (
        await http()
          .get('/api/sessions')
          .query(query)
          .set('Cookie', cookie)
          .expect(200)
      ).body as ClassroomListResponse;
    const titles = async (query: Record<string, string | number>) =>
      (await read(query)).sessions.map((c) => c.title);

    // Newest first. The three middle ones share one creation time.
    const room: Record<string, { id: string; scopeId: string }> = {};
    const names = ['Physics A', 'physics B', 'គណិតវិទ្យា', '100% Lab', 'Lab_1'];
    for (const [i, title] of names.entries()) {
      const { id } = await fixtures.createClassroom({
        teacherId,
        issuedAt: new Date(),
        state: i === 0 ? 'OPEN' : 'ENDED',
      });
      const minute = i === 0 ? 5 : i === 4 ? 1 : 3;
      room[title] = await db.classroomSession.update({
        where: { id },
        data: {
          title,
          createdAt: new Date(Date.UTC(2026, 11, 1, 8, minute)),
        },
        select: { id: true, scopeId: true },
      });
    }
    // Another teacher's class with a matching title.
    await fixtures.createClassroom({
      teacherId: await fixtures.createTeacher(),
      issuedAt: new Date(),
    });

    const all = await read();
    expect(all).toMatchObject({ total: 5, nextCursor: null });
    expect(all.sessions.map((c) => c.title).sort()).toEqual([...names].sort());
    expect(all.sessions[0].title).toBe('Physics A');
    expect(all.sessions[4].title).toBe('Lab_1');

    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: ClassroomListResponse = await read({
        limit: 2,
        ...(cursor && { cursor }),
      });
      expect(page.sessions.length).toBeLessThanOrEqual(2);
      expect(page.total).toBe(5);
      paged.push(...page.sessions.map((c) => c.id));
      cursor = page.nextCursor;
    } while (cursor && paged.length < 10);
    expect(paged).toEqual(all.sessions.map((c) => c.id));

    expect(await titles({ q: ' PHYSICS ' })).toEqual([
      'Physics A',
      'physics B',
    ]);
    expect(await titles({ q: 'គណិត' })).toEqual(['គណិតវិទ្យា']);
    // Wildcards are ordinary characters.
    expect(await titles({ q: '%' })).toEqual(['100% Lab']);
    expect(await titles({ q: '_' })).toEqual(['Lab_1']);
    expect(await titles({ q: 'Test class' })).toEqual([]);
    expect(await titles({ q: 'physics', state: 'ENDED' })).toEqual([
      'physics B',
    ]);
    expect(await titles({ scopeId: room['Lab_1'].scopeId })).toEqual(['Lab_1']);

    for (const query of ['limit=0', 'limit=101', 'state=NOPE', 'cursor=x'])
      await http()
        .get(`/api/sessions?${query}`)
        .set('Cookie', cookie)
        .expect(400);
  });
  it('requires an active broadcast to stop before cancelling a created class', async () => {
    const res = await post(await input()).expect(201);
    const { id } = res.body as ClassroomRecord;
    const media = await db.broadcastSession.create({
      data: {
        classroomSessionId: id,
        sfuRoomReference: id,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
      },
    });
    try {
      await deletePath('/api/sessions/' + id)
        .set('Cookie', owner)
        .expect(409);
    } finally {
      await db.broadcastSession.delete({ where: { id: media.id } });
    }
  });
});
