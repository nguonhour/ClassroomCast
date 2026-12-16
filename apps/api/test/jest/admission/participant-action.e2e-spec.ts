import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import { ConfigService } from '@nestjs/config';
import { AppModule } from '../../../src/app.module';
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
    }).compile();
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
      ['an unknown action', { action: 'REMOVE' }],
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
});
