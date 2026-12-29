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
describe('GET /api/sessions/:id/participants (HTTP and PostgreSQL, T16.01, T16.02)', () => {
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
    const username = `e2e-directory-${randomUUID()}`;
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

  const list = (classroomSessionId: string, cookie?: string) => {
    const call = request(app.getHttpServer()).get(
      `/api/sessions/${classroomSessionId}/participants`,
    );
    return cookie ? call.set('Cookie', cookie) : call;
  };

  const detail = (
    classroomSessionId: string,
    participantId: string,
    cookie?: string,
  ) => {
    const call = request(app.getHttpServer()).get(
      `/api/sessions/${classroomSessionId}/participants/${participantId}`,
    );
    return cookie ? call.set('Cookie', cookie) : call;
  };

  const SUMMARY_KEYS = [
    'admissionState',
    'admittedAt',
    'blockedAt',
    'connectionState',
    'displayName',
    'lastSeenAt',
    'mediaAccess',
    'participantId',
    'rejectedAt',
    'removedAt',
    'requestedAt',
  ];

  it('returns 401 without a staff cookie', async () => {
    const classroom = await createClassroom();
    await list(classroom.id).expect(401);
  });

  it('returns 403 ACCESS_DENIED for another teacher', async () => {
    const classroom = await createClassroom();
    const response = await list(classroom.id, otherTeacher.cookie).expect(403);
    expect(response.body).toMatchObject({ code: 'ACCESS_DENIED' });
  });

  it('returns 403 ACCESS_DENIED for staff without the teacher role', async () => {
    const classroom = await createClassroom();
    await list(classroom.id, staffWithoutRole.cookie).expect(403);
    await list(classroom.id, networkAdmin.cookie).expect(403);
  });

  it('returns 400 INVALID_REQUEST for a non-UUID id', async () => {
    const response = await list('not-a-uuid', teacher.cookie).expect(400);
    expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('returns 404 NOT_FOUND for an unknown class', async () => {
    const response = await list(randomUUID(), teacher.cookie).expect(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lists every participant of the class, oldest request first, without identityReference', async () => {
    const classroom = await createClassroom();
    const base = Date.now();
    const make = async (admissionState: string, offsetMs: number) => {
      const id = await createParticipant(classroom.id, admissionState);
      await db.participant.update({
        where: { id },
        data: { requestedAt: new Date(base + offsetMs) },
      });
      return id;
    };
    const later = await make('BLOCKED', 2000);
    const first = await make('ADMITTED', 0);
    const middle = await make('PENDING', 1000);

    const response = await list(classroom.id, teacher.cookie).expect(200);
    const { participants } = response.body as {
      participants: Record<string, unknown>[];
    };

    expect(participants.map((p) => p.participantId)).toEqual([
      first,
      middle,
      later,
    ]);
    expect(participants.map((p) => p.admissionState)).toEqual([
      'ADMITTED',
      'PENDING',
      'BLOCKED',
    ]);
    expect(Object.keys(participants[0]).sort()).toEqual(SUMMARY_KEYS);
  });

  describe('search and pages (T21.02, T21.03)', () => {
    type Page = {
      participants: { participantId: string; displayName: string }[];
      total: number;
      nextCursor: string | null;
    };
    const read = async (
      classroomSessionId: string,
      query: Record<string, string | number> = {},
    ) =>
      (await list(classroomSessionId, teacher.cookie).query(query).expect(200))
        .body as Page;
    const names = async (
      classroomSessionId: string,
      query: Record<string, string | number>,
    ) =>
      (await read(classroomSessionId, query)).participants.map(
        (p) => p.displayName,
      );

    /** One guest per entry, all asking at the same moment. */
    async function classWith(...guests: [name: string, state: string][]) {
      const { id } = await createClassroom();
      const requestedAt = new Date();
      for (const [displayName, admissionState] of guests)
        await db.participant.create({
          data: {
            classroomSessionId: id,
            identityReference: randomUUID(),
            displayName,
            admissionState,
            connectionState:
              admissionState === 'ADMITTED' ? 'CONNECTED' : 'DISCONNECTED',
            requestedAt,
          },
        });
      return id;
    }

    it('finds participants by name and state, in this class only', async () => {
      await classWith(['Sok Elsewhere', 'ADMITTED']);
      const id = await classWith(
        ['Sok Dara', 'ADMITTED'],
        ['Chan SOK', 'PENDING'],
        ['ដារា', 'ADMITTED'],
        ['100%', 'REJECTED'],
      );
      expect((await names(id, { q: 'sok' })).sort()).toEqual([
        'Chan SOK',
        'Sok Dara',
      ]);
      expect(await names(id, { q: 'sok', admissionState: 'PENDING' })).toEqual([
        'Chan SOK',
      ]);
      expect(await names(id, { q: 'ដា' })).toEqual(['ដារា']);
      expect(await names(id, { q: '%' })).toEqual(['100%']);
      expect(await read(id, { connectionState: 'CONNECTED' })).toMatchObject({
        total: 2,
        nextCursor: null,
      });
      expect(await names(id, { q: 'nobody' })).toEqual([]);
    });

    it('returns every participant once across pages', async () => {
      const id = await classWith(
        ...Array.from({ length: 5 }, (_, i): [string, string] => [
          `Guest ${i}`,
          'PENDING',
        ]),
      );
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Page = await read(id, {
          limit: 2,
          ...(cursor && { cursor }),
        });
        expect(page.total).toBe(5);
        seen.push(...page.participants.map((p) => p.participantId));
        cursor = page.nextCursor;
      } while (cursor && seen.length < 10);
      expect(seen).toHaveLength(5);
      expect(new Set(seen).size).toBe(5);
    });

    it('skips nobody when the last guest of a page leaves the filter', async () => {
      const id = await classWith(
        ['A', 'PENDING'],
        ['B', 'PENDING'],
        ['C', 'PENDING'],
      );
      const query = { admissionState: 'PENDING', limit: 1 };
      const first = await read(id, query);
      await db.participant.update({
        where: { id: first.nextCursor! },
        data: { admissionState: 'ADMITTED' },
      });
      const second = await read(id, { ...query, cursor: first.nextCursor! });
      const third = await read(id, { ...query, cursor: second.nextCursor! });
      expect(
        [first, second, third]
          .flatMap((page) => page.participants.map((p) => p.displayName))
          .sort(),
      ).toEqual(['A', 'B', 'C']);
      expect(third.nextCursor).toBeNull();
    });

    it('refuses invalid search values', async () => {
      const { id } = await createClassroom();
      for (const query of [
        'limit=0',
        'limit=101',
        'cursor=x',
        'admissionState=NOPE',
        'connectionState=NOPE',
      ]) {
        const response = await request(app.getHttpServer())
          .get(`/api/sessions/${id}/participants?${query}`)
          .set('Cookie', teacher.cookie)
          .expect(400);
        expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
      }
    });
  });

  it('returns one participant to the owning teacher', async () => {
    const classroom = await createClassroom();
    const participantId = await createParticipant(classroom.id, 'ADMITTED');

    const response = await detail(
      classroom.id,
      participantId,
      teacher.cookie,
    ).expect(200);

    expect(Object.keys(response.body as object).sort()).toEqual(SUMMARY_KEYS);
    expect(response.body).toMatchObject({
      participantId,
      admissionState: 'ADMITTED',
    });
  });

  it('shows an unresolved removal as mediaAccess UNRESOLVED', async () => {
    const classroom = await createClassroom();
    const participantId = await createParticipant(classroom.id, 'REMOVED');
    await db.classOperation.create({
      data: {
        classroomSessionId: classroom.id,
        participantId,
        operationId: `op-${randomUUID()}`,
        action: 'REMOVE_PARTICIPANT',
        progressState: 'FAILED',
        resultState: 'UNRESOLVED',
        startedAt: new Date(),
      },
    });

    const response = await detail(
      classroom.id,
      participantId,
      teacher.cookie,
    ).expect(200);

    expect(response.body).toMatchObject({ mediaAccess: 'UNRESOLVED' });
  });

  it('detail returns 404 for a participant of another class', async () => {
    const classroom = await createClassroom();
    const other = await createClassroom();
    const participantId = await createParticipant(other.id, 'ADMITTED');

    const response = await detail(
      classroom.id,
      participantId,
      teacher.cookie,
    ).expect(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });
});
