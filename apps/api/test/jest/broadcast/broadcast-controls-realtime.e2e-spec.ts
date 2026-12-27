import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  BroadcastActionResponse,
  BroadcastStateNotice,
  JoinResponse,
} from '@classroomcast/shared';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

describe('Broadcast controls and realtime state events (T16.39–T16.41, T16.52)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let livekitRooms: LiveKitRoomService;
  let url: string;
  let origin: string;
  let teacher: { id: string; cookie: string };
  const staffIds: string[] = [];
  const classroomIds: string[] = [];
  const clients: Socket[] = [];

  function cookieFrom(response: request.Response, name: string) {
    const cookie = response
      .get('Set-Cookie')
      ?.find((value) => value.startsWith(name + '='));
    if (!cookie) throw new Error('Missing cookie ' + name);
    return cookie.split(';')[0];
  }

  async function signInTeacher() {
    const username = `e2e-broadcast-ctrl-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Broadcast Controls Teacher',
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

    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ username, password })
      .expect(200);
    return { id: user.id, cookie: cookieFrom(response, 'staff_access') };
  }

  function connectSocket(auth: object, cookie: string): Promise<Socket> {
    const client = io(url, {
      path: '/api/sessions/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth,
      extraHeaders: { Origin: origin, Cookie: cookie },
    });
    clients.push(client);
    return new Promise((resolve, reject) => {
      client.once('session:ready', () => resolve(client));
      client.once('connect_error', reject);
    });
  }

  function nextBroadcastEvent(socket: Socket): Promise<BroadcastStateNotice> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for broadcast:state')),
        3000,
      );
      socket.once('broadcast:state', (notice: BroadcastStateNotice) => {
        clearTimeout(timer);
        resolve(notice);
      });
    });
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    origin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    db = app.get(PrismaService);
    livekitRooms = app.get(LiveKitRoomService);
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    teacher = await signInTeacher();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const client of clients.splice(0)) client.disconnect();
  });

  afterAll(async () => {
    try {
      if (db) {
        const whereClassroom = { classroomSessionId: { in: classroomIds } };
        await db.auditEvent.deleteMany({ where: whereClassroom });
        await db.mediaGrant.deleteMany({ where: whereClassroom });
        await db.classOperation.deleteMany({ where: whereClassroom });
        await db.broadcastSession.deleteMany({ where: whereClassroom });
        await db.participant.deleteMany({ where: whereClassroom });
        await db.classroomSession.deleteMany({
          where: { id: { in: classroomIds } },
        });
        await fixtures?.cleanup();
        await db.userRole.deleteMany({ where: { userId: { in: staffIds } } });
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: { in: staffIds } } },
        });
        await db.authSession.deleteMany({
          where: { userId: { in: staffIds } },
        });
        await db.user.deleteMany({ where: { id: { in: staffIds } } });
      }
    } finally {
      await app?.close();
    }
  });

  it.each([
    ['another teacher', 'OPEN', 403],
    ['revoked teacher role', 'OPEN', 403],
    ['ended class', 'ENDED', 409],
    ['class not yet open', 'CREATED', 409],
  ] as const)(
    'denies resume for %s (T16.53)',
    async (scenario, state, status) => {
      const owner = await signInTeacher();
      const classroom = await fixtures.createClassroom({
        teacherId: owner.id,
        issuedAt: new Date(),
        state,
      });
      classroomIds.push(classroom.id);
      const broadcast = await db.broadcastSession.create({
        data: {
          classroomSessionId: classroom.id,
          sfuRoomReference: `classroom-${classroom.id}`,
          broadcastState: 'PAUSED',
          publicationVersion: 2,
          startedAt: new Date(),
        },
      });
      if (scenario === 'revoked teacher role') {
        await db.userRole.updateMany({
          where: { userId: owner.id },
          data: { revokedAt: new Date(), revokedBy: owner.id },
        });
      }
      const operationId = randomUUID();
      await request(app.getHttpServer())
        .post(`/api/sessions/${classroom.id}/actions`)
        .set('Origin', origin)
        .set(
          'Cookie',
          scenario === 'another teacher' ? teacher.cookie : owner.cookie,
        )
        .send({ operationId, action: 'RESUME_BROADCAST', expectedVersion: 2 })
        .expect(status);
      expect(
        await db.broadcastSession.findUnique({ where: { id: broadcast.id } }),
      ).toMatchObject({ broadcastState: 'PAUSED', publicationVersion: 2 });
      expect(
        await db.classOperation.count({
          where: { classroomSessionId: classroom.id, operationId },
        }),
      ).toBe(0);
    },
  );

  it('emits STARTING, LIVE, PAUSED, LIVE, FAILED, and STOPPED to teacher and admitted guest only', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      state: 'OPEN',
      admissionMode: 'MANUAL',
    });
    classroomIds.push(classroom.id);

    // Join one admitted guest and one pending guest.
    const admittedJoin = await request(app.getHttpServer())
      .post('/api/sessions/join')
      .set('Origin', origin)
      .send({
        code: classroom.code,
        displayName: 'Admitted Viewer',
        requestKey: randomUUID(),
      })
      .expect(200);
    const admittedPendingCookie = cookieFrom(admittedJoin, 'student_pending');
    const admittedId = (admittedJoin.body as JoinResponse).participantId;

    await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/participants/${admittedId}/actions`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({ action: 'APPROVE' })
      .expect(200);

    const sessionRes = await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/participant-session`)
      .set('Origin', origin)
      .set('Cookie', admittedPendingCookie)
      .expect(200);
    const guestCookie = cookieFrom(sessionRes, 'student_session');

    const pendingJoin = await request(app.getHttpServer())
      .post('/api/sessions/join')
      .set('Origin', origin)
      .send({
        code: classroom.code,
        displayName: 'Pending Viewer',
        requestKey: randomUUID(),
      })
      .expect(200);
    const pendingCookie = cookieFrom(pendingJoin, 'student_pending');

    const teacherSocket = await connectSocket(
      { kind: 'staff' },
      teacher.cookie,
    );
    const guestSocket = await connectSocket(
      { kind: 'guest', classroomId: classroom.id },
      guestCookie,
    );
    const pendingSocket = await connectSocket(
      { kind: 'pending', classroomId: classroom.id },
      pendingCookie,
    );

    const pendingReceived: BroadcastStateNotice[] = [];
    pendingSocket.on('broadcast:state', (notice: BroadcastStateNotice) => {
      pendingReceived.push(notice);
    });

    // 1. Publish token before broadcast starts emits STARTING.
    const startingTeacher = nextBroadcastEvent(teacherSocket);
    const startingGuest = nextBroadcastEvent(guestSocket);
    await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/media-token`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .expect(200);

    await expect(startingTeacher).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      state: 'STARTING',
    });
    await expect(startingGuest).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      state: 'STARTING',
    });

    // 2. START_BROADCAST emits LIVE.
    const liveGuest = nextBroadcastEvent(guestSocket);
    const startRes = await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'START_BROADCAST',
        operationId: `op-start-${randomUUID()}`,
        publicationReference: 'TR_SCREEN_1',
      })
      .expect(200);
    const started = startRes.body as BroadcastActionResponse;
    await expect(liveGuest).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      broadcastId: started.broadcast.id,
      state: 'LIVE',
      publicationVersion: 1,
    });

    // 3. PAUSE_BROADCAST emits PAUSED without closing the class or dropping students.
    const pausedGuest = nextBroadcastEvent(guestSocket);
    const pauseRes = await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'PAUSE_BROADCAST',
        operationId: `op-pause-${randomUUID()}`,
        expectedVersion: 1,
      })
      .expect(200);
    expect((pauseRes.body as BroadcastActionResponse).broadcast).toMatchObject({
      broadcastState: 'PAUSED',
      publicationVersion: 2,
    });
    await expect(pausedGuest).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      broadcastId: started.broadcast.id,
      state: 'PAUSED',
      publicationVersion: 2,
    });

    // 4. RESUME_BROADCAST emits LIVE.
    const resumedGuest = nextBroadcastEvent(guestSocket);
    const resumeRes = await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'RESUME_BROADCAST',
        operationId: `op-resume-${randomUUID()}`,
        expectedVersion: 2,
      })
      .expect(200);
    expect((resumeRes.body as BroadcastActionResponse).broadcast).toMatchObject(
      {
        broadcastState: 'BROADCASTING',
        publicationVersion: 3,
      },
    );
    await expect(resumedGuest).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      broadcastId: started.broadcast.id,
      state: 'LIVE',
      publicationVersion: 3,
    });

    // 5. STOP_BROADCAST stays UNRESOLVED + emits FAILED when an active track remains.
    jest
      .spyOn(livekitRooms, 'revokeParticipant')
      .mockResolvedValueOnce({ status: 'revoked' });
    jest.spyOn(livekitRooms, 'verifyTeacherStopped').mockResolvedValueOnce({
      status: 'still_active',
      trackCount: 1,
      reason: 'Orphaned microphone track still active',
    });

    const failedGuest = nextBroadcastEvent(guestSocket);
    const failedStopRes = await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/broadcast/stop`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({
        operationId: `op-stop-fail-${randomUUID()}`,
        expectedVersion: 3,
      })
      .expect(200);
    expect(
      (failedStopRes.body as BroadcastActionResponse).broadcast.broadcastState,
    ).toBe('UNRESOLVED');
    await expect(failedGuest).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      broadcastId: started.broadcast.id,
      state: 'FAILED',
      publicationVersion: 4,
    });

    // 6. Retry STOP_BROADCAST succeeds once LiveKit confirms 0 tracks + emits STOPPED.
    jest
      .spyOn(livekitRooms, 'revokeParticipant')
      .mockResolvedValueOnce({ status: 'revoked' });
    jest
      .spyOn(livekitRooms, 'verifyTeacherStopped')
      .mockResolvedValueOnce({ status: 'stopped' });

    const stoppedGuest = nextBroadcastEvent(guestSocket);
    const stopRes = await request(app.getHttpServer())
      .post(`/api/sessions/${classroom.id}/broadcast/stop`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({
        operationId: `op-stop-ok-${randomUUID()}`,
        expectedVersion: 4,
      })
      .expect(200);
    expect(
      (stopRes.body as BroadcastActionResponse).broadcast.broadcastState,
    ).toBe('STOPPED');
    await expect(stoppedGuest).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      broadcastId: started.broadcast.id,
      state: 'STOPPED',
      publicationVersion: 5,
    });

    // Pending guest never receives classroom broadcast state updates.
    expect(pendingReceived).toEqual([]);

    // Classroom remains OPEN and admitted guest stays ADMITTED (BR05).
    const storedClass = await db.classroomSession.findUniqueOrThrow({
      where: { id: classroom.id },
      select: { classroomState: true },
    });
    expect(storedClass.classroomState).toBe('OPEN');
    const storedGuest = await db.participant.findUniqueOrThrow({
      where: { id: admittedId },
      select: { admissionState: true },
    });
    expect(storedGuest.admissionState).toBe('ADMITTED');
  });
});
