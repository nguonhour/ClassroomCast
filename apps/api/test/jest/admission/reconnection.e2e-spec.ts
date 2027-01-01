import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  JoinResponse,
  ParticipantListResponse,
  ParticipantSessionResponse,
} from '@classroomcast/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { RedisService } from '../../../src/common/database/redis.service';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import {
  ParticipantSessionService,
  SESSION_SECONDS,
} from '../../../src/modules/participants/participant-session.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

const MINUTE = 60_000;
const NAME = 'Bopha Heng';

// A student whose connection dropped comes back with the cookies their
// browser kept. Runs against the development database (docker compose up,
// migrations applied). Rows are removed in afterAll.
// TODO(D03): a browser that lost its cookies is a new student.
describe('Student reconnection (HTTP and PostgreSQL, T20.04–T20.06)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let teacher: { id: string; cookie: string };

  const call = (method: 'get' | 'post', path: string, cookie: string) =>
    request(app.getHttpServer())
      [method](`/api/sessions/${path}`)
      .set('Cookie', cookie)
      .set('Origin', webOrigin);

  function cookieFrom(response: request.Response, name: string) {
    return (response.get('Set-Cookie') ?? [])
      .find((line) => line.startsWith(`${name}=`))
      ?.split(';')[0];
  }

  async function signIn() {
    const id = await fixtures.createTeacher();
    const password = randomUUID();
    const { username } = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    const role = await db.role.upsert({
      where: { code: 'TCH' },
      update: {},
      create: { code: 'TCH', name: 'TCH', status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username, password })
      .expect(200);
    return { id, cookie: cookieFrom(response, 'staff_access')! };
  }

  /** A class sharing its screen for five minutes, with one student expected. */
  async function openClass(capacity?: number) {
    const room = await fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      capacity,
    });
    await db.classroomSession.update({
      where: { id: room.id },
      data: { openedAt: new Date(Date.now() - 5 * MINUTE) },
    });
    await db.broadcastSession.create({
      data: {
        classroomSessionId: room.id,
        sfuRoomReference: `classroom-${room.id}`,
        broadcastState: 'LIVE',
        publicationVersion: 1,
        startedAt: new Date(),
      },
    });
    await call('post', `${room.id}/roster`, teacher.cookie)
      .send({ name: NAME })
      .expect(201);
    return room;
  }

  const join = (code: string, displayName = NAME, cookie = 'none=1') =>
    call('post', 'join', cookie).send({ code, displayName });

  const act = (id: string, participantId: string, action: string) =>
    call('post', `${id}/participants/${participantId}/actions`, teacher.cookie)
      .send({ action })
      .expect(200);

  const exchange = (id: string, cookie: string) =>
    call('post', `${id}/participant-session`, cookie);

  const stream = (id: string, action: string, cookie: string) =>
    call('post', `${id}/stream/${action}`, cookie);

  /** A student who joined, was let in and is watching. */
  async function watching(room: { id: string; code: string }) {
    const joined = await join(room.code).expect(200);
    const { participantId } = joined.body as JoinResponse;
    const pending = cookieFrom(joined, 'student_pending')!;
    await act(room.id, participantId, 'APPROVE');
    const session = cookieFrom(
      await exchange(room.id, pending).expect(200),
      'student_session',
    )!;
    await stream(room.id, 'connect', session).expect(200);
    return { participantId, pending, session };
  }

  const participants = async (id: string) =>
    (await call('get', `${id}/participants`, teacher.cookie).expect(200))
      .body as ParticipantListResponse;

  const records = (classroomSessionId: string) =>
    db.attendanceRecord.findMany({ where: { classroomSessionId } });

  /** Moves everything that already happened in the class into the past. */
  async function passTime(id: string, minutes: number) {
    const shift = `${minutes} minutes`;
    await db.$executeRaw`UPDATE classroom_sessions
      SET opened_at = opened_at - ${shift}::interval WHERE id = ${id}::uuid`;
    await db.$executeRaw`UPDATE participants
      SET requested_at = requested_at - ${shift}::interval,
          admitted_at = admitted_at - ${shift}::interval
      WHERE classroom_session_id = ${id}::uuid`;
    await db.$executeRaw`UPDATE attendance_records
      SET first_requested_at = first_requested_at - ${shift}::interval
      WHERE classroom_session_id = ${id}::uuid`;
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
    // Its own join limit, not the one every test on this computer shares.
    const redis = app.get(RedisService);
    const reserve = redis.admissionRetryAfter.bind(redis);
    const ownIp = `e2e-reconnection-${randomUUID()}`;
    jest
      .spyOn(redis, 'admissionRetryAfter')
      .mockImplementation((_ip, ...rest) => reserve(ownIp, ...rest));
    teacher = await signIn();
  });

  afterAll(async () => {
    try {
      if (teacher) {
        const classroomSession = { teacherId: teacher.id };
        await db.attendanceRecord.deleteMany({ where: { classroomSession } });
        await db.expectedRosterEntry.deleteMany({
          where: { classroomSession },
        });
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: teacher.id } },
        });
        await db.authSession.deleteMany({ where: { userId: teacher.id } });
        await db.userRole.deleteMany({ where: { userId: teacher.id } });
      }
      await fixtures?.cleanup();
    } finally {
      jest.restoreAllMocks();
      await app?.close();
    }
  });

  describe('session and seat (T20.04)', () => {
    it.each(['ENDING', 'ENDED'])(
      'gives no new session when the class is %s',
      async (classroomState) => {
        const room = await openClass();
        const student = await watching(room);
        await db.classroomSession.update({
          where: { id: room.id },
          data: { classroomState },
        });

        const response = await exchange(room.id, student.pending).expect(409);

        expect(response.body).toEqual({ code: 'CLASS_ENDED' });
        // The browser is told to drop the session it still had.
        expect(cookieFrom(response, 'student_session')).toBe(
          'student_session=',
        );
      },
    );

    it('keeps the seat in a full class after the session and the join code expired', async () => {
      const room = await openClass(1);
      const student = await watching(room);
      const expired = app.get(ParticipantSessionService).issue(
        {
          participantId: student.participantId,
          classroomSessionId: room.id,
        },
        new Date(Date.now() - (SESSION_SECONDS + 60) * 1000),
      );
      await db.classroomSession.update({
        where: { id: room.id },
        data: { joinCodeExpiresAt: new Date(Date.now() - MINUTE) },
      });
      await stream(
        room.id,
        'connect',
        `student_session=${expired.token}`,
      ).expect(401);

      const renewed = await exchange(room.id, student.pending).expect(200);

      await stream(
        room.id,
        'connect',
        cookieFrom(renewed, 'student_session')!,
      ).expect(200);
      expect(
        await db.participant.count({
          where: { classroomSessionId: room.id, admissionState: 'ADMITTED' },
        }),
      ).toBe(1);
    });

    it('gives no session to a student removed while they were away', async () => {
      const room = await openClass();
      const student = await watching(room);
      await act(room.id, student.participantId, 'REMOVE');

      await exchange(room.id, student.pending).expect(409, {
        code: 'NOT_ADMITTED',
      });
      await stream(room.id, 'connect', student.session).expect(403);
    });
  });

  describe('identity (T20.05)', () => {
    it('shows the teacher the same participant once, connected again', async () => {
      const room = await openClass();
      const student = await watching(room);
      await stream(room.id, 'disconnect', student.session).expect(200);
      expect((await participants(room.id)).participants).toMatchObject([
        {
          participantId: student.participantId,
          connectionState: 'DISCONNECTED',
        },
      ]);

      const renewed = await exchange(room.id, student.pending).expect(200);
      expect((renewed.body as ParticipantSessionResponse).participantId).toBe(
        student.participantId,
      );
      await stream(
        room.id,
        'connect',
        cookieFrom(renewed, 'student_session')!,
      ).expect(200);

      const list = await participants(room.id);
      expect(list.total).toBe(1);
      expect(list.participants).toMatchObject([
        {
          participantId: student.participantId,
          displayName: NAME,
          admissionState: 'ADMITTED',
          connectionState: 'CONNECTED',
        },
      ]);
    });

    it('recognises a student who types a new join code and another name', async () => {
      const room = await openClass();
      const student = await watching(room);
      const rotated = await app.get(ClassroomCodeService).rotate({
        classroomSessionId: room.id,
        teacherId: teacher.id,
      });
      if (rotated.status !== 'rotated') throw new Error(rotated.status);

      const again = await join(rotated.code, 'Bopha', student.pending).expect(
        200,
      );

      expect(again.body).toMatchObject({
        participantId: student.participantId,
        admissionState: 'ADMITTED',
      });
      const list = await participants(room.id);
      expect(list.total).toBe(1);
      expect(list.participants).toMatchObject([{ displayName: NAME }]);
    });
  });

  describe('attendance (T20.06)', () => {
    it('leaves the record untouched when a present student returns an hour later', async () => {
      const room = await openClass();
      const student = await watching(room);
      await stream(room.id, 'disconnect', student.session).expect(200);
      await passTime(room.id, 60);
      const before = await records(room.id);
      expect(before).toMatchObject([
        { participantId: student.participantId, automaticStatus: 'PRESENT' },
      ]);

      // The page reloads and retries: several returns at the same moment.
      const returns = await Promise.all(
        Array.from({ length: 5 }, async () => {
          const renewed = await exchange(room.id, student.pending);
          const session = cookieFrom(renewed, 'student_session')!;
          return (await stream(room.id, 'connect', session)).status;
        }),
      );

      expect(returns).toEqual([200, 200, 200, 200, 200]);
      expect(await records(room.id)).toEqual(before);
    });

    it('keeps the first time when a removed student joins again late and is let in', async () => {
      const room = await openClass();
      const student = await watching(room);
      await act(room.id, student.participantId, 'REMOVE');
      await passTime(room.id, 60);
      const before = await records(room.id);
      expect(before).toMatchObject([{ automaticStatus: 'PRESENT' }]);

      const again = await join(room.code, NAME, student.pending).expect(200);
      expect(again.body).toMatchObject({
        participantId: student.participantId,
        admissionState: 'PENDING',
      });
      await act(room.id, student.participantId, 'APPROVE');

      expect(await records(room.id)).toEqual(before);
    });
  });
});
