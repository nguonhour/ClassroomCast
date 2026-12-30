import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  BroadcastActionResponse,
  BroadcastStateNotice,
  BroadcastStatusResponse,
  JoinResponse,
  StudentStreamConnectResponse,
  StudentStreamStatusResponse,
} from '@classroomcast/shared';
import { RoomServiceClient } from 'livekit-server-sdk';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { RedisService } from '../../../src/common/database/redis.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

function toHttpLiveKitUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  if (url.protocol === 'wss:') {
    url.protocol = 'https:';
  } else if (url.protocol === 'ws:') {
    url.protocol = 'http:';
  }
  return url.toString().replace(/\/+$/, '');
}

/**
 * T17.04 — Test pause, resume, and confirmed stop integration
 * (HTTP + Socket.IO + PostgreSQL + live LiveKit).
 *
 * Verifies that START -> PAUSE -> RESUME -> CONFIRMED STOP transitions keep
 * classroom state, broadcast status, student stream status, and realtime
 * notices aligned across teacher controls and admitted guests.
 */
describe('T17.04: Pause, resume, and confirmed stop integration (HTTP + Socket.IO + LiveKit)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let livekitRooms: LiveKitRoomService;
  let roomClient: RoomServiceClient;
  let url: string;
  let webOrigin: string;
  let teacher: { id: string; cookie: string };
  const staffIds: string[] = [];
  const classroomIds: string[] = [];
  const createdRooms: string[] = [];
  const sockets: Socket[] = [];

  const http = () => request(app.getHttpServer());

  function cookieFrom(response: request.Response, name: string): string {
    const cookie = response
      .get('Set-Cookie')
      ?.find((entry) => entry.startsWith(`${name}=`));
    if (!cookie) {
      throw new Error(`Missing cookie ${name}`);
    }
    return cookie.split(';')[0];
  }

  async function signInTeacher() {
    const username = `e2e-t17-04-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'T17.04 Broadcast Teacher',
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

    const loginRes = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username, password })
      .expect(200);

    return {
      id: user.id,
      cookie: cookieFrom(loginRes, 'staff_access'),
    };
  }

  async function connectSocket(auth: object, cookie: string): Promise<Socket> {
    const client = io(url, {
      path: '/api/sessions/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth,
      extraHeaders: { Origin: webOrigin, Cookie: cookie },
    });
    sockets.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once('session:ready', () => resolve());
      client.once('connect_error', reject);
    });
    return client;
  }

  function nextBroadcastState(socket: Socket): Promise<BroadcastStateNotice> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for broadcast:state')),
        4000,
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
    db = app.get(PrismaService);
    livekitRooms = app.get(LiveKitRoomService);
    const config = app.get(ConfigService);
    webOrigin = config.getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));

    roomClient = new RoomServiceClient(
      toHttpLiveKitUrl(config.getOrThrow<string>('LIVEKIT_URL')),
      config.getOrThrow<string>('LIVEKIT_API_KEY'),
      config.getOrThrow<string>('LIVEKIT_API_SECRET'),
    );

    teacher = await signInTeacher();
  });

  beforeEach(() => {
    const prefix = randomUUID();
    const redis = app.get(RedisService);
    const reserve = redis.admissionRetryAfter.bind(redis);
    jest
      .spyOn(redis, 'admissionRetryAfter')
      .mockImplementation((ip) => reserve(`${prefix}:${ip}`, 1000, 10));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const socket of sockets.splice(0)) {
      socket.disconnect();
    }
  });

  afterAll(async () => {
    try {
      if (roomClient) {
        for (const roomName of createdRooms) {
          await roomClient.deleteRoom(roomName).catch(() => undefined);
        }
      }
      if (db) {
        const whereClass = { classroomSessionId: { in: classroomIds } };
        await db.auditEvent.deleteMany({ where: whereClass });
        await db.admissionRequest.deleteMany({ where: whereClass });
        await db.participantSession.deleteMany({ where: whereClass });
        await db.mediaGrant.deleteMany({ where: whereClass });
        await db.classOperation.deleteMany({ where: whereClass });
        await db.broadcastSession.deleteMany({ where: whereClass });
        await db.participant.deleteMany({ where: whereClass });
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

  it('keeps class state, teacher broadcast state, student stream status, and realtime notices aligned across pause, resume, and live LiveKit confirmed stop', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      state: 'OPEN',
      admissionMode: 'MANUAL',
    });
    classroomIds.push(classroom.id);

    // Admit a guest student and open teacher + guest Socket.IO connections.
    const joinRes = await http()
      .post('/api/sessions/join')
      .set('Origin', webOrigin)
      .send({
        code: classroom.code,
        displayName: 'Stream Viewer',
        requestKey: randomUUID(),
      })
      .expect(200);
    const pendingCookie = cookieFrom(joinRes, 'student_pending');
    const { participantId } = joinRes.body as JoinResponse;

    await http()
      .post(
        `/api/sessions/${classroom.id}/participants/${participantId}/actions`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({ action: 'APPROVE' })
      .expect(200);

    const sessionRes = await http()
      .post(`/api/sessions/${classroom.id}/participant-session`)
      .set('Origin', webOrigin)
      .set('Cookie', pendingCookie)
      .expect(200);
    const guestCookie = cookieFrom(sessionRes, 'student_session');

    const teacherSocket = await connectSocket(
      { kind: 'staff' },
      teacher.cookie,
    );
    const guestSocket = await connectSocket(
      { kind: 'guest', classroomId: classroom.id },
      guestCookie,
    );

    // 1. Teacher starts broadcast & provisions LiveKit room.
    const liveNoticeTeacher = nextBroadcastState(teacherSocket);
    const liveNoticeGuest = nextBroadcastState(guestSocket);
    const startRes = await http()
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'START_BROADCAST',
        operationId: `op-t17-04-start-${randomUUID()}`,
        publicationReference: 'TR_SCREEN_T17_04',
      })
      .expect(200);
    const started = startRes.body as BroadcastActionResponse;
    const roomName = started.broadcast.sfuRoomReference;
    await roomClient.createRoom({ name: roomName });
    createdRooms.push(roomName);

    await expect(liveNoticeTeacher).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      broadcastId: started.broadcast.id,
      state: 'LIVE',
      publicationVersion: 1,
    });
    await expect(liveNoticeGuest).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      broadcastId: started.broadcast.id,
      state: 'LIVE',
      publicationVersion: 1,
    });

    // Guest connects to the live stream.
    const connectRes = await http()
      .post(`/api/sessions/${classroom.id}/stream/connect`)
      .set('Origin', webOrigin)
      .set('Cookie', guestCookie)
      .expect(200);
    expect(connectRes.body as StudentStreamConnectResponse).toMatchObject({
      classroomSessionId: classroom.id,
      participantId,
      connectionState: 'CONNECTED',
      roomName,
      broadcast: {
        id: started.broadcast.id,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
      },
    });

    // 2. Teacher pauses broadcast -> PAUSED everywhere, class remains OPEN, student stays ADMITTED & CONNECTED.
    const pausedTeacher = nextBroadcastState(teacherSocket);
    const pausedGuest = nextBroadcastState(guestSocket);
    const pauseRes = await http()
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'PAUSE_BROADCAST',
        operationId: `op-t17-04-pause-${randomUUID()}`,
        expectedVersion: 1,
      })
      .expect(200);
    expect((pauseRes.body as BroadcastActionResponse).broadcast).toMatchObject({
      id: started.broadcast.id,
      broadcastState: 'PAUSED',
      publicationVersion: 2,
      endedAt: null,
    });
    await expect(pausedTeacher).resolves.toMatchObject({
      state: 'PAUSED',
      publicationVersion: 2,
    });
    await expect(pausedGuest).resolves.toMatchObject({
      state: 'PAUSED',
      publicationVersion: 2,
    });

    const teacherBroadcastPaused = (
      await http()
        .get(`/api/sessions/${classroom.id}/broadcast`)
        .set('Cookie', teacher.cookie)
        .expect(200)
    ).body as BroadcastStatusResponse;
    expect(teacherBroadcastPaused.broadcast).toMatchObject({
      broadcastState: 'PAUSED',
      publicationVersion: 2,
    });

    const guestStatusPaused = (
      await http()
        .get(`/api/sessions/${classroom.id}/stream/status`)
        .set('Cookie', guestCookie)
        .expect(200)
    ).body as StudentStreamStatusResponse;
    expect(guestStatusPaused).toMatchObject({
      classroomState: 'OPEN',
      admissionState: 'ADMITTED',
      connectionState: 'CONNECTED',
      broadcast: {
        id: started.broadcast.id,
        broadcastState: 'PAUSED',
        publicationVersion: 2,
      },
    });

    // Duplicate pause is rejected with 409 without mutating state.
    await http()
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'PAUSE_BROADCAST',
        operationId: `op-t17-04-dup-pause-${randomUUID()}`,
        expectedVersion: 2,
      })
      .expect(409);

    // 3. Stale expectedVersion on resume is rejected with 409.
    await http()
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'RESUME_BROADCAST',
        operationId: `op-t17-04-stale-resume-${randomUUID()}`,
        expectedVersion: 1,
      })
      .expect(409);

    // 4. Teacher resumes broadcast -> BROADCASTING/LIVE across teacher & student views.
    const resumedTeacher = nextBroadcastState(teacherSocket);
    const resumedGuest = nextBroadcastState(guestSocket);
    const resumeRes = await http()
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'RESUME_BROADCAST',
        operationId: `op-t17-04-resume-${randomUUID()}`,
        expectedVersion: 2,
      })
      .expect(200);
    expect((resumeRes.body as BroadcastActionResponse).broadcast).toMatchObject(
      {
        id: started.broadcast.id,
        broadcastState: 'BROADCASTING',
        publicationVersion: 3,
      },
    );
    await expect(resumedTeacher).resolves.toMatchObject({
      state: 'LIVE',
      publicationVersion: 3,
    });
    await expect(resumedGuest).resolves.toMatchObject({
      state: 'LIVE',
      publicationVersion: 3,
    });

    const guestStatusResumed = (
      await http()
        .get(`/api/sessions/${classroom.id}/stream/status`)
        .set('Cookie', guestCookie)
        .expect(200)
    ).body as StudentStreamStatusResponse;
    expect(guestStatusResumed).toMatchObject({
      classroomState: 'OPEN',
      admissionState: 'ADMITTED',
      connectionState: 'CONNECTED',
      broadcast: {
        id: started.broadcast.id,
        broadcastState: 'BROADCASTING',
        publicationVersion: 3,
      },
    });

    // Student can refresh subscribe token after resume.
    await http()
      .post(`/api/sessions/${classroom.id}/media-token/subscribe`)
      .set('Origin', webOrigin)
      .set('Cookie', guestCookie)
      .expect(200);

    // 5. Unresolved stop (simulated orphaned teacher track) -> UNRESOLVED + FAILED notice.
    jest.spyOn(livekitRooms, 'verifyTeacherStopped').mockResolvedValueOnce({
      status: 'still_active',
      trackCount: 1,
      reason: 'Teacher screen track still publishing on SFU',
    });
    const failedGuest = nextBroadcastState(guestSocket);
    const unresolvedStop = await http()
      .post(`/api/sessions/${classroom.id}/broadcast/stop`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        operationId: `op-t17-04-stop-unresolved-${randomUUID()}`,
        expectedVersion: 3,
      })
      .expect(200);
    expect(unresolvedStop.body as BroadcastActionResponse).toMatchObject({
      broadcast: {
        broadcastState: 'UNRESOLVED',
        publicationVersion: 4,
        endedAt: null,
      },
      operation: {
        resultState: 'UNRESOLVED',
      },
    });
    await expect(failedGuest).resolves.toMatchObject({
      state: 'FAILED',
      publicationVersion: 4,
    });

    // 6. Retry confirmed stop against real LiveKit -> STOPPED + CONFIRMED, class stays OPEN.
    const stoppedTeacher = nextBroadcastState(teacherSocket);
    const stoppedGuest = nextBroadcastState(guestSocket);
    const confirmedStop = await http()
      .post(`/api/sessions/${classroom.id}/broadcast/stop`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        operationId: `op-t17-04-stop-confirmed-${randomUUID()}`,
        expectedVersion: 4,
      })
      .expect(200);
    const stopBody = confirmedStop.body as BroadcastActionResponse;
    expect(stopBody).toMatchObject({
      broadcast: {
        id: started.broadcast.id,
        broadcastState: 'STOPPED',
        publicationVersion: 5,
      },
      operation: {
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
      },
    });
    expect(stopBody.broadcast.endedAt).not.toBeNull();
    await expect(stoppedTeacher).resolves.toMatchObject({
      state: 'STOPPED',
      publicationVersion: 5,
    });
    await expect(stoppedGuest).resolves.toMatchObject({
      state: 'STOPPED',
      publicationVersion: 5,
    });

    // Student stream status reflects no active broadcast while class & admission stay OPEN/ADMITTED.
    const guestStatusStopped = (
      await http()
        .get(`/api/sessions/${classroom.id}/stream/status`)
        .set('Cookie', guestCookie)
        .expect(200)
    ).body as StudentStreamStatusResponse;
    expect(guestStatusStopped).toMatchObject({
      classroomState: 'OPEN',
      admissionState: 'ADMITTED',
      broadcast: null,
    });

    const teacherBroadcastStopped = (
      await http()
        .get(`/api/sessions/${classroom.id}/broadcast`)
        .set('Cookie', teacher.cookie)
        .expect(200)
    ).body as BroadcastStatusResponse;
    expect(teacherBroadcastStopped.broadcast).toBeNull();

    expect(
      await db.broadcastSession.findUniqueOrThrow({
        where: { id: started.broadcast.id },
        select: {
          broadcastState: true,
          publicationVersion: true,
          endedAt: true,
        },
      }),
    ).toMatchObject({
      broadcastState: 'STOPPED',
      publicationVersion: 5,
    });
  });
});
