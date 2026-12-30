import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ConfigService } from '@nestjs/config';
import { AppModule } from '../../../src/app.module';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('POST /api/sessions/:id/participants/:pid/actions (HTTP and PostgreSQL, T13.44, T13.45)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let webOrigin: string;
  let fixtures: ClassroomFixtures;
  const staffIds: string[] = [];
  let teacher: { id: string; cookie: string };
  let otherTeacher: { id: string; cookie: string };
  let staffWithoutRole: { id: string; cookie: string };

  let networkAdmin: { id: string; cookie: string };
  const livekit = {
    revokeParticipant: jest.fn(),
    verifyParticipantAbsent: jest.fn().mockResolvedValue({ status: 'absent' }),
  };

  async function signIn(code?: 'TCH' | 'NET') {
    const username = `e2e-admission-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Admission test staff',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
    if (code) {
      const role = await db.role.upsert({
        where: { code },
        update: {},
        create: {
          code,
          name: code === 'TCH' ? 'Teacher' : 'IT / Network Administrator',
          status: 'ACTIVE',
        },
      });
      await db.userRole.create({
        data: { userId: user.id, roleId: role.id, assignedBy: user.id },
      });
    }
    const response = await request(app.getHttpServer())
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

  const createClassroom = (
    options: Omit<
      Parameters<ClassroomFixtures['createClassroom']>[0],
      'teacherId' | 'issuedAt'
    > = {},
  ) =>
    fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      ...options,
    });

  const createParticipant = (
    classroomSessionId: string,
    admissionState = 'PENDING',
    identityReference = `ref-${randomUUID()}`,
  ) =>
    fixtures.createParticipant({
      classroomSessionId,
      identityReference,
      admissionState,
      requestedAt: new Date(),
    });

  const stateOf = async (participantId: string) =>
    (
      await db.participant.findUniqueOrThrow({
        where: { id: participantId },
        select: { admissionState: true },
      })
    ).admissionState;

  const act = (
    classroomSessionId: string,
    participantId: string,
    body: unknown,
    cookie?: string,
  ) => {
    const call = request(app.getHttpServer())
      .post(
        `/api/sessions/${classroomSessionId}/participants/${participantId}/actions`,
      )
      .set('Origin', webOrigin)
      .send(body as object);
    return cookie ? call.set('Cookie', cookie) : call;
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(LiveKitRoomService)
      .useValue(livekit)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    teacher = await signIn('TCH');
    otherTeacher = await signIn('TCH');
    staffWithoutRole = await signIn();
    networkAdmin = await signIn('NET');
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
      await db.authSession.deleteMany({
        where: { userId: { in: staffIds } },
      });
      await db.user.deleteMany({ where: { id: { in: staffIds } } });
    } finally {
      await app?.close();
    }
  });

  it('admits a waiting student when the owning teacher approves', async () => {
    const classroom = await createClassroom();
    const participantId = await createParticipant(classroom.id);

    const response = await act(
      classroom.id,
      participantId,
      { action: 'APPROVE' },
      teacher.cookie,
    ).expect(200);

    expect(response.body).toEqual({
      participantId,
      admissionState: 'ADMITTED',
      admittedAt: expect.any(String) as unknown,
    });
    expect(await stateOf(participantId)).toBe('ADMITTED');
  });

  it('rejects a waiting student when the owning teacher rejects', async () => {
    const classroom = await createClassroom();
    const participantId = await createParticipant(classroom.id);

    const response = await act(
      classroom.id,
      participantId,
      { action: 'REJECT' },
      teacher.cookie,
    ).expect(200);

    expect(response.body).toEqual({
      participantId,
      admissionState: 'REJECTED',
      rejectedAt: expect.any(String) as unknown,
    });
    expect(await stateOf(participantId)).toBe('REJECTED');
  });

  describe('who may decide', () => {
    it('refuses a request without a staff session', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);

      await act(classroom.id, participantId, { action: 'APPROVE' }).expect(401);
      expect(await stateOf(participantId)).toBe('PENDING');
    });

    it.each(['APPROVE', 'REJECT'])(
      'denies %s to a network administrator who owns the fixture classroom',
      async (action) => {
        const classroom = await fixtures.createClassroom({
          teacherId: networkAdmin.id,
          issuedAt: new Date(),
        });
        const participantId = await createParticipant(classroom.id);
        await act(
          classroom.id,
          participantId,
          { action },
          networkAdmin.cookie,
        ).expect(403, { code: 'ACCESS_DENIED' });
        expect(await stateOf(participantId)).toBe('PENDING');
      },
    );

    it('refuses signed-in staff who are not teachers', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);

      await act(
        classroom.id,
        participantId,
        { action: 'APPROVE' },
        staffWithoutRole.cookie,
      ).expect(403);
      expect(await stateOf(participantId)).toBe('PENDING');
    });

    it.each(['APPROVE', 'REJECT'])(
      'refuses %s by a teacher who does not own the class',
      async (action) => {
        const classroom = await createClassroom();
        const participantId = await createParticipant(classroom.id);

        await act(
          classroom.id,
          participantId,
          { action },
          otherTeacher.cookie,
        ).expect(403, { code: 'ACCESS_DENIED' });
        expect(await stateOf(participantId)).toBe('PENDING');
      },
    );

    it.each(['APPROVE', 'REJECT'])(
      'reports NOT_FOUND to %s a student of another class',
      async (action) => {
        const classroom = await createClassroom();
        const otherClassroom = await createClassroom();
        const participantId = await createParticipant(otherClassroom.id);

        await act(
          classroom.id,
          participantId,
          { action },
          teacher.cookie,
        ).expect(404, { code: 'NOT_FOUND' });
        expect(await stateOf(participantId)).toBe('PENDING');
      },
    );

    it('reports NOT_FOUND for a class that does not exist', async () => {
      await act(
        randomUUID(),
        randomUUID(),
        { action: 'APPROVE' },
        teacher.cookie,
      ).expect(404, { code: 'NOT_FOUND' });
    });
  });

  describe('a decision that can no longer apply', () => {
    it('reports CLASS_FULL when admitted students fill every seat', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      const participantId = await createParticipant(classroom.id);
      await createParticipant(classroom.id, 'ADMITTED');

      await act(
        classroom.id,
        participantId,
        { action: 'APPROVE' },
        teacher.cookie,
      ).expect(409, { code: 'CLASS_FULL' });
      expect(await stateOf(participantId)).toBe('PENDING');
    });

    it('reports CLASS_NOT_OPEN once the class has ended', async () => {
      const classroom = await createClassroom({ state: 'ENDED' });
      const participantId = await createParticipant(classroom.id);

      await act(
        classroom.id,
        participantId,
        { action: 'APPROVE' },
        teacher.cookie,
      ).expect(409, { code: 'CLASS_NOT_OPEN' });
    });

    it('reports CODE_EXPIRED once the join code has expired', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);
      await db.classroomSession.update({
        where: { id: classroom.id },
        data: { joinCodeExpiresAt: new Date(Date.now() - 60_000) },
      });

      await act(
        classroom.id,
        participantId,
        { action: 'APPROVE' },
        teacher.cookie,
      ).expect(409, { code: 'CODE_EXPIRED' });
    });

    it('reports BLOCKED when the same browser is blocked in this class', async () => {
      const classroom = await createClassroom();
      const identityReference = `ref-${randomUUID()}`;
      await createParticipant(classroom.id, 'BLOCKED', identityReference);
      const participantId = await createParticipant(
        classroom.id,
        'PENDING',
        identityReference,
      );

      await act(
        classroom.id,
        participantId,
        { action: 'APPROVE' },
        teacher.cookie,
      ).expect(409, { code: 'BLOCKED' });
    });

    it.each(['APPROVE', 'REJECT'])(
      'reports NOT_PENDING to %s a student who was already rejected',
      async (action) => {
        const classroom = await createClassroom();
        const participantId = await createParticipant(classroom.id, 'REJECTED');

        await act(
          classroom.id,
          participantId,
          { action },
          teacher.cookie,
        ).expect(409, { code: 'NOT_PENDING' });
        expect(await stateOf(participantId)).toBe('REJECTED');
      },
    );
  });

  describe('an invalid request', () => {
    it.each([
      ['no body', undefined],
      ['no action', {}],
      ['an unknown action', { action: 'KICK' }],
      ['a lower-case action', { action: 'approve' }],
    ])('refuses %s and changes nothing', async (_, body) => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);

      await act(classroom.id, participantId, body, teacher.cookie).expect(400, {
        code: 'INVALID_REQUEST',
      });
      expect(await stateOf(participantId)).toBe('PENDING');
    });

    it('refuses ids that are not UUIDs', async () => {
      await act(
        'not-a-class',
        'not-a-student',
        { action: 'APPROVE' },
        teacher.cookie,
      ).expect(400, { code: 'INVALID_REQUEST' });
    });
  });

  describe('REMOVE and BLOCK (T16.03, T16.04)', () => {
    beforeEach(() => {
      livekit.revokeParticipant.mockReset();
      livekit.revokeParticipant.mockResolvedValue({ status: 'revoked' });
    });

    const rowOf = (participantId: string) =>
      db.participant.findUniqueOrThrow({ where: { id: participantId } });

    it('removes an admitted student and ends media access', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'ADMITTED');

      const response = await act(
        classroom.id,
        participantId,
        { action: 'REMOVE' },
        teacher.cookie,
      ).expect(200);

      expect(response.body).toEqual({
        participantId,
        admissionState: 'REMOVED',
        removedAt: expect.any(String) as unknown,
        mediaAccess: 'ENDED',
        operationId: expect.any(String) as unknown,
      });
      const row = await rowOf(participantId);
      expect(row.admissionState).toBe('REMOVED');
      expect(row.removedAt?.toISOString()).toBe(
        (response.body as { removedAt: string }).removedAt,
      );
      expect(livekit.revokeParticipant).toHaveBeenCalledWith({
        roomName: `classroom-${classroom.id}`,
        participantIdentity: `student:${participantId}`,
      });
    });

    it('blocks a removed student without touching media', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'REMOVED');

      const response = await act(
        classroom.id,
        participantId,
        { action: 'BLOCK', operationId: 'block-1' },
        teacher.cookie,
      ).expect(200);

      expect(response.body).toMatchObject({
        admissionState: 'BLOCKED',
        mediaAccess: 'NONE',
        operationId: 'block-1',
      });
      expect(livekit.revokeParticipant).not.toHaveBeenCalled();
      expect((await rowOf(participantId)).blockedAt).not.toBeNull();
    });

    it('answers a second REMOVE with 409 NOT_ALLOWED', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'ADMITTED');

      await act(
        classroom.id,
        participantId,
        { action: 'REMOVE' },
        teacher.cookie,
      ).expect(200);
      await act(
        classroom.id,
        participantId,
        { action: 'REMOVE' },
        teacher.cookie,
      ).expect(409, { code: 'NOT_ALLOWED' });
      expect(livekit.revokeParticipant).toHaveBeenCalledTimes(1);
    });

    it('lets only one of two simultaneous REMOVE clicks through', async () => {
      // A slow media server widens the window for a race.
      livekit.revokeParticipant.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ status: 'revoked' }), 100),
          ),
      );
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'ADMITTED');

      const responses = await Promise.all(
        [1, 2].map(() =>
          act(
            classroom.id,
            participantId,
            { action: 'REMOVE' },
            teacher.cookie,
          ),
        ),
      );

      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(responses.find((r) => r.status === 409)?.body).toEqual({
        code: 'NOT_ALLOWED',
      });
      expect(livekit.revokeParticipant).toHaveBeenCalledTimes(1);
      expect(await db.classOperation.count({ where: { participantId } })).toBe(
        1,
      );
    });

    it('answers two simultaneous requests with one operationId the same way', async () => {
      livekit.revokeParticipant.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ status: 'revoked' }), 100),
          ),
      );
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'ADMITTED');
      const body = { action: 'BLOCK', operationId: 'block-twice' };

      const responses = await Promise.all(
        [1, 2].map(() =>
          act(classroom.id, participantId, body, teacher.cookie),
        ),
      );

      expect(responses.map((r) => r.status)).toEqual([200, 200]);
      expect(responses[0].body).toMatchObject({
        admissionState: 'BLOCKED',
        operationId: 'block-twice',
      });
      expect((responses[1].body as { blockedAt: string }).blockedAt).toBe(
        (responses[0].body as { blockedAt: string }).blockedAt,
      );
      expect(livekit.revokeParticipant).toHaveBeenCalledTimes(1);
    });

    it('replays a repeated operationId and refuses it for another action', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'ADMITTED');
      const body = { action: 'REMOVE', operationId: 'remove-1' };

      const first = await act(
        classroom.id,
        participantId,
        body,
        teacher.cookie,
      ).expect(200);
      const again = await act(
        classroom.id,
        participantId,
        body,
        teacher.cookie,
      ).expect(200);
      expect(again.body).toEqual(first.body);

      await act(
        classroom.id,
        participantId,
        { action: 'BLOCK', operationId: 'remove-1' },
        teacher.cookie,
      ).expect(409, { code: 'OPERATION_ID_REUSED' });
      expect(livekit.revokeParticipant).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['too long', 'x'.repeat(129)],
      ['blank', '   '],
      ['not a string', 42],
    ])(
      'rejects an operationId that is %s with 400',
      async (_label, operationId) => {
        const classroom = await createClassroom();
        const participantId = await createParticipant(classroom.id, 'ADMITTED');

        await act(
          classroom.id,
          participantId,
          { action: 'REMOVE', operationId },
          teacher.cookie,
        ).expect(400, { code: 'INVALID_REQUEST' });
        expect(await stateOf(participantId)).toBe('ADMITTED');
      },
    );

    it('refuses another teacher with 403 and a participant of another class with 404', async () => {
      const classroom = await createClassroom();
      const other = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'ADMITTED');
      const elsewhere = await createParticipant(other.id, 'ADMITTED');

      await act(
        classroom.id,
        participantId,
        { action: 'REMOVE' },
        otherTeacher.cookie,
      ).expect(403, { code: 'ACCESS_DENIED' });
      await act(
        classroom.id,
        elsewhere,
        { action: 'BLOCK' },
        teacher.cookie,
      ).expect(404, { code: 'NOT_FOUND' });
      expect(await stateOf(participantId)).toBe('ADMITTED');
      expect(await stateOf(elsewhere)).toBe('ADMITTED');
    });

    it('reports UNRESOLVED and keeps the student removed when LiveKit fails', async () => {
      livekit.revokeParticipant.mockResolvedValue({
        status: 'unresolved',
        reason: 'connect ECONNREFUSED',
      });
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id, 'ADMITTED');

      const response = await act(
        classroom.id,
        participantId,
        { action: 'REMOVE', operationId: 'remove-fail' },
        teacher.cookie,
      ).expect(200);

      expect(response.body).toMatchObject({ mediaAccess: 'UNRESOLVED' });
      expect(await stateOf(participantId)).toBe('REMOVED');
      const operation = await db.classOperation.findUniqueOrThrow({
        where: {
          classroomSessionId_operationId: {
            classroomSessionId: classroom.id,
            operationId: 'remove-fail',
          },
        },
      });
      expect(operation).toMatchObject({
        action: 'REMOVE_PARTICIPANT',
        participantId,
        progressState: 'FAILED',
        resultState: 'UNRESOLVED',
      });
    });
  });
});
