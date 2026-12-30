import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  BroadcastActionResponse,
  JoinResponse,
  ParticipantActionResponse,
  RevokeParticipantMediaResponse,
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
 * T17.03 — Test media revocation (HTTP + Socket.IO + PostgreSQL + live LiveKit).
 *
 * Verifies that removing or blocking an actively watching student immediately
 * revokes their media grants and participant session, drops their LiveKit
 * access and realtime socket, refuses token/stream re-entry, blocks class
 * rejoining when blocked, and leaves the broadcast and other viewers intact.
 */
describe('T17.03: Media revocation integration (HTTP + Socket.IO + LiveKit)', () => {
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
    const username = `e2e-t17-03-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'T17.03 Revocation Teacher',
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

  async function connectGuestSocket(
    classroomId: string,
    sessionCookie: string,
  ): Promise<Socket> {
    const client = io(url, {
      path: '/api/sessions/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { kind: 'guest', classroomId },
      extraHeaders: { Origin: webOrigin, Cookie: sessionCookie },
    });
    sockets.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once('session:ready', () => resolve());
      client.once('connect_error', reject);
    });
    return client;
  }

  function waitForEvent<T>(socket: Socket, event: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for socket event ${event}`)),
        4000,
      );
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  async function admitAndStartWatching(
    classroom: { id: string; code: string },
    displayName: string,
  ) {
    const joinRes = await http()
      .post('/api/sessions/join')
      .set('Origin', webOrigin)
      .send({
        code: classroom.code,
        displayName,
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
    const sessionCookie = cookieFrom(sessionRes, 'student_session');

    const connectRes = await http()
      .post(`/api/sessions/${classroom.id}/stream/connect`)
      .set('Origin', webOrigin)
      .set('Cookie', sessionCookie)
      .expect(200);
    const stream = connectRes.body as StudentStreamConnectResponse;

    // Also request a fresh subscribe token to simulate multiple active grants.
    await http()
      .post(`/api/sessions/${classroom.id}/media-token/subscribe`)
      .set('Origin', webOrigin)
      .set('Cookie', sessionCookie)
      .expect(200);

    const socket = await connectGuestSocket(classroom.id, sessionCookie);

    return {
      participantId,
      pendingCookie,
      sessionCookie,
      stream,
      socket,
    };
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

  it('immediately revokes grants and drops the live stream when removing or blocking watching students while keeping unaffected viewers online', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      state: 'OPEN',
      admissionMode: 'MANUAL',
    });
    classroomIds.push(classroom.id);

    const otherClassroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      state: 'OPEN',
      admissionMode: 'MANUAL',
    });
    classroomIds.push(otherClassroom.id);

    // Start teacher broadcast and provision the real LiveKit room.
    const startRes = await http()
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'START_BROADCAST',
        operationId: `op-t17-03-start-${randomUUID()}`,
        publicationReference: 'TR_SCREEN_T17_03',
      })
      .expect(200);
    const roomName = (startRes.body as BroadcastActionResponse).broadcast
      .sfuRoomReference;
    await roomClient.createRoom({ name: roomName });
    createdRooms.push(roomName);

    const removedGuest = await admitAndStartWatching(
      classroom,
      'Removed Student',
    );
    const blockedGuest = await admitAndStartWatching(
      classroom,
      'Blocked Student',
    );
    const activeGuest = await admitAndStartWatching(
      classroom,
      'Remaining Student',
    );

    expect(
      await db.mediaGrant.count({
        where: {
          classroomSessionId: classroom.id,
          participantId: removedGuest.participantId,
          revokedAt: null,
        },
      }),
    ).toBe(2);

    // 1. REMOVE watching guest -> immediate grant revocation + LiveKit drop + socket event.
    const removedNotice = waitForEvent(
      removedGuest.socket,
      'participant:removed',
    );
    const removeRes = await http()
      .post(
        `/api/sessions/${classroom.id}/participants/${removedGuest.participantId}/actions`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'REMOVE',
        operationId: `op-t17-03-remove-${randomUUID()}`,
      })
      .expect(200);

    expect(removeRes.body as ParticipantActionResponse).toMatchObject({
      participantId: removedGuest.participantId,
      admissionState: 'REMOVED',
      mediaAccess: 'ENDED',
    });
    await expect(removedNotice).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      participantId: removedGuest.participantId,
    });

    // All grants + session for removedGuest are immediately revoked.
    expect(
      await db.mediaGrant.count({
        where: {
          classroomSessionId: classroom.id,
          participantId: removedGuest.participantId,
          revokedAt: null,
        },
      }),
    ).toBe(0);
    expect(
      await db.participant.findUniqueOrThrow({
        where: { id: removedGuest.participantId },
        select: { admissionState: true, connectionState: true },
      }),
    ).toEqual({ admissionState: 'REMOVED', connectionState: 'DISCONNECTED' });

    // Removed guest cannot request subscribe tokens, reconnect stream, or read status.
    await http()
      .post(`/api/sessions/${classroom.id}/media-token/subscribe`)
      .set('Origin', webOrigin)
      .set('Cookie', removedGuest.sessionCookie)
      .expect((res) => expect([401, 403]).toContain(res.status));
    await http()
      .post(`/api/sessions/${classroom.id}/stream/connect`)
      .set('Origin', webOrigin)
      .set('Cookie', removedGuest.sessionCookie)
      .expect((res) => expect([401, 403]).toContain(res.status));
    await http()
      .get(`/api/sessions/${classroom.id}/stream/status`)
      .set('Cookie', removedGuest.sessionCookie)
      .expect((res) => expect([401, 403]).toContain(res.status));

    // 2. BLOCK watching guest -> immediate grant revocation + LiveKit drop + rejoin denied.
    const blockedNotice = waitForEvent(
      blockedGuest.socket,
      'participant:blocked',
    );
    const blockRes = await http()
      .post(
        `/api/sessions/${classroom.id}/participants/${blockedGuest.participantId}/actions`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'BLOCK',
        operationId: `op-t17-03-block-${randomUUID()}`,
      })
      .expect(200);

    expect(blockRes.body as ParticipantActionResponse).toMatchObject({
      participantId: blockedGuest.participantId,
      admissionState: 'BLOCKED',
      mediaAccess: 'ENDED',
    });
    await expect(blockedNotice).resolves.toMatchObject({
      classroomSessionId: classroom.id,
      participantId: blockedGuest.participantId,
    });

    expect(
      await db.mediaGrant.count({
        where: {
          classroomSessionId: classroom.id,
          participantId: blockedGuest.participantId,
          revokedAt: null,
        },
      }),
    ).toBe(0);

    await http()
      .post(`/api/sessions/${classroom.id}/media-token/subscribe`)
      .set('Origin', webOrigin)
      .set('Cookie', blockedGuest.sessionCookie)
      .expect((res) => expect([401, 403]).toContain(res.status));

    // Blocked guest cannot rejoin the same classroom with their credential...
    await http()
      .post('/api/sessions/join')
      .set('Origin', webOrigin)
      .set('Cookie', blockedGuest.pendingCookie)
      .send({
        code: classroom.code,
        displayName: 'Blocked Student',
        requestKey: randomUUID(),
      })
      .expect(409)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'BLOCKED' });
      });

    // ...but the block is class-scoped, so joining another classroom succeeds.
    await http()
      .post('/api/sessions/join')
      .set('Origin', webOrigin)
      .set('Cookie', blockedGuest.pendingCookie)
      .send({
        code: otherClassroom.code,
        displayName: 'Blocked Student',
        requestKey: randomUUID(),
      })
      .expect(200);

    // 3. Unaffected viewer and LiveKit room remain live and healthy.
    const liveRooms = await roomClient.listRooms([roomName]);
    expect(liveRooms.some((room) => room.name === roomName)).toBe(true);

    const activeStatusRes = await http()
      .get(`/api/sessions/${classroom.id}/stream/status`)
      .set('Cookie', activeGuest.sessionCookie)
      .expect(200);
    expect(activeStatusRes.body as StudentStreamStatusResponse).toMatchObject({
      classroomSessionId: classroom.id,
      classroomState: 'OPEN',
      participantId: activeGuest.participantId,
      admissionState: 'ADMITTED',
      connectionState: 'CONNECTED',
      broadcast: { broadcastState: 'BROADCASTING' },
    });

    await http()
      .post(`/api/sessions/${classroom.id}/media-token/subscribe`)
      .set('Origin', webOrigin)
      .set('Cookie', activeGuest.sessionCookie)
      .expect(200);
  });

  it('revokes grants immediately even when LiveKit disconnect verification fails, and confirms on explicit retry', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      state: 'OPEN',
      admissionMode: 'MANUAL',
    });
    classroomIds.push(classroom.id);

    const startRes = await http()
      .post(`/api/sessions/${classroom.id}/actions`)
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'START_BROADCAST',
        operationId: `op-t17-03-retry-start-${randomUUID()}`,
      })
      .expect(200);
    const roomName = (startRes.body as BroadcastActionResponse).broadcast
      .sfuRoomReference;
    await roomClient.createRoom({ name: roomName });
    createdRooms.push(roomName);

    const guest = await admitAndStartWatching(classroom, 'Sticky Viewer');

    // Simulate LiveKit verification failing once during BLOCK.
    jest.spyOn(livekitRooms, 'verifyParticipantAbsent').mockResolvedValueOnce({
      status: 'still_present',
      reason: `Participant student:${guest.participantId} still present in ${roomName}`,
    });

    const blockRes = await http()
      .post(
        `/api/sessions/${classroom.id}/participants/${guest.participantId}/actions`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({
        action: 'BLOCK',
        operationId: `op-t17-03-unresolved-${randomUUID()}`,
      })
      .expect(200);

    expect(blockRes.body as ParticipantActionResponse).toMatchObject({
      participantId: guest.participantId,
      admissionState: 'BLOCKED',
      mediaAccess: 'UNRESOLVED',
    });

    // Grants were revoked immediately despite UNRESOLVED LiveKit check.
    expect(
      await db.mediaGrant.count({
        where: {
          classroomSessionId: classroom.id,
          participantId: guest.participantId,
          revokedAt: null,
        },
      }),
    ).toBe(0);

    // Retry media revocation against real LiveKit -> CONFIRMED + DISCONNECTED.
    const retryRes = await http()
      .post(
        `/api/sessions/${classroom.id}/participants/${guest.participantId}/media/revoke`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', teacher.cookie)
      .send({ operationId: `op-t17-03-retry-${randomUUID()}` })
      .expect(200);

    expect(retryRes.body as RevokeParticipantMediaResponse).toMatchObject({
      classroomSessionId: classroom.id,
      participantId: guest.participantId,
      admissionState: 'BLOCKED',
      connectionState: 'DISCONNECTED',
      revocationStatus: 'CONFIRMED',
    });
  });
});
