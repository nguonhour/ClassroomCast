import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  AdmissionStatusResponse,
  ClassroomRecord,
  JoinResponse,
  ParticipantListResponse,
  ParticipantSummary,
  SubscribeMediaTokenResponse,
} from '@classroomcast/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { RedisService } from '../../../src/common/database/redis.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// The main guest join, approval and rejection journeys, repeated after the
// Sprint 2 participant list, remove, block and media revocation changes.
// Every step a person takes goes through the public HTTP API: single steps
// and their refusals are covered by the other admission specs.
//
// Runs against the development database and Redis (docker compose up,
// migrations applied). LiveKit room control is replaced, and the teacher's
// screen share is a database row; rows are removed in afterAll.
describe('Admission regression over HTTP (T17.02)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let teacher: { id: string; cookie: string };
  const livekit = {
    revokeParticipant: jest.fn(),
    verifyParticipantAbsent: jest.fn(),
  };

  type Classroom = { id: string; code: string };
  type Guest = { cookie: string; participantId: string; requestedAt: string };

  const server = () => app.getHttpServer();

  function cookieFrom(response: request.Response, name: string) {
    const line = (response.get('Set-Cookie') ?? []).find((value) =>
      value.startsWith(`${name}=`),
    );
    if (!line) throw new Error(`The response set no ${name} cookie`);
    return line.split(';')[0];
  }

  const post = (path: string, cookie?: string) => {
    const call = request(server())
      .post(`/api/sessions${path}`)
      .set('Origin', webOrigin);
    return cookie ? call.set('Cookie', cookie) : call;
  };

  const get = (path: string, cookie: string) =>
    request(server()).get(`/api/sessions${path}`).set('Cookie', cookie);

  async function signInTeacher() {
    const id = await fixtures.createTeacher();
    const password = randomUUID();
    const { username } = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    const role = await db.role.upsert({
      where: { code: 'TCH' },
      update: {},
      create: { code: 'TCH', name: 'Teacher', status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const response = await request(server())
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username, password })
      .expect(200);
    return { id, cookie: cookieFrom(response, 'staff_access') };
  }

  /** The teacher creates a class; it is not started yet. */
  async function createClass(
    options: { admissionMode?: 'AUTO' | 'MANUAL'; capacity?: number } = {},
  ): Promise<Classroom> {
    const scopeId = await fixtures.createScope();
    await db.userScopeGrant.create({
      data: { scopeId, userId: teacher.id, grantedBy: teacher.id },
    });
    const response = await post('', teacher.cookie)
      .send({
        title: 'Web Programming',
        capacity: options.capacity ?? 20,
        admissionMode: options.admissionMode ?? 'MANUAL',
        scopeId,
        policyProfileId: null,
      })
      .expect(201);
    const { id, joinCode } = response.body as ClassroomRecord;
    return { id, code: joinCode };
  }

  const startClass = (classroom: Classroom) =>
    post(`/${classroom.id}/start`, teacher.cookie).expect(200);

  async function openClass(options?: Parameters<typeof createClass>[0]) {
    const classroom = await createClass(options);
    await startClass(classroom);
    return classroom;
  }

  const join = (classroom: Classroom, displayName: string, cookie?: string) =>
    post('/join', cookie).send({ code: classroom.code, displayName });

  /** A guest on a new browser asks to join and waits for the teacher. */
  async function waitingGuest(
    classroom: Classroom,
    displayName: string,
  ): Promise<Guest> {
    const response = await join(classroom, displayName).expect(200);
    const body = response.body as JoinResponse;
    if (body.admissionState !== 'PENDING') {
      throw new Error(`Expected a waiting guest, got ${body.admissionState}`);
    }
    return {
      cookie: cookieFrom(response, 'student_pending'),
      participantId: body.participantId,
      requestedAt: body.requestedAt,
    };
  }

  const act = (classroom: Classroom, participantId: string, action: string) =>
    post(
      `/${classroom.id}/participants/${participantId}/actions`,
      teacher.cookie,
    ).send({ action });

  /** Asks LiveKit again to end a removed or blocked guest's video access. */
  const retryRevoke = (classroom: Classroom, guest: Guest) =>
    post(
      `/${classroom.id}/participants/${guest.participantId}/media/revoke`,
      teacher.cookie,
    ).send({ operationId: randomUUID() });

  /** The class as the teacher's participant list shows it. */
  async function teacherSees(
    classroom: Classroom,
  ): Promise<ParticipantSummary[]> {
    const response = await get(
      `/${classroom.id}/participants`,
      teacher.cookie,
    ).expect(200);
    return (response.body as ParticipantListResponse).participants;
  }

  /** The guest's own admission state, as their waiting screen polls it. */
  async function guestSees(classroom: Classroom, guest: { cookie: string }) {
    const response = await get(
      `/${classroom.id}/admission`,
      guest.cookie,
    ).expect(200);
    return response.body as AdmissionStatusResponse;
  }

  const enterClass = (classroom: Classroom, guest: { cookie: string }) =>
    post(`/${classroom.id}/participant-session`, guest.cookie);

  const askToWatch = (classroom: Classroom, session: string) =>
    post(`/${classroom.id}/media-token/subscribe`, session);

  const shareScreen = (classroom: Classroom) =>
    db.broadcastSession.create({
      data: {
        classroomSessionId: classroom.id,
        sfuRoomReference: `classroom-${classroom.id}`,
        broadcastState: 'LIVE',
        publicationVersion: 1,
        startedAt: new Date(),
      },
    });

  /** An admitted guest enters the class and can watch the teacher. */
  async function expectCanWatch(classroom: Classroom, guest: Guest) {
    const entered = await enterClass(classroom, guest).expect(200);
    const session = cookieFrom(entered, 'student_session');
    const watching = await askToWatch(classroom, session).expect(200);
    expect(watching.body as SubscribeMediaTokenResponse).toMatchObject({
      role: 'subscriber',
      roomName: `classroom-${classroom.id}`,
      participantIdentity: `student:${guest.participantId}`,
    });
    return session;
  }

  /** A guest who is not admitted gets no session, so nothing to watch with. */
  async function expectKeptOut(classroom: Classroom, guest: Guest) {
    await enterClass(classroom, guest).expect(409, { code: 'NOT_ADMITTED' });
    await askToWatch(classroom, guest.cookie).expect(401);
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LiveKitRoomService)
      .useValue(livekit)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    teacher = await signInTeacher();
  });

  beforeEach(() => {
    livekit.revokeParticipant.mockReset().mockResolvedValue({
      status: 'revoked',
    });
    livekit.verifyParticipantAbsent.mockReset().mockResolvedValue({
      status: 'absent',
    });
    // Isolate the real Redis join counters from other runs on this machine.
    const prefix = randomUUID();
    const redis = app.get(RedisService);
    const reserve = redis.admissionRetryAfter.bind(redis);
    jest
      .spyOn(redis, 'admissionRetryAfter')
      .mockImplementation((ip) => reserve(prefix + ':' + ip, 1000, 10));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    try {
      if (teacher) {
        const userId = teacher.id;
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId } },
        });
        await db.authSession.deleteMany({ where: { userId } });
        await db.userRole.deleteMany({ where: { userId } });
        await db.userScopeGrant.deleteMany({ where: { userId } });
      }
      await fixtures?.cleanup();
    } finally {
      await app?.close();
    }
  });

  describe('a guest the teacher approves', () => {
    it('asks before the class starts, waits, is approved and can watch', async () => {
      const classroom = await createClass();
      const guest = await waitingGuest(classroom, '  Dara Kim ');
      expect(await guestSees(classroom, guest)).toMatchObject({
        admissionState: 'PENDING',
        classState: 'NOT_STARTED',
      });
      await act(classroom, guest.participantId, 'APPROVE').expect(409, {
        code: 'CLASS_NOT_OPEN',
      });

      await startClass(classroom);
      await shareScreen(classroom);
      expect(await teacherSees(classroom)).toEqual([
        expect.objectContaining({
          participantId: guest.participantId,
          displayName: 'Dara Kim',
          admissionState: 'PENDING',
          requestedAt: guest.requestedAt,
          admittedAt: null,
          mediaAccess: null,
        }),
      ]);
      await expectKeptOut(classroom, guest);

      await act(classroom, guest.participantId, 'APPROVE').expect(200);

      const status = await guestSees(classroom, guest);
      expect(status).toMatchObject({
        participantId: guest.participantId,
        admissionState: 'ADMITTED',
        classState: 'OPEN',
        requestedAt: guest.requestedAt,
      });
      expect(await teacherSees(classroom)).toEqual([
        expect.objectContaining({
          participantId: guest.participantId,
          admissionState: 'ADMITTED',
          requestedAt: guest.requestedAt,
          admittedAt: status.admittedAt,
        }),
      ]);
      await expectCanWatch(classroom, guest);
    });

    it('is let straight in when the class admits automatically', async () => {
      const classroom = await openClass({ admissionMode: 'AUTO' });
      await shareScreen(classroom);

      const response = await join(classroom, 'Bopha Heng').expect(200);

      const { participantId } = response.body as JoinResponse;
      expect(response.body).toMatchObject({ admissionState: 'ADMITTED' });
      const [seen, ...others] = await teacherSees(classroom);
      expect(others).toEqual([]);
      expect(seen).toMatchObject({ participantId, admissionState: 'ADMITTED' });
      await expectCanWatch(classroom, {
        cookie: cookieFrom(response, 'student_pending'),
        participantId,
        requestedAt: seen.requestedAt,
      });
    });
  });

  describe('a guest the teacher rejects', () => {
    it('stays out, may ask again on the same record and can then be approved', async () => {
      const classroom = await openClass();
      await shareScreen(classroom);
      const guest = await waitingGuest(classroom, 'Visal Chan');

      await act(classroom, guest.participantId, 'REJECT').expect(200);

      expect(await guestSees(classroom, guest)).toMatchObject({
        admissionState: 'REJECTED',
        admittedAt: null,
      });
      await expectKeptOut(classroom, guest);
      await act(classroom, guest.participantId, 'APPROVE').expect(409, {
        code: 'NOT_PENDING',
      });

      await join(classroom, 'Visal Chan', guest.cookie).expect(200);
      expect(await teacherSees(classroom)).toEqual([
        expect.objectContaining({
          participantId: guest.participantId,
          admissionState: 'PENDING',
          requestedAt: guest.requestedAt,
        }),
      ]);

      await act(classroom, guest.participantId, 'APPROVE').expect(200);
      await expectCanWatch(classroom, guest);
    });

    it('does not affect another guest who is approved', async () => {
      const classroom = await openClass();
      await shareScreen(classroom);
      const rejected = await waitingGuest(classroom, 'Visal Chan');
      const approved = await waitingGuest(classroom, 'Kanha Prak');

      await act(classroom, rejected.participantId, 'REJECT').expect(200);
      await act(classroom, approved.participantId, 'APPROVE').expect(200);

      const states = (await teacherSees(classroom)).map((row) => [
        row.participantId,
        row.admissionState,
      ]);
      expect(states).toEqual([
        [rejected.participantId, 'REJECTED'],
        [approved.participantId, 'ADMITTED'],
      ]);
      await expectKeptOut(classroom, rejected);
      await expectCanWatch(classroom, approved);
    });
  });

  describe('admission after a Sprint 2 removal or block', () => {
    async function admittedGuest(classroom: Classroom, displayName: string) {
      const guest = await waitingGuest(classroom, displayName);
      await act(classroom, guest.participantId, 'APPROVE').expect(200);
      return { ...guest, session: await expectCanWatch(classroom, guest) };
    }

    it('needs a new approval after a removal, then can watch again', async () => {
      const classroom = await openClass();
      await shareScreen(classroom);
      const guest = await admittedGuest(classroom, 'Mony Roth');

      await act(classroom, guest.participantId, 'REMOVE').expect(200);
      // Revoking the viewing grants must not outlive a later approval.
      await retryRevoke(classroom, guest).expect(200);
      await expectKeptOut(classroom, guest);
      await askToWatch(classroom, guest.session).expect(403);

      await join(classroom, 'Mony Roth', guest.cookie).expect(200);
      await expectKeptOut(classroom, guest);
      await askToWatch(classroom, guest.session).expect(403);

      await act(classroom, guest.participantId, 'APPROVE').expect(200);
      expect(await teacherSees(classroom)).toEqual([
        expect.objectContaining({
          participantId: guest.participantId,
          admissionState: 'ADMITTED',
          requestedAt: guest.requestedAt,
        }),
      ]);
      await expectCanWatch(classroom, guest);
    });

    it('gives the seat a removal frees to the next guest in a full class', async () => {
      const classroom = await openClass({ capacity: 1 });
      await shareScreen(classroom);
      const first = await waitingGuest(classroom, 'Rithy Sok');
      const second = await waitingGuest(classroom, 'Piseth Ly');
      await act(classroom, first.participantId, 'APPROVE').expect(200);
      await act(classroom, second.participantId, 'APPROVE').expect(409, {
        code: 'CLASS_FULL',
      });
      await join(classroom, 'Sophea Nhem').expect(409, { code: 'CLASS_FULL' });

      await act(classroom, first.participantId, 'REMOVE').expect(200);
      await act(classroom, second.participantId, 'APPROVE').expect(200);

      await expectKeptOut(classroom, first);
      await expectCanWatch(classroom, second);
    });

    it('refuses a blocked guest while others still join and are approved', async () => {
      const classroom = await openClass();
      await shareScreen(classroom);
      const blocked = await admittedGuest(classroom, 'Vuthy Seng');
      const classmate = await admittedGuest(classroom, 'Chanthy Mao');

      await act(classroom, blocked.participantId, 'BLOCK').expect(200);

      await join(classroom, 'Vuthy Seng', blocked.cookie).expect(409, {
        code: 'BLOCKED',
      });
      await expectKeptOut(classroom, blocked);
      await askToWatch(classroom, blocked.session).expect(403);
      await askToWatch(classroom, classmate.session).expect(200);
      const newcomer = await waitingGuest(classroom, 'Davy Hem');
      await act(classroom, newcomer.participantId, 'APPROVE').expect(200);
      await expectCanWatch(classroom, newcomer);
    });

    describe('retrying to end video access (T16.06)', () => {
      const unresolved = { status: 'unresolved', reason: 'LiveKit is down' };

      /** `mediaAccess` in the list, checked against the detail route. */
      async function mediaAccessShown(classroom: Classroom, guest: Guest) {
        const [listed] = await teacherSees(classroom);
        const detail = await get(
          `/${classroom.id}/participants/${guest.participantId}`,
          teacher.cookie,
        ).expect(200);
        expect(detail.body).toEqual(listed);
        return listed.mediaAccess;
      }

      it('shows ENDED once a retry confirms what the removal could not', async () => {
        const classroom = await openClass();
        await shareScreen(classroom);
        const guest = await admittedGuest(classroom, 'Mony Roth');
        livekit.revokeParticipant.mockResolvedValue(unresolved);
        await act(classroom, guest.participantId, 'REMOVE').expect(200);
        expect(await mediaAccessShown(classroom, guest)).toBe('UNRESOLVED');

        const failed = await retryRevoke(classroom, guest).expect(200);
        expect(failed.body).toMatchObject({ revocationStatus: 'UNRESOLVED' });
        expect(await mediaAccessShown(classroom, guest)).toBe('UNRESOLVED');

        livekit.revokeParticipant.mockResolvedValue({ status: 'revoked' });
        const retried = await retryRevoke(classroom, guest).expect(200);
        expect(retried.body).toMatchObject({ revocationStatus: 'CONFIRMED' });
        expect(await mediaAccessShown(classroom, guest)).toBe('ENDED');
      });

      it('asks LiveKit again when a block follows a retry that failed', async () => {
        const classroom = await openClass();
        await shareScreen(classroom);
        const guest = await admittedGuest(classroom, 'Vuthy Seng');
        await act(classroom, guest.participantId, 'REMOVE').expect(200);
        livekit.revokeParticipant.mockResolvedValue(unresolved);
        await retryRevoke(classroom, guest).expect(200);
        expect(await mediaAccessShown(classroom, guest)).toBe('UNRESOLVED');

        const blocked = await act(
          classroom,
          guest.participantId,
          'BLOCK',
        ).expect(200);

        expect(blocked.body).toMatchObject({ mediaAccess: 'UNRESOLVED' });
        expect(await mediaAccessShown(classroom, guest)).toBe('UNRESOLVED');
      });
    });
  });
});
