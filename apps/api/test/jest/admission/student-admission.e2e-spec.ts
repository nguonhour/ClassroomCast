import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type {
  AdmissionStatusResponse,
  JoinResponse,
  ParticipantSessionResponse,
} from '@classroomcast/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { participantReference } from '../../../src/modules/participants/participant-credential';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { RedisService } from '../../../src/common/database/redis.service';
import { ParticipantSessionService } from '../../../src/modules/participants/participant-session.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { trustProxySetting } from '../../../src/common/http/trust-proxy';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('Student admission over HTTP (PostgreSQL and Redis, T13.46–T13.51)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;
  let webOrigin: string;

  const server = () => app.getHttpServer();

  const createClassroom = (
    options: Omit<
      Parameters<ClassroomFixtures['createClassroom']>[0],
      'teacherId' | 'issuedAt'
    > = {},
  ) =>
    fixtures.createClassroom({ teacherId, issuedAt: new Date(), ...options });

  /** The value of one Set-Cookie, and its full header line. */
  function cookieFrom(response: request.Response, name: string) {
    const line = (response.get('Set-Cookie') ?? []).find((value) =>
      value.startsWith(`${name}=`),
    );
    if (!line) return undefined;
    const pair = line.split(';')[0];
    return { pair, value: pair.slice(name.length + 1), line };
  }

  const join = (
    code: string,
    displayName: string,
    cookie?: string,
    requestKey?: string,
  ) => {
    const call = request(server())
      .post('/api/sessions/join')
      .set('Origin', webOrigin)
      .send({ code, displayName, ...(requestKey ? { requestKey } : {}) });
    return cookie ? call.set('Cookie', cookie) : call;
  };

  /** Joins from a new browser and returns its pending cookie. */
  async function newStudent(code: string, displayName = 'Sokha Chan') {
    const response = await join(code, displayName).expect(200);
    const pending = cookieFrom(response, 'student_pending')!;
    return {
      cookie: pending.pair,
      credential: pending.value,
      participantId: (response.body as JoinResponse).participantId,
    };
  }

  const setState = (participantId: string, admissionState: string) =>
    db.participant.update({
      where: { id: participantId },
      data: {
        admissionState,
        ...(admissionState === 'ADMITTED' ? { admittedAt: new Date() } : {}),
      },
    });

  const rowsIn = (classroomSessionId: string) =>
    db.participant.findMany({ where: { classroomSessionId } });

  const status = (classroomSessionId: string, cookie?: string) => {
    const call = request(server()).get(
      `/api/sessions/${classroomSessionId}/admission`,
    );
    return cookie ? call.set('Cookie', cookie) : call;
  };

  const exchange = (classroomSessionId: string, cookie?: string) => {
    const call = request(server())
      .post(`/api/sessions/${classroomSessionId}/participant-session`)
      .set('Origin', webOrigin);
    return cookie ? call.set('Cookie', cookie) : call;
  };

  /** A route behind AdmittedParticipantGuard that only reads the database. */
  const streamStatus = (classroomSessionId: string, cookie?: string) => {
    const call = request(server()).get(
      `/api/sessions/${classroomSessionId}/stream/status`,
    );
    return cookie ? call.set('Cookie', cookie) : call;
  };

  /** An admitted student and their participant session cookie. */
  async function admittedSession(classroomSessionId: string, code: string) {
    const student = await newStudent(code);
    await setState(student.participantId, 'ADMITTED');
    const response = await exchange(classroomSessionId, student.cookie).expect(
      200,
    );
    return {
      ...student,
      session: cookieFrom(response, 'student_session')!.pair,
    };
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
    teacherId = await fixtures.createTeacher();
  });

  afterAll(async () => {
    try {
      await fixtures?.cleanup();
    } finally {
      await app?.close();
    }
  });

  // Isolate the real Redis counters from local users and other test runs.
  // Existing concurrency tests submit up to 80 requests from one loopback IP.
  let limit: number;
  let windowSeconds: number;
  beforeEach(() => {
    limit = 1000;
    windowSeconds = 10;
    const prefix = randomUUID();
    const redis = app.get(RedisService);
    const reserve = redis.admissionRetryAfter.bind(redis);
    jest
      .spyOn(redis, 'admissionRetryAfter')
      .mockImplementation((ip) =>
        reserve(prefix + ':' + ip, limit, windowSeconds),
      );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('admission throttling (T13.50)', () => {
    it('counts bad codes and malformed requests before a valid join, ignoring forwarded IPs', async () => {
      const classroom = await createClassroom();
      limit = 2;
      await join('bad', 'Guest').expect(404);
      await request(server())
        .post('/api/sessions/join')
        .set('Origin', webOrigin)
        .send({})
        .expect(400);
      const response = await join(
        classroom.code,
        'Guest',
        undefined,
        randomUUID(),
      )
        .set('X-Forwarded-For', '192.0.2.1')
        .expect(429, { code: 'RATE_LIMITED' });
      expect(Number(response.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(
        windowSeconds,
      );
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(await rowsIn(classroom.id)).toHaveLength(0);
    });

    it('limits each forwarded client separately only behind a trusted loopback proxy', async () => {
      // TRUST_PROXY=loopback, as main.ts applies it. supertest connects from
      // loopback, so it stands in for the development Nginx.
      const express = app.getHttpAdapter().getInstance() as {
        set(name: string, value: unknown): void;
      };
      const reserve = jest.spyOn(app.get(RedisService), 'admissionRetryAfter');
      limit = 1;
      express.set('trust proxy', trustProxySetting('loopback'));
      try {
        await join('bad', 'Guest')
          .set('X-Forwarded-For', '192.0.2.10')
          .expect(404);
        await join('bad', 'Guest')
          .set('X-Forwarded-For', '192.0.2.10')
          .expect(429, { code: 'RATE_LIMITED' });
        // Another device behind the same proxy keeps its own allowance.
        await join('bad', 'Guest')
          .set('X-Forwarded-For', '192.0.2.11')
          .expect(404);
        expect(reserve.mock.calls.map(([ip]) => ip)).toEqual([
          '192.0.2.10',
          '192.0.2.10',
          '192.0.2.11',
        ]);
      } finally {
        express.set('trust proxy', trustProxySetting(undefined));
      }
    });

    it('keeps the allowance for another source address independent', async () => {
      const redis = app.get(RedisService);
      limit = 1;
      expect(
        await redis.admissionRetryAfter('192.0.2.1', limit, windowSeconds),
      ).toBe(0);
      expect(
        await redis.admissionRetryAfter('192.0.2.1', limit, windowSeconds),
      ).toBeGreaterThan(0);
      expect(
        await redis.admissionRetryAfter('192.0.2.2', limit, windowSeconds),
      ).toBe(0);
    });

    it('reserves attempts atomically, allows polling and resets after the window', async () => {
      const classroom = await createClassroom();
      limit = 1;
      windowSeconds = 1;
      const results = await Promise.all([
        join(classroom.code, 'First'),
        join(classroom.code, 'Second'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
      const pending = cookieFrom(
        results.find((r) => r.status === 200)!,
        'student_pending',
      )!;
      await status(classroom.id, pending.pair).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await join(classroom.code, 'Again', pending.pair).expect(200);
      expect(await rowsIn(classroom.id)).toHaveLength(1);
    });
  });

  it('isolates pending and admitted credentials across two occupied classrooms (T13.51)', async () => {
    const a = await createClassroom();
    const b = await createClassroom();
    const alice = await admittedSession(a.id, a.code);
    const bob = await admittedSession(b.id, b.code);
    const before = await rowsIn(b.id);
    await status(b.id, alice.cookie).expect(404, { code: 'NOT_FOUND' });
    const denied = await exchange(b.id, alice.cookie).expect(404, {
      code: 'NOT_FOUND',
    });
    expect(denied.headers['set-cookie']).toBeUndefined();
    for (const route of [
      'media-token/subscribe',
      'stream/connect',
      'stream/disconnect',
    ]) {
      await request(server())
        .post('/api/sessions/' + b.id + '/' + route)
        .set('Origin', webOrigin)
        .set('Cookie', alice.session)
        .send({ participantId: bob.participantId })
        .expect(403);
    }
    // Even a valid signature with a matching participant cannot override the signed class.
    const mismatched = app.get(ParticipantSessionService).issue({
      participantId: bob.participantId,
      classroomSessionId: a.id,
    });
    await streamStatus(b.id, 'student_session=' + mismatched.token).expect(403);
    expect(await rowsIn(b.id)).toEqual(before);
    await streamStatus(b.id, bob.session).expect(200);
    await streamStatus(a.id, alice.session).expect(200);
  });

  describe('pending credential (T13.46)', () => {
    it('rejects cross-origin and missing-origin join submissions', async () => {
      const classroom = await createClassroom();
      const body = { code: classroom.code, displayName: 'Sokha Chan' };

      await request(server())
        .post('/api/sessions/join')
        .set('Origin', 'https://other.invalid')
        .send(body)
        .expect(403, { code: 'ACCESS_DENIED' });
      await request(server())
        .post('/api/sessions/join')
        .send(body)
        .expect(403, { code: 'ACCESS_DENIED' });

      await expect(rowsIn(classroom.id)).resolves.toHaveLength(0);
    });

    it('saves a waiting student and gives the browser an HttpOnly credential', async () => {
      const classroom = await createClassroom();

      const response = await join(classroom.code, '  Sokha Chan ').expect(200);

      expect(response.body).toEqual({
        participantId: expect.any(String),
        classroomSessionId: classroom.id,
        admissionState: 'PENDING',
        classState: 'OPEN',
        requestedAt: expect.any(String),
      });
      expect(response.get('Cache-Control')).toBe('no-store');
      const pending = cookieFrom(response, 'student_pending')!;
      expect(pending.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(pending.line).toMatch(/; Path=\/api\/sessions(;|$)/);
      expect(pending.line).toMatch(/; HttpOnly(;|$)/);
      expect(pending.line).toMatch(/; Secure(;|$)/);
      expect(pending.line).toMatch(/; SameSite=Strict(;|$)/);
      expect(pending.line).not.toMatch(/Expires=|Max-Age=/);
    });

    it('stores only a classroom-scoped digest of the credential', async () => {
      const classroom = await createClassroom();

      const student = await newStudent(classroom.code);

      const row = await db.participant.findUniqueOrThrow({
        where: { id: student.participantId },
      });
      expect(row.identityReference).not.toContain(student.credential);
      expect(row.identityReference).toBe(
        participantReference(student.credential, classroom.id),
      );
      expect(participantReference(student.credential, randomUUID())).not.toBe(
        row.identityReference,
      );
    });

    it('says when the class has not started yet', async () => {
      const classroom = await createClassroom({ state: 'CREATED' });

      const response = await join(classroom.code, 'Sokha Chan').expect(200);

      expect(response.body).toMatchObject({
        admissionState: 'PENDING',
        classState: 'NOT_STARTED',
      });
    });

    it('admits straight away in an automatic-admission class', async () => {
      const classroom = await createClassroom({ admissionMode: 'AUTO' });

      const response = await join(classroom.code, 'Sokha Chan').expect(200);

      expect(response.body).toEqual({
        participantId: expect.any(String),
        classroomSessionId: classroom.id,
        admissionState: 'ADMITTED',
        classState: 'OPEN',
        admittedAt: expect.any(String),
      });
      expect(cookieFrom(response, 'student_pending')).toBeDefined();
    });

    it('treats a malformed credential as a new browser', async () => {
      const classroom = await createClassroom();

      const response = await join(
        classroom.code,
        'Sokha Chan',
        'student_pending=not-a-credential',
      ).expect(200);

      expect(cookieFrom(response, 'student_pending')!.value).toMatch(
        /^[A-Za-z0-9_-]{43}$/,
      );
    });

    it.each([
      ['no body', undefined],
      ['no code', { displayName: 'Sokha Chan' }],
      ['a name that is not text', { code: 'K7Q-42M', displayName: 7 }],
    ])('refuses a request with %s', async (_, body) => {
      const response = await request(server())
        .post('/api/sessions/join')
        .set('Origin', webOrigin)
        .send(body as object)
        .expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
    });

    it.each([
      ['INVALID_NAME', 400, { state: 'OPEN' }, 'A'],
      ['CLASS_ENDED', 409, { state: 'ENDED' }, 'Sokha Chan'],
    ])(
      'answers %s and sets no credential',
      async (code, httpStatus, options, displayName) => {
        const classroom = await createClassroom(options);

        const response = await join(classroom.code, displayName).expect(
          httpStatus,
        );

        expect(response.body).toMatchObject({ code });
        expect(cookieFrom(response, 'student_pending')).toBeUndefined();
        await expect(rowsIn(classroom.id)).resolves.toHaveLength(0);
      },
    );

    it('answers CODE_NOT_FOUND for a code no class uses', async () => {
      const response = await join('K7Q-42M', 'Sokha Chan').expect(404);
      expect(response.body).toMatchObject({ code: 'CODE_NOT_FOUND' });
    });
  });

  describe('duplicate requests (T13.49)', () => {
    it('returns the same waiting student when the browser asks again', async () => {
      const classroom = await createClassroom();
      const student = await newStudent(classroom.code, 'Sokha');
      const first = await db.participant.findUniqueOrThrow({
        where: { id: student.participantId },
      });

      const again = await join(
        classroom.code,
        'Sokha Chan',
        student.cookie,
      ).expect(200);

      expect(again.body).toMatchObject({
        participantId: student.participantId,
        admissionState: 'PENDING',
        requestedAt: first.requestedAt.toISOString(),
      });
      expect(cookieFrom(again, 'student_pending')!.value).toBe(
        student.credential,
      );
      const rows = await rowsIn(classroom.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].displayName).toBe('Sokha Chan');
    });

    it('adds one row when the browser sends its first request ten times at once', async () => {
      // A browser that already holds a credential from another class, so
      // every copy carries the same one. Repeated over eight classes.
      const earlier = await createClassroom();
      const student = await newStudent(earlier.code);
      const classrooms = await Promise.all(
        Array.from({ length: 8 }, () => createClassroom()),
      );

      const responses = await Promise.all(
        classrooms.flatMap((classroom) =>
          Array.from({ length: 10 }, () =>
            join(classroom.code, 'Sokha Chan', student.cookie),
          ),
        ),
      );

      expect(responses.every((r) => r.status === 200)).toBe(true);
      for (const classroom of classrooms) {
        await expect(rowsIn(classroom.id)).resolves.toHaveLength(1);
      }
    });

    it('keeps two browsers apart', async () => {
      const classroom = await createClassroom();

      const first = await newStudent(classroom.code, 'Sokha Chan');
      const second = await newStudent(classroom.code, 'Sokha Chan');

      expect(second.participantId).not.toBe(first.participantId);
      await expect(rowsIn(classroom.id)).resolves.toHaveLength(2);
    });

    it('gives the same browser its own row in each class', async () => {
      const first = await createClassroom();
      const second = await createClassroom();
      const student = await newStudent(first.code);

      const other = await join(
        second.code,
        'Sokha Chan',
        student.cookie,
      ).expect(200);

      expect((other.body as JoinResponse).participantId).not.toBe(
        student.participantId,
      );
      await expect(rowsIn(second.id)).resolves.toHaveLength(1);
    });

    it.each(['REJECTED', 'REMOVED'])(
      'puts a %s student back in the waiting list on the same row',
      async (state) => {
        const classroom = await createClassroom();
        const student = await newStudent(classroom.code);
        await setState(student.participantId, state);

        const again = await join(
          classroom.code,
          'Sokha Chan',
          student.cookie,
        ).expect(200);

        expect(again.body).toMatchObject({
          participantId: student.participantId,
          admissionState: 'PENDING',
        });
        const rows = await rowsIn(classroom.id);
        expect(rows).toHaveLength(1);
        expect(rows[0].admissionState).toBe('PENDING');
      },
    );

    it('refuses a blocked browser and adds nothing', async () => {
      const classroom = await createClassroom();
      const student = await newStudent(classroom.code);
      await setState(student.participantId, 'BLOCKED');

      const again = await join(
        classroom.code,
        'Sokha Chan',
        student.cookie,
      ).expect(409);

      expect(again.body).toMatchObject({ code: 'BLOCKED' });
      const rows = await rowsIn(classroom.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].admissionState).toBe('BLOCKED');
    });

    it('keeps an admitted student in their seat in a full class', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      const student = await newStudent(classroom.code);
      await setState(student.participantId, 'ADMITTED');

      const again = await join(
        classroom.code,
        'Sokha Chan',
        student.cookie,
      ).expect(200);

      expect(again.body).toMatchObject({
        participantId: student.participantId,
        admissionState: 'ADMITTED',
        admittedAt: expect.any(String),
      });
      await expect(rowsIn(classroom.id)).resolves.toHaveLength(1);
      const stranger = await join(classroom.code, 'Dara Kim').expect(409);
      expect(stranger.body).toMatchObject({ code: 'CLASS_FULL' });
    });

    const admittedIn = async (classroomSessionId: string) =>
      (await rowsIn(classroomSessionId)).filter(
        (row) => row.admissionState === 'ADMITTED',
      ).length;

    it('takes no extra seat when an admitted browser retries', async () => {
      const classroom = await createClassroom({
        admissionMode: 'AUTO',
        capacity: 2,
      });
      const student = await newStudent(classroom.code);

      const retries = await Promise.all(
        Array.from({ length: 10 }, () =>
          join(classroom.code, 'Sokha Chan', student.cookie),
        ),
      );

      expect(
        retries.every(
          (r) =>
            r.status === 200 &&
            (r.body as JoinResponse).participantId === student.participantId,
        ),
      ).toBe(true);
      await expect(rowsIn(classroom.id)).resolves.toHaveLength(1);
      await expect(admittedIn(classroom.id)).resolves.toBe(1);
      // The second seat is still free for someone else.
      const other = await join(classroom.code, 'Dara Kim').expect(200);
      expect(other.body).toMatchObject({ admissionState: 'ADMITTED' });
    });

    it('takes one seat when a first request arrives ten times at once', async () => {
      // A browser holding a credential from another class, so every copy
      // carries the same one. Repeated over eight automatic classes.
      const earlier = await createClassroom();
      const student = await newStudent(earlier.code);
      const classrooms = await Promise.all(
        Array.from({ length: 8 }, () =>
          createClassroom({ admissionMode: 'AUTO', capacity: 3 }),
        ),
      );

      const responses = await Promise.all(
        classrooms.flatMap((classroom) =>
          Array.from({ length: 10 }, () =>
            join(classroom.code, 'Sokha Chan', student.cookie),
          ),
        ),
      );

      expect(responses.every((r) => r.status === 200)).toBe(true);
      for (const classroom of classrooms) {
        await expect(rowsIn(classroom.id)).resolves.toHaveLength(1);
        await expect(admittedIn(classroom.id)).resolves.toBe(1);
      }
    });
  });

  // The first join reaches the server and is saved, but the browser never
  // gets the response or its cookie (Wi-Fi drops), so the retry carries no
  // credential. The browser made a request key before the first submit and
  // sends the same one again.
  describe('retry after a lost first response (T13.49)', () => {
    const admittedIn = async (classroomSessionId: string) =>
      (await rowsIn(classroomSessionId)).filter(
        (row) => row.admissionState === 'ADMITTED',
      ).length;

    it('shows the teacher one waiting student in a manual class', async () => {
      const classroom = await createClassroom({ admissionMode: 'MANUAL' });
      const requestKey = randomUUID();

      const lost = await join(
        classroom.code,
        'Dara Kim',
        undefined,
        requestKey,
      ).expect(200);
      const retry = await join(
        classroom.code,
        'Dara Kim',
        undefined,
        requestKey,
      ).expect(200);

      expect(retry.body).toMatchObject({
        participantId: (lost.body as JoinResponse).participantId,
        admissionState: 'PENDING',
        requestedAt: (lost.body as { requestedAt: string }).requestedAt,
      });
      // Either response's cookie works: they carry the same credential.
      expect(cookieFrom(retry, 'student_pending')!.value).toBe(
        cookieFrom(lost, 'student_pending')!.value,
      );
      const rows = await rowsIn(classroom.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].admissionState).toBe('PENDING');
    });

    it('uses one seat in an automatic class', async () => {
      const classroom = await createClassroom({
        admissionMode: 'AUTO',
        capacity: 2,
      });
      const requestKey = randomUUID();

      const lost = await join(
        classroom.code,
        'Dara Kim',
        undefined,
        requestKey,
      ).expect(200);
      const retry = await join(
        classroom.code,
        'Dara Kim',
        undefined,
        requestKey,
      ).expect(200);

      expect(retry.body).toMatchObject({
        participantId: (lost.body as JoinResponse).participantId,
        admissionState: 'ADMITTED',
      });
      await expect(rowsIn(classroom.id)).resolves.toHaveLength(1);
      await expect(admittedIn(classroom.id)).resolves.toBe(1);
      // The second seat is still free for someone else.
      const other = await join(classroom.code, 'Sokha Chan').expect(200);
      expect(other.body).toMatchObject({ admissionState: 'ADMITTED' });
    });

    it('lets the cookie from the retry open the admitted session', async () => {
      const classroom = await createClassroom({ admissionMode: 'AUTO' });
      const requestKey = randomUUID();
      await join(classroom.code, 'Dara Kim', undefined, requestKey).expect(200);

      const retry = await join(
        classroom.code,
        'Dara Kim',
        undefined,
        requestKey,
      ).expect(200);

      await exchange(
        classroom.id,
        cookieFrom(retry, 'student_pending')!.pair,
      ).expect(200);
    });

    it.each(['MANUAL', 'AUTO'])(
      'adds one row and uses at most one seat when ten retries arrive at once (%s)',
      async (admissionMode) => {
        const classrooms = await Promise.all(
          Array.from({ length: 8 }, () =>
            createClassroom({ admissionMode, capacity: 3 }),
          ),
        );

        const responses = await Promise.all(
          classrooms.flatMap((classroom) => {
            const requestKey = randomUUID();
            return Array.from({ length: 10 }, () =>
              join(classroom.code, 'Dara Kim', undefined, requestKey),
            );
          }),
        );

        expect(responses.every((r) => r.status === 200)).toBe(true);
        for (const classroom of classrooms) {
          await expect(rowsIn(classroom.id)).resolves.toHaveLength(1);
          await expect(admittedIn(classroom.id)).resolves.toBe(
            admissionMode === 'AUTO' ? 1 : 0,
          );
        }
      },
    );

    it('keeps two browsers with different request keys apart', async () => {
      const classroom = await createClassroom();

      const first = await join(
        classroom.code,
        'Dara Kim',
        undefined,
        randomUUID(),
      ).expect(200);
      const second = await join(
        classroom.code,
        'Dara Kim',
        undefined,
        randomUUID(),
      ).expect(200);

      expect((second.body as JoinResponse).participantId).not.toBe(
        (first.body as JoinResponse).participantId,
      );
      await expect(rowsIn(classroom.id)).resolves.toHaveLength(2);
    });

    it('follows the cookie when the browser sends both', async () => {
      const classroom = await createClassroom();
      const student = await newStudent(classroom.code);

      const again = await join(
        classroom.code,
        'Sokha Chan',
        student.cookie,
        randomUUID(),
      ).expect(200);

      expect(again.body).toMatchObject({
        participantId: student.participantId,
      });
      await expect(rowsIn(classroom.id)).resolves.toHaveLength(1);
    });

    it.each(['not-a-uuid', '', 42])(
      'refuses a malformed request key (%p) and saves nothing',
      async (requestKey) => {
        const classroom = await createClassroom();

        const response = await request(server())
          .post('/api/sessions/join')
          .set('Origin', webOrigin)
          .send({ code: classroom.code, displayName: 'Dara Kim', requestKey })
          .expect(400);

        expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
        await expect(rowsIn(classroom.id)).resolves.toHaveLength(0);
      },
    );

    it('cannot recognise a retry that has no request key', async () => {
      // Without a key or a cookie the server cannot tell a retry from a
      // second student, so the frontend must always send one.
      const classroom = await createClassroom();

      await join(classroom.code, 'Dara Kim').expect(200);
      await join(classroom.code, 'Dara Kim').expect(200);

      await expect(rowsIn(classroom.id)).resolves.toHaveLength(2);
    });
  });

  describe('admission status (T13.48)', () => {
    it("returns this browser's own state", async () => {
      const classroom = await createClassroom();
      const student = await newStudent(classroom.code);

      const response = await status(classroom.id, student.cookie).expect(200);

      expect(response.body).toEqual({
        participantId: student.participantId,
        admissionState: 'PENDING',
        classState: 'OPEN',
        requestedAt: expect.any(String),
        admittedAt: null,
      });
      expect(response.get('Cache-Control')).toBe('no-store');
    });

    it.each(['ADMITTED', 'REJECTED', 'REMOVED', 'BLOCKED'])(
      'follows the teacher: %s',
      async (state) => {
        const classroom = await createClassroom();
        const student = await newStudent(classroom.code);
        await setState(student.participantId, state);

        const response = await status(classroom.id, student.cookie).expect(200);

        expect((response.body as AdmissionStatusResponse).admissionState).toBe(
          state,
        );
      },
    );

    it('says when the class has ended', async () => {
      const classroom = await createClassroom();
      const student = await newStudent(classroom.code);
      await db.classroomSession.update({
        where: { id: classroom.id },
        data: { classroomState: 'ENDED' },
      });

      const response = await status(classroom.id, student.cookie).expect(200);

      expect(response.body).toMatchObject({
        admissionState: 'PENDING',
        classState: 'ENDED',
      });
    });

    it('refuses a request without a credential', async () => {
      const classroom = await createClassroom();

      const response = await status(classroom.id).expect(401);
      expect(response.body).toMatchObject({ code: 'CREDENTIAL_REQUIRED' });
    });

    it('answers NOT_FOUND for a class this browser never asked to join', async () => {
      const asked = await createClassroom();
      const other = await createClassroom();
      const student = await newStudent(asked.code);
      await newStudent(other.code);

      const response = await status(other.id, student.cookie).expect(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    });

    it('refuses a class id that is not a UUID', async () => {
      const response = await status('not-a-uuid', 'x=y').expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
    });
  });

  describe('admitted session exchange (T13.47)', () => {
    it('gives an admitted student a short-lived session cookie', async () => {
      const classroom = await createClassroom();
      const student = await newStudent(classroom.code);
      await setState(student.participantId, 'ADMITTED');

      const response = await exchange(classroom.id, student.cookie).expect(200);

      expect(response.body).toEqual({
        participantId: student.participantId,
        classroomSessionId: classroom.id,
        expiresAt: expect.any(String),
      });
      const minutes =
        (new Date(
          (response.body as ParticipantSessionResponse).expiresAt,
        ).getTime() -
          Date.now()) /
        60_000;
      expect(minutes).toBeGreaterThan(14);
      expect(minutes).toBeLessThanOrEqual(15);
      const session = cookieFrom(response, 'student_session')!;
      expect(session.line).toMatch(/; Path=\/api\/sessions(;|$)/);
      expect(session.line).toMatch(/; HttpOnly(;|$)/);
      expect(session.line).toMatch(/; SameSite=Strict(;|$)/);
      expect(session.line).toMatch(/; Expires=/);
    });

    it.each(['PENDING', 'REJECTED', 'REMOVED', 'BLOCKED'])(
      'refuses a %s student',
      async (state) => {
        const classroom = await createClassroom();
        const student = await newStudent(classroom.code);
        await setState(student.participantId, state);

        const response = await exchange(classroom.id, student.cookie).expect(
          409,
        );

        expect(response.body).toMatchObject({ code: 'NOT_ADMITTED' });
        expect(cookieFrom(response, 'student_session')?.value).toBeFalsy();
      },
    );

    it('refuses without a credential, and for another class', async () => {
      const classroom = await createClassroom();
      const other = await createClassroom();
      const student = await newStudent(classroom.code);
      await setState(student.participantId, 'ADMITTED');

      await exchange(classroom.id).expect(401);
      await exchange(other.id, student.cookie).expect(404);
    });

    it('lets the session through the student media guard', async () => {
      const classroom = await createClassroom();
      const student = await admittedSession(classroom.id, classroom.code);

      await streamStatus(classroom.id, student.session).expect(200);
    });

    it('does not let the pending credential through the media guard', async () => {
      const classroom = await createClassroom();
      const student = await newStudent(classroom.code);
      await setState(student.participantId, 'ADMITTED');

      await streamStatus(classroom.id, student.cookie).expect(401);
    });

    it('stops working once the student is removed', async () => {
      const classroom = await createClassroom();
      const student = await admittedSession(classroom.id, classroom.code);
      await setState(student.participantId, 'REMOVED');

      await streamStatus(classroom.id, student.session).expect(403);
      await exchange(classroom.id, student.cookie).expect(409);
    });

    it('does not open another class', async () => {
      const classroom = await createClassroom();
      const other = await createClassroom();
      const student = await admittedSession(classroom.id, classroom.code);

      await streamStatus(other.id, student.session).expect(403);
    });

    it('refuses a forged or tampered session', async () => {
      const classroom = await createClassroom();
      const student = await admittedSession(classroom.id, classroom.code);
      const [header, payload] = student.session
        .slice('student_session='.length)
        .split('.');

      await streamStatus(
        classroom.id,
        `student_session=${header}.${payload}.forged`,
      ).expect(401);
    });

    it('is not accepted as a staff session', async () => {
      const classroom = await createClassroom();
      const student = await admittedSession(classroom.id, classroom.code);
      const token = student.session.slice('student_session='.length);

      await request(server())
        .get('/api/auth/me')
        .set('Cookie', `staff_access=${token}`)
        .expect(401);
    });
  });
});
