import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  AttendanceResponse,
  AttendanceSummary,
  JoinResponse,
  RosterEntry,
  StudentAttendance,
} from '@classroomcast/shared';
import { io } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { RedisService } from '../../../src/common/database/redis.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

const MINUTE = 60_000;
const REASON = 'Arrived with a\nbroken laptop';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('/api/sessions/:id/attendance (HTTP and PostgreSQL, T16.25–T16.29, T16.37, T16.38, T17.01)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let webOrigin: string;
  let fixtures: ClassroomFixtures;
  const staffIds: string[] = [];
  type Staff = { id: string; cookie: string };
  let teacher: Staff;
  let otherTeacher: Staff;
  let networkAdmin: Staff;

  async function signIn(code: 'TCH' | 'NET'): Promise<Staff> {
    const username = `e2e-attendance-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Attendance test staff',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
    const role = await db.role.upsert({
      where: { code },
      update: {},
      create: { code, name: code, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: user.id, roleId: role.id, assignedBy: user.id },
    });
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

  /** A signed-in request from the web app; the owning teacher by default. */
  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    cookie = teacher.cookie,
  ) =>
    request(app.getHttpServer())
      [method](`/api/sessions/${path}`)
      .set('Cookie', cookie)
      .set('Origin', webOrigin);

  /** An open class that started `minutesAgo`, with these expected students. */
  async function openClass(
    students: [name: string, reference?: string][],
    options: { minutesAgo?: number; admissionMode?: string } = {},
  ) {
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      issuedAt: new Date(),
      admissionMode: options.admissionMode,
    });
    const openedAt = new Date(Date.now() - (options.minutesAgo ?? 30) * MINUTE);
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { openedAt },
    });
    const entries: Record<string, string> = {};
    for (const [name, studentReference] of students) {
      const added = await call('post', `${classroom.id}/roster`)
        .send({ name, studentReference })
        .expect(201);
      entries[name] = (added.body as RosterEntry).rosterEntryId;
    }
    return { ...classroom, openedAt, entries };
  }

  type OpenClass = Awaited<ReturnType<typeof openClass>>;

  /** A guest who asked `minutes` after the start and still waits. */
  async function ask(
    room: OpenClass,
    displayName: string,
    minutes: number,
    studentReference?: string,
  ) {
    const guest = await db.participant.create({
      data: {
        classroomSessionId: room.id,
        identityReference: randomUUID(),
        displayName,
        studentReference,
        admissionState: 'PENDING',
        connectionState: 'DISCONNECTED',
        requestedAt: new Date(room.openedAt.getTime() + minutes * MINUTE),
      },
    });
    return guest.id;
  }

  const act = (room: OpenClass, participantId: string, action: string) =>
    call('post', `${room.id}/participants/${participantId}/actions`)
      .send({ action })
      .expect(200);

  async function letIn(...args: Parameters<typeof ask>) {
    const id = await ask(...args);
    await act(args[0], id, 'APPROVE');
    return id;
  }

  const end = (room: OpenClass) =>
    db.classroomSession.update({
      where: { id: room.id },
      data: { classroomState: 'ENDED', endedAt: new Date() },
    });

  const attendance = async (room: OpenClass) =>
    (await call('get', `${room.id}/attendance`).expect(200))
      .body as AttendanceResponse;

  /** `{ name: status }` of the class. */
  const statuses = async (room: OpenClass) =>
    Object.fromEntries(
      (await attendance(room)).students.map((s) => [s.name, s.status]),
    );

  const finalise = (room: OpenClass) =>
    call('post', `${room.id}/attendance/finalise`);

  const match = (room: OpenClass, name: string, participantId: string) =>
    call('post', `${room.id}/attendance/${room.entries[name]}/match`).send({
      participantId,
    });

  const correct = (
    room: OpenClass,
    name: string,
    status: string,
    reason = REASON,
  ) =>
    call('put', `${room.id}/attendance/${room.entries[name]}/correction`).send({
      status,
      reason,
    });

  const audits = (room: OpenClass, action: string) =>
    db.auditEvent.count({
      where: { classroomSessionId: room.id, actorUserId: teacher.id, action },
    });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    db = app.get(PrismaService);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    // Its own join limit, not the one every test on this computer shares.
    const redis = app.get(RedisService);
    const reserve = redis.admissionRetryAfter.bind(redis);
    const ownIp = `e2e-attendance-${randomUUID()}`;
    jest
      .spyOn(redis, 'admissionRetryAfter')
      .mockImplementation((_ip, ...rest) => reserve(ownIp, ...rest));
    teacher = await signIn('TCH');
    otherTeacher = await signIn('TCH');
    networkAdmin = await signIn('NET');
  });

  afterAll(async () => {
    try {
      const classroomSession = { teacherId: { in: staffIds } };
      await db.attendanceRecord.deleteMany({ where: { classroomSession } });
      await db.expectedRosterEntry.deleteMany({ where: { classroomSession } });
      await db.auditEvent.deleteMany({ where: { classroomSession } });
      await db.classOperation.deleteMany({ where: { classroomSession } });
      await db.participant.deleteMany({ where: { classroomSession } });
      await db.classroomSession.deleteMany({ where: classroomSession });
      await fixtures?.cleanup();
      await db.userRole.deleteMany({ where: { userId: { in: staffIds } } });
      await db.authSessionToken.deleteMany({
        where: { authSession: { userId: { in: staffIds } } },
      });
      await db.authSession.deleteMany({ where: { userId: { in: staffIds } } });
      await db.user.deleteMany({ where: { id: { in: staffIds } } });
    } finally {
      jest.restoreAllMocks();
      await app?.close();
    }
  });

  describe('access', () => {
    it('refuses every route without a session, to another teacher and to other staff', async () => {
      const room = await openClass([['Bopha Heng']]);
      const guest = await letIn(room, 'Lina', 1);
      const entry = `${room.id}/attendance/${room.entries['Bopha Heng']}`;
      const routes = [
        ['get', `${room.id}/attendance`, undefined],
        ['get', `${room.id}/attendance/summary`, undefined],
        ['get', `${room.id}/attendance/export`, undefined],
        ['post', `${room.id}/attendance/finalise`, undefined],
        ['post', `${entry}/match`, { participantId: guest }],
        ['put', `${entry}/correction`, { status: 'LATE', reason: REASON }],
        ['delete', `${entry}/correction`, undefined],
      ] as const;
      for (const [method, path, body] of routes) {
        await call(method, path, 'none=1').send(body).expect(401);
        for (const { cookie } of [otherTeacher, networkAdmin]) {
          const response = await call(method, path, cookie)
            .send(body)
            .expect(403);
          expect(response.body).toMatchObject({ code: 'ACCESS_DENIED' });
        }
      }
      expect(await statuses(room)).toEqual({ 'Bopha Heng': 'PENDING' });
    });

    it('returns 404 for an unknown class and 400 for a malformed id', async () => {
      await call('get', `${randomUUID()}/attendance`).expect(404);
      await call('get', 'nope/attendance').expect(400);
      for (const report of ['summary', 'export']) {
        await call('get', `${randomUUID()}/attendance/${report}`).expect(404);
        await call('get', `nope/attendance/${report}`).expect(400);
      }
    });
  });

  describe('matching and classification (T16.25–T16.27)', () => {
    it('matches a guest who joins with a student reference', async () => {
      const room = await openClass([['Dara Kim', 'WPA-008']], {
        minutesAgo: 5,
        admissionMode: 'AUTO',
      });
      const joined = await request(app.getHttpServer())
        .post('/api/sessions/join')
        .set('Origin', webOrigin)
        // The dash and the letter case do not matter.
        .send({
          code: room.code,
          displayName: 'Dara',
          studentReference: ' wpa008 ',
        })
        .expect(200);

      const { participantId } = joined.body as JoinResponse;
      const [dara] = (await attendance(room)).students;
      const guest = await db.participant.findUniqueOrThrow({
        where: { id: participantId },
      });
      expect(dara).toEqual({
        rosterEntryId: room.entries['Dara Kim'],
        name: 'Dara Kim',
        studentReference: 'WPA-008',
        status: 'PRESENT',
        automaticStatus: 'PRESENT',
        correction: null,
        participantId,
        joinedAs: 'Dara',
        firstRequestedAt: guest.requestedAt.toISOString(),
        waiting: false,
      } satisfies StudentAttendance);
    });

    it('refuses a malformed student reference and saves nothing', async () => {
      const room = await openClass([]);
      const response = await request(app.getHttpServer())
        .post('/api/sessions/join')
        .set('Origin', webOrigin)
        .send({ code: room.code, displayName: 'Dara', studentReference: '8' })
        .expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REFERENCE' });
      expect(
        await db.participant.count({ where: { classroomSessionId: room.id } }),
      ).toBe(0);
    });

    it('keeps the reference of a waiting student who asks again without one', async () => {
      const room = await openClass([]);
      const join = (body: object, cookie = '') =>
        request(app.getHttpServer())
          .post('/api/sessions/join')
          .set('Origin', webOrigin)
          .set('Cookie', cookie)
          .send({ code: room.code, displayName: 'Dara', ...body })
          .expect(200);
      const saved = async () =>
        (
          await db.participant.findFirstOrThrow({
            where: { classroomSessionId: room.id },
          })
        ).studentReference;

      const first = await join({ studentReference: 'WPA-008' });
      const cookie = first.get('Set-Cookie')![0].split(';')[0];
      await join({}, cookie);
      expect(await saved()).toBe('WPA-008');
      await join({ studentReference: '' }, cookie);
      expect(await saved()).toBeNull();
    });

    it('uses the first request, not the approval, and counts exactly 15:00 as Present', async () => {
      const room = await openClass([
        ['Early'],
        ['On the limit'],
        ['Just after'],
        ['Not here'],
      ]);
      // All approved now, 30 minutes after the start.
      await letIn(room, 'Early', -5);
      await letIn(room, 'On the limit', 15);
      await letIn(room, 'Just after', 15 + 1 / MINUTE);

      expect(await statuses(room)).toEqual({
        Early: 'PRESENT',
        'On the limit': 'PRESENT',
        'Just after': 'LATE',
        'Not here': 'PENDING',
      });
      const { openedAt, onTimeUntil, classState } = await attendance(room);
      expect({ openedAt, onTimeUntil, classState }).toEqual({
        openedAt: room.openedAt.toISOString(),
        onTimeUntil: new Date(
          room.openedAt.getTime() + 15 * MINUTE,
        ).toISOString(),
        classState: 'OPEN',
      });
    });

    it('does not count a student until they are let in', async () => {
      const room = await openClass([['Bopha Heng'], ['Rithy Sok']]);
      await ask(room, 'Bopha Heng', 1);
      await act(room, await ask(room, 'Rithy Sok', 1), 'REJECT');

      const { students, unmatched } = await attendance(room);
      expect(students.map((s) => [s.name, s.status, s.waiting])).toEqual([
        ['Bopha Heng', 'PENDING', true],
        ['Rithy Sok', 'PENDING', false],
      ]);
      expect(unmatched).toEqual([]);
    });

    it('never counts a guest it cannot match for sure (T16.37)', async () => {
      const room = await openClass([
        ['Bopha Heng', 'WPA-001'],
        ['Sok Dara', 'WPA-002'],
      ]);
      // A second student with the same name needs a reference.
      await call('post', `${room.id}/roster`)
        .send({ name: 'Sok Dara', studentReference: 'WPA-003' })
        .expect(201);
      const guests = [
        await letIn(room, 'Bopha Heng', 1, 'WPA-099'),
        await letIn(room, 'Bopha', 2),
        await letIn(room, 'Sok Dara', 3),
      ];
      await end(room);
      await finalise(room).expect(200);

      const { students, unmatched } = await attendance(room);
      expect(students.map((s) => [s.studentReference, s.status])).toEqual([
        ['WPA-001', 'ABSENT'],
        ['WPA-002', 'ABSENT'],
        ['WPA-003', 'ABSENT'],
      ]);
      expect(unmatched.map((guest) => guest.participantId)).toEqual(guests);
    });

    it('keeps the record of a student who is removed from the class', async () => {
      const room = await openClass([['Mony Roth']]);
      const guest = await letIn(room, 'Mony Roth', 1);
      await act(room, guest, 'REMOVE');
      expect(await statuses(room)).toEqual({ 'Mony Roth': 'PRESENT' });
    });

    it('matches guests already in class when the list changes', async () => {
      const room = await openClass([['Bofa Heng']]);
      await letIn(room, 'Bopha Heng', 1);
      await letIn(room, 'Rithy Sok', 20);
      expect((await attendance(room)).unmatched).toHaveLength(2);

      await call('patch', `${room.id}/roster/${room.entries['Bofa Heng']}`)
        .send({ name: 'Bopha Heng' })
        .expect(200);
      await call('post', `${room.id}/roster/import`)
        .field({ mode: 'ADD' })
        .attach('file', Buffer.from('Rithy Sok'), 'roster.csv')
        .expect(200);

      expect(await statuses(room)).toEqual({
        'Bopha Heng': 'PRESENT',
        'Rithy Sok': 'LATE',
      });
      expect((await attendance(room)).unmatched).toEqual([]);
    });

    it('frees a guest when their student is taken off the list, and keeps the saved record', async () => {
      const room = await openClass([['Bopha Heng']]);
      const guest = await letIn(room, 'Bopha Heng', 1);
      const old = room.entries['Bopha Heng'];
      await call('delete', `${room.id}/roster/${old}`).expect(204);

      const { students, unmatched } = await attendance(room);
      expect(students).toEqual([]);
      expect(unmatched.map((g) => g.participantId)).toEqual([guest]);
      expect(
        await db.attendanceRecord.findFirst({ where: { rosterEntryId: old } }),
      ).toMatchObject({ participantId: guest, automaticStatus: 'PRESENT' });

      await call('post', `${room.id}/roster`)
        .send({ name: 'Bopha Heng' })
        .expect(201);
      expect(await statuses(room)).toEqual({ 'Bopha Heng': 'PRESENT' });
    });
  });

  describe("the teacher's match (T16.25)", () => {
    it('matches a guest with another name, once', async () => {
      const room = await openClass([['Kanha Prak'], ['Narin Hout']]);
      const lina = await letIn(room, 'Lina', 4);
      expect((await attendance(room)).unmatched).toMatchObject([
        { participantId: lina, displayName: 'Lina', studentReference: null },
      ]);

      const response = await match(room, 'Kanha Prak', lina).expect(200);
      expect(response.body).toMatchObject({
        name: 'Kanha Prak',
        status: 'PRESENT',
        participantId: lina,
        joinedAs: 'Lina',
      });
      expect((await attendance(room)).unmatched).toEqual([]);

      // Repeating it changes nothing; another student or guest is refused.
      await match(room, 'Kanha Prak', lina).expect(200);
      expect(await audits(room, 'MATCH_ATTENDANCE')).toBe(1);
      const other = await letIn(room, 'Guest 2', 5);
      for (const refused of [
        await match(room, 'Narin Hout', lina),
        await match(room, 'Kanha Prak', other),
      ]) {
        expect(refused.status).toBe(409);
        expect(refused.body).toMatchObject({ code: 'ALREADY_MATCHED' });
      }
    });

    it('refuses a waiting guest, and a guest or student of another class', async () => {
      const room = await openClass([['Kanha Prak']]);
      const elsewhere = await openClass([['Kanha Prak']]);
      const waiting = await ask(room, 'Lina', 1);
      const response = await match(room, 'Kanha Prak', waiting).expect(409);
      expect(response.body).toMatchObject({ code: 'NOT_ADMITTED' });

      const outsider = await letIn(elsewhere, 'Lina', 1);
      await match(room, 'Kanha Prak', outsider).expect(404);
      await match({ ...elsewhere, id: room.id }, 'Kanha Prak', waiting).expect(
        404,
      );
      await match(room, 'Kanha Prak', 'nope').expect(400);
    });
  });

  describe('finalising (T16.28)', () => {
    it('is refused until the class has ended, and for a cancelled class', async () => {
      const room = await openClass([['Bopha Heng']]);
      const early = await finalise(room).expect(409);
      expect(early.body).toMatchObject({ code: 'CLASS_NOT_ENDED' });

      await end(room);
      await db.classroomSession.update({
        where: { id: room.id },
        data: { openedAt: null },
      });
      const cancelled = await finalise(room).expect(409);
      expect(cancelled.body).toMatchObject({ code: 'CLASS_CANCELLED' });
      expect(await statuses(room)).toEqual({ 'Bopha Heng': 'PENDING' });
    });

    it('turns Pending into Absent and leaves the rest', async () => {
      const room = await openClass([['On time'], ['Behind'], ['Missing']]);
      await letIn(room, 'On time', 1);
      await letIn(room, 'Behind', 20);
      await end(room);

      const response = await finalise(room).expect(200);
      const body = response.body as AttendanceResponse;
      expect(body.finalisedAt).not.toBeNull();
      expect(body.classState).toBe('ENDED');
      expect(await statuses(room)).toEqual({
        'On time': 'PRESENT',
        Behind: 'LATE',
        Missing: 'ABSENT',
      });
      expect(
        await db.classroomSession.findUnique({ where: { id: room.id } }),
      ).toMatchObject({ attendanceFinalisedBy: teacher.id });
    });

    it('locks the expected list', async () => {
      const room = await openClass([['Bopha Heng']]);
      await end(room);
      await finalise(room).expect(200);
      const entry = `${room.id}/roster/${room.entries['Bopha Heng']}`;
      for (const response of [
        await call('post', `${room.id}/roster`).send({ name: 'New' }),
        await call('patch', entry).send({ name: 'Other' }),
        await call('delete', entry),
        await call('post', `${room.id}/roster/import`)
          .field({ mode: 'ADD' })
          .attach('file', Buffer.from('New'), 'roster.csv'),
      ]) {
        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({ code: 'ATTENDANCE_FINALISED' });
      }
      expect(await statuses(room)).toEqual({ 'Bopha Heng': 'ABSENT' });
    });

    it('still lets the teacher match a guest afterwards', async () => {
      const room = await openClass([['Kanha Prak']]);
      const lina = await letIn(room, 'Lina', 20);
      await end(room);
      await finalise(room).expect(200);
      await match(room, 'Kanha Prak', lina).expect(200);
      expect(await statuses(room)).toEqual({ 'Kanha Prak': 'LATE' });
    });
  });

  describe('corrections (T16.29)', () => {
    it('notifies two teacher sockets after a correction commits (T16.36)', async () => {
      const room = await openClass([['Attendance guest']]);
      const url = await app.getUrl();
      const clients = Array.from({ length: 2 }, () =>
        io(url, {
          path: '/api/sessions/socket.io',
          auth: { kind: 'staff' },
          extraHeaders: { Origin: webOrigin, Cookie: teacher.cookie },
          transports: ['websocket'],
          autoConnect: false,
          forceNew: true,
          reconnection: false,
        }),
      );
      try {
        await Promise.all(
          clients.map(
            (client) =>
              new Promise<void>((resolve, reject) => {
                client.once('session:ready', () => resolve());
                client.once('connect_error', reject);
                client.connect();
              }),
          ),
        );
        const notices = clients.map(
          (client) =>
            new Promise<unknown>((resolve) =>
              client.once('attendance:changed', resolve),
            ),
        );
        await correct(room, 'Attendance guest', 'PRESENT').expect(200);
        expect(await Promise.all(notices)).toEqual(
          clients.map(() => ({ classroomSessionId: room.id })),
        );
        expect(await statuses(room)).toEqual({ 'Attendance guest': 'PRESENT' });
      } finally {
        for (const client of clients) client.disconnect();
      }
    });

    it('keeps the automatic result beside the correction, and can go back to it', async () => {
      const room = await openClass([['Kanha Prak']]);
      await letIn(room, 'Kanha Prak', 20);
      const response = await correct(
        room,
        'Kanha Prak',
        'PRESENT',
        `  ${REASON} `,
      ).expect(200);
      const corrected = response.body as StudentAttendance;
      expect(corrected).toMatchObject({
        status: 'PRESENT',
        automaticStatus: 'LATE',
        correction: {
          status: 'PRESENT',
          reason: REASON,
          correctedBy: 'Attendance test staff',
        },
      });

      const undo = () =>
        call(
          'delete',
          `${room.id}/attendance/${room.entries['Kanha Prak']}/correction`,
        ).expect(200);
      expect((await undo()).body).toMatchObject({
        status: 'LATE',
        correction: null,
      });
      await undo();
      expect(await audits(room, 'CORRECT_ATTENDANCE')).toBe(1);
      expect(await audits(room, 'UNDO_ATTENDANCE_CORRECTION')).toBe(1);
      const events = await db.auditEvent.findMany({
        where: {
          classroomSessionId: room.id,
          action: { in: ['CORRECT_ATTENDANCE', 'UNDO_ATTENDANCE_CORRECTION'] },
        },
        select: { action: true, correctionDetails: true },
      });
      const details = {
        rosterEntryId: room.entries['Kanha Prak'],
        reason: REASON,
      };
      expect(events).toEqual(
        expect.arrayContaining([
          {
            action: 'CORRECT_ATTENDANCE',
            correctionDetails: {
              ...details,
              oldStatus: 'LATE',
              newStatus: 'PRESENT',
            },
          },
          {
            action: 'UNDO_ATTENDANCE_CORRECTION',
            correctionDetails: {
              ...details,
              oldStatus: 'PRESENT',
              newStatus: 'LATE',
            },
          },
        ]),
      );
    });

    it('needs a new status, and a reason of at least 10 characters', async () => {
      const room = await openClass([['Kanha Prak']]);
      await letIn(room, 'Kanha Prak', 1);
      for (const [status, reason] of [
        ['PENDING', REASON],
        ['LATE', '  too short  '],
        ['LATE', 'x'.repeat(501)],
        ['LATE', 'a reason\u0000 with NUL'],
      ]) {
        const response = await correct(room, 'Kanha Prak', status, reason);
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
      }
      const same = await correct(room, 'Kanha Prak', 'PRESENT').expect(409);
      expect(same.body).toMatchObject({ code: 'STATUS_UNCHANGED' });
      expect(await audits(room, 'CORRECT_ATTENDANCE')).toBe(0);
    });

    it('stays when the student joins and when attendance is finalised', async () => {
      const room = await openClass([['Early call'], ['Never came']]);
      await correct(room, 'Early call', 'ABSENT').expect(200);
      await correct(room, 'Never came', 'PRESENT').expect(200);
      await letIn(room, 'Early call', 1);
      await end(room);
      await finalise(room).expect(200);

      const { students } = await attendance(room);
      expect(
        students.map((s) => [s.name, s.automaticStatus, s.status]),
      ).toEqual([
        ['Early call', 'PRESENT', 'ABSENT'],
        ['Never came', 'ABSENT', 'PRESENT'],
      ]);
    });

    it('is possible after finalising, but not for a student off the list', async () => {
      const room = await openClass([['Bopha Heng'], ['Gone']]);
      await call('delete', `${room.id}/roster/${room.entries.Gone}`);
      await end(room);
      await finalise(room).expect(200);
      await correct(room, 'Bopha Heng', 'LATE').expect(200);
      expect(await statuses(room)).toEqual({ 'Bopha Heng': 'LATE' });
      await correct(room, 'Gone', 'LATE').expect(404);
    });
  });

  describe('reports (T21.04, T21.05)', () => {
    const summary = async (room: OpenClass) =>
      (await call('get', `${room.id}/attendance/summary`).expect(200))
        .body as AttendanceSummary;
    const download = (room: OpenClass, query = '') =>
      call('get', `${room.id}/attendance/export${query}`);

    it('totals the class before and after finalising', async () => {
      const room = await openClass([['A'], ['B'], ['C'], ['D']]);
      await letIn(room, 'A', 1);
      await letIn(room, 'B', 20);
      await letIn(room, 'Nobody', 2);
      expect(await summary(room)).toEqual({
        classState: 'OPEN',
        openedAt: room.openedAt.toISOString(),
        onTimeUntil: new Date(
          room.openedAt.getTime() + 15 * MINUTE,
        ).toISOString(),
        finalisedAt: null,
        expected: 4,
        present: 1,
        late: 1,
        pending: 2,
        absent: 0,
        attendedPercent: 50,
        corrected: 0,
        unmatched: 1,
      });

      await end(room);
      await finalise(room).expect(200);
      await correct(room, 'C', 'PRESENT').expect(200);
      expect(await summary(room)).toMatchObject({
        classState: 'ENDED',
        finalisedAt: expect.any(String),
        present: 2,
        late: 1,
        pending: 0,
        absent: 1,
        attendedPercent: 75,
        corrected: 1,
      });
    });

    it('downloads this class only, and says until when it is provisional', async () => {
      const other = await openClass([['Someone else']]);
      const room = await openClass([['ដារា គឹម', 'WPA-008'], ['Bopha Heng']]);
      await letIn(room, 'Dara', 1, 'WPA-008');
      await correct(room, 'Bopha Heng', 'LATE').expect(200);
      await db.classroomSession.update({
        where: { id: room.id },
        data: {
          title: 'គណិត A',
          openedAt: new Date('2026-12-06T18:00:00Z'),
        },
      });
      await db.attendanceRecord.updateMany({
        where: { rosterEntryId: room.entries['ដារា គឹម'] },
        data: { firstRequestedAt: new Date('2026-12-06T18:01:00Z') },
      });

      const response = await download(
        room,
        '?timeZone=Asia%2FPhnom_Penh',
      ).expect(200);
      expect(response.get('Content-Type')).toBe('text/csv; charset=utf-8');
      expect(response.get('Cache-Control')).toBe('no-store');
      expect(response.get('Content-Disposition')).toContain(
        `filename*=UTF-8''${encodeURIComponent(
          'attendance-គណិត-a-2026-12-07-provisional.csv',
        )}`,
      );
      expect(response.text.replace(/^\uFEFF/, '').split('\r\n')).toEqual([
        '"#","Student","Reference","First valid request (Asia/Phnom_Penh)","Status","Corrected"',
        '"1","ដារា គឹម","WPA-008","2026-12-07 01:01:00","Present",""',
        '"2","Bopha Heng","","","Late","Yes (was Pending)"',
        '',
      ]);
      expect(response.text).not.toContain('Someone else');
      expect((await download(other).expect(200)).text).toContain(
        'Someone else',
      );

      await end(room);
      await finalise(room).expect(200);
      expect(
        (await download(room).expect(200)).get('Content-Disposition'),
      ).not.toContain('provisional');
    });

    it('refuses an unknown time zone', async () => {
      const room = await openClass([]);
      const response = await download(room, '?timeZone=Mars/Base').expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
    });
  });

  describe('repeats and races (T16.38)', () => {
    const records = (room: OpenClass) =>
      db.attendanceRecord.findMany({
        where: { classroomSessionId: room.id },
        orderBy: { rosterEntryId: 'asc' },
      });

    it('finalises once, however often it is asked', async () => {
      const room = await openClass([['Bopha Heng'], ['Rithy Sok']]);
      await letIn(room, 'Bopha Heng', 1);
      await end(room);
      const bodies = (
        await Promise.all([1, 2, 3].map(() => finalise(room).expect(200)))
      ).map((response) => response.body as AttendanceResponse);
      const saved = await records(room);

      const again = await finalise(room).expect(200);
      expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
      expect(again.body).toEqual(bodies[0]);
      expect(await records(room)).toEqual(saved);
      expect(saved).toHaveLength(2);
      expect(await audits(room, 'FINALISE_ATTENDANCE')).toBe(1);
    });

    it('keeps one result and the first time when a student leaves and joins again', async () => {
      const room = await openClass([['Bopha Heng']]);
      const guest = await letIn(room, 'Bopha Heng', 1);
      const before = await records(room);
      expect(before).toHaveLength(1);
      await act(room, guest, 'REMOVE');
      await db.participant.update({
        where: { id: guest },
        data: { admissionState: 'PENDING' },
      });
      await act(room, guest, 'APPROVE');
      expect(await records(room)).toEqual(before);
    });

    it('gives a student on two devices one result, from the earlier request', async () => {
      const room = await openClass([['Bopha Heng']]);
      const laptop = await ask(room, 'Bopha Heng', 20);
      const phone = await ask(room, 'bopha heng', 3);
      await Promise.all([
        act(room, laptop, 'APPROVE'),
        act(room, phone, 'APPROVE'),
      ]);

      const { students, unmatched } = await attendance(room);
      expect(students).toMatchObject([
        { participantId: phone, status: 'PRESENT' },
      ]);
      expect(unmatched.map((g) => g.participantId)).toEqual([laptop]);
      expect(await records(room)).toHaveLength(1);
    });

    it('lets only one of two matches of the same guest through', async () => {
      const room = await openClass([['Kanha Prak'], ['Narin Hout']]);
      const lina = await letIn(room, 'Lina', 1);
      const results = await Promise.all([
        match(room, 'Kanha Prak', lina),
        match(room, 'Narin Hout', lina),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        (await records(room)).filter((r) => r.participantId === lina),
      ).toHaveLength(1);
    });
  });

  describe('a whole class (T17.01)', () => {
    it('takes a CSV roster through matching, classification, finalising and correction', async () => {
      const room = await openClass([]);
      await call('post', `${room.id}/roster/import`)
        .field({ mode: 'ADD' })
        .attach(
          'file',
          Buffer.from(
            [
              'name,student_ref',
              'Bopha Heng,WPA-001',
              'Vuthy Seng,WPA-002',
              'Sambath Keo,WPA-003',
              'សុខ ដារ៉ា,WPA-004',
              'Kanha Prak,WPA-005',
              'Sokunthea Pen,WPA-006',
              'Narin Hout,WPA-007',
            ].join('\n'),
          ),
          'roster.csv',
        )
        .expect(200);
      for (const s of (await attendance(room)).students) {
        room.entries[s.name] = s.rosterEntryId;
        expect(s.status).toBe('PENDING');
      }

      await letIn(room, 'Bopha', 1, 'WPA-001');
      await letIn(room, 'Vuthy Seng', 15);
      await letIn(room, 'Sambath Keo', 21);
      await letIn(room, 'សុខ ដារ៉ា', 2);
      const lina = await letIn(room, 'Lina', 4);
      await ask(room, 'Sokunthea Pen', 3);
      await match(room, 'Kanha Prak', lina).expect(200);
      await end(room);
      await finalise(room).expect(200);
      await correct(room, 'Narin Hout', 'PRESENT').expect(200);

      const { students, unmatched } = await attendance(room);
      expect(
        students
          .map((s) => [s.studentReference, s.automaticStatus, s.status])
          .sort(),
      ).toEqual([
        ['WPA-001', 'PRESENT', 'PRESENT'],
        ['WPA-002', 'PRESENT', 'PRESENT'],
        ['WPA-003', 'LATE', 'LATE'],
        ['WPA-004', 'PRESENT', 'PRESENT'],
        ['WPA-005', 'PRESENT', 'PRESENT'],
        // Asked on time but never let in.
        ['WPA-006', 'ABSENT', 'ABSENT'],
        ['WPA-007', 'ABSENT', 'PRESENT'],
      ]);
      expect(unmatched).toEqual([]);
    });
  });
});
