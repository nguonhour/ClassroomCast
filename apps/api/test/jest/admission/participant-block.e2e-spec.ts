import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type { JoinResponse } from '@classroomcast/shared';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { RedisService } from '../../../src/common/database/redis.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). LiveKit is replaced; rows are removed in afterAll.
// TODO(D03): a block reaches only the browser that kept its credential.
describe('Class-scoped block over HTTP and Socket.IO (T16.05)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let url: string;
  let teacher: { id: string; cookie: string };
  const staffIds: string[] = [];
  const clients: Socket[] = [];
  const livekit = {
    revokeParticipant: jest.fn().mockResolvedValue({ status: 'revoked' }),
    verifyParticipantAbsent: jest.fn().mockResolvedValue({ status: 'absent' }),
  };

  const server = () => app.getHttpServer();

  async function signInTeacher() {
    const username = `e2e-block-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Block test teacher',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
    const role = await db.role.upsert({
      where: { code: 'TCH' },
      update: {},
      create: { code: 'TCH', name: 'Teacher', status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: user.id, roleId: role.id, assignedBy: user.id },
    });
    const response = await request(server())
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username, password })
      .expect(200);
    const cookie = response
      .get('Set-Cookie')!
      .find((value) => value.startsWith('staff_access='))!
      .split(';')[0];
    return { id: user.id, cookie };
  }

  function cookieFrom(response: request.Response, name: string) {
    const line = (response.get('Set-Cookie') ?? []).find((value) =>
      value.startsWith(`${name}=`),
    );
    return line?.split(';')[0];
  }

  const createClassroom = () =>
    fixtures.createClassroom({ teacherId: teacher.id, issuedAt: new Date() });

  const join = (code: string, cookie?: string) => {
    const call = request(server())
      .post('/api/sessions/join')
      .set('Origin', webOrigin)
      .send({ code, displayName: 'Mony Roth' });
    return cookie ? call.set('Cookie', cookie) : call;
  };

  const act = (
    classroomSessionId: string,
    participantId: string,
    action: string,
  ) =>
    request(server())
      .post(
        `/api/sessions/${classroomSessionId}/participants/${participantId}/actions`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({ action });

  const exchange = (classroomSessionId: string, cookie: string) =>
    request(server())
      .post(`/api/sessions/${classroomSessionId}/participant-session`)
      .set('Origin', webOrigin)
      .set('Cookie', cookie);

  /** A student who joined from a browser, was let in and holds a session. */
  async function admittedStudent(classroom: { id: string; code: string }) {
    const joined = await join(classroom.code).expect(200);
    const pending = cookieFrom(joined, 'student_pending')!;
    const { participantId } = joined.body as JoinResponse;
    await act(classroom.id, participantId, 'APPROVE').expect(200);
    const session = cookieFrom(
      await exchange(classroom.id, pending).expect(200),
      'student_session',
    )!;
    return { pending, session, participantId };
  }

  function connectGuest(classroomId: string, cookie: string) {
    const client = io(url, {
      path: '/api/sessions/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { kind: 'guest', classroomId },
      extraHeaders: { Origin: webOrigin, Cookie: cookie },
    });
    clients.push(client);
    return new Promise<unknown>((resolve, reject) => {
      client.once('session:ready', resolve);
      client.once('connect_error', reject);
    });
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LiveKitRoomService)
      .useValue(livekit)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    teacher = await signInTeacher();
  });

  // Isolate the real Redis join counters from other runs on this machine.
  beforeEach(() => {
    const prefix = randomUUID();
    const redis = app.get(RedisService);
    const reserve = redis.admissionRetryAfter.bind(redis);
    jest
      .spyOn(redis, 'admissionRetryAfter')
      .mockImplementation((ip) => reserve(prefix + ':' + ip, 1000, 10));
  });

  afterEach(() => {
    for (const client of clients.splice(0)) client.disconnect();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    try {
      const teacherId = { in: staffIds };
      await db.auditEvent.deleteMany({
        where: { classroomSession: { teacherId } },
      });
      await db.classOperation.deleteMany({
        where: { classroomSession: { teacherId } },
      });
      await db.participant.deleteMany({
        where: { classroomSession: { teacherId } },
      });
      await db.classroomSession.deleteMany({ where: { teacherId } });
      await fixtures?.cleanup();
      await db.userRole.deleteMany({ where: { userId: { in: staffIds } } });
      await db.authSessionToken.deleteMany({
        where: { authSession: { userId: { in: staffIds } } },
      });
      await db.authSession.deleteMany({ where: { userId: { in: staffIds } } });
      await db.user.deleteMany({ where: { id: { in: staffIds } } });
    } finally {
      await app?.close();
    }
  });

  describe('after the teacher blocks an admitted student', () => {
    let classroom: { id: string; code: string };
    let student: Awaited<ReturnType<typeof admittedStudent>>;

    beforeEach(async () => {
      classroom = await createClassroom();
      student = await admittedStudent(classroom);
      await act(classroom.id, student.participantId, 'BLOCK').expect(200);
    });

    it('the blocked browser joining again gets 409 BLOCKED and no new participant row', async () => {
      await join(classroom.code, student.pending).expect(409, {
        code: 'BLOCKED',
      });
      expect(
        await db.participant.count({
          where: { classroomSessionId: classroom.id },
        }),
      ).toBe(1);
    });

    it('the blocked browser cannot exchange a participant session', async () => {
      await exchange(classroom.id, student.pending).expect(409, {
        code: 'NOT_ADMITTED',
      });
    });

    it('an old admitted session cookie no longer opens a guest socket', async () => {
      await expect(
        connectGuest(classroom.id, student.session),
      ).rejects.toThrow();
    });

    it('an old admitted session cookie cannot get a subscribe token', async () => {
      await request(server())
        .post(`/api/sessions/${classroom.id}/media-token/subscribe`)
        .set('Origin', webOrigin)
        .set('Cookie', student.session)
        .expect(403);
    });

    it('the same browser can still join a different class', async () => {
      const other = await createClassroom();

      const response = await join(other.code, student.pending).expect(200);

      expect(response.body).toMatchObject({
        classroomSessionId: other.id,
        admissionState: 'PENDING',
      });
    });
  });

  it('a removed (not blocked) browser can ask to join again and is PENDING', async () => {
    const classroom = await createClassroom();
    const student = await admittedStudent(classroom);
    await act(classroom.id, student.participantId, 'REMOVE').expect(200);

    const response = await join(classroom.code, student.pending).expect(200);

    expect(response.body).toMatchObject({
      participantId: student.participantId,
      admissionState: 'PENDING',
    });
  });

  it('a guest socket opened before the block is refused on reconnect', async () => {
    const classroom = await createClassroom();
    const student = await admittedStudent(classroom);
    await expect(
      connectGuest(classroom.id, student.session),
    ).resolves.toBeDefined();

    await act(classroom.id, student.participantId, 'BLOCK').expect(200);

    await expect(connectGuest(classroom.id, student.session)).rejects.toThrow();
  });
});
