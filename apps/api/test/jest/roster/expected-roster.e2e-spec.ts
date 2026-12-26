import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  RosterEntry,
  RosterImportResponse,
  RosterListResponse,
} from '@classroomcast/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('/api/sessions/:id/roster (HTTP and PostgreSQL, T16.18–T16.24)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let webOrigin: string;
  let fixtures: ClassroomFixtures;
  const staffIds: string[] = [];
  let teacher: { id: string; cookie: string };
  let otherTeacher: { id: string; cookie: string };
  let networkAdmin: { id: string; cookie: string };

  async function signIn(code: 'TCH' | 'NET') {
    const username = `e2e-roster-${randomUUID()}`;
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        username,
        fullName: 'Roster test staff',
        accountStatus: 'ACTIVE',
        passwordHash: await hash(password),
      },
    });
    staffIds.push(user.id);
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

  const createClassroom = async (state = 'CREATED') =>
    (
      await fixtures.createClassroom({
        teacherId: teacher.id,
        issuedAt: new Date(),
        state,
      })
    ).id;

  /** A signed-in request from the web app; the owning teacher by default. */
  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    cookie = teacher.cookie,
  ) =>
    request(app.getHttpServer())
      [method](`/api/sessions/${path}`)
      .set('Cookie', cookie)
      .set('Origin', webOrigin);

  const add = async (
    classId: string,
    name: string,
    studentReference?: string,
  ) =>
    (
      await call('post', `${classId}/roster`)
        .send({ name, studentReference })
        .expect(201)
    ).body as RosterEntry;

  const list = async (classId: string) =>
    (
      (await call('get', `${classId}/roster`).expect(200))
        .body as RosterListResponse
    ).entries;

  const names = async (classId: string) =>
    (await list(classId)).map((entry) => entry.name);

  const importCsv = (
    classId: string,
    csv: string | Buffer,
    fields: { mode?: string; dryRun?: string } = { mode: 'ADD' },
  ) =>
    call('post', `${classId}/roster/import`)
      .field(fields)
      .attach('file', Buffer.from(csv), 'roster.csv');

  const auditActions = async (classroomSessionId: string) =>
    (
      await db.auditEvent.findMany({
        where: { classroomSessionId, actorUserId: teacher.id },
        orderBy: { occurredAt: 'asc' },
      })
    ).map((event) => event.action);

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
    networkAdmin = await signIn('NET');
  });

  afterAll(async () => {
    try {
      const classroomSession = { teacherId: { in: staffIds } };
      await db.attendanceRecord.deleteMany({ where: { classroomSession } });
      await db.expectedRosterEntry.deleteMany({ where: { classroomSession } });
      await db.auditEvent.deleteMany({ where: { classroomSession } });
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
      await app?.close();
    }
  });

  describe('access', () => {
    it('refuses every route without a session, to another teacher and to other staff', async () => {
      const classId = await createClassroom();
      const { rosterEntryId } = await add(classId, 'Bopha Heng');
      const routes = [
        ['get', `${classId}/roster`],
        ['post', `${classId}/roster`],
        ['patch', `${classId}/roster/${rosterEntryId}`],
        ['delete', `${classId}/roster/${rosterEntryId}`],
      ] as const;
      for (const [method, path] of routes) {
        await call(method, path, 'none=1').send({ name: 'X' }).expect(401);
        for (const { cookie } of [otherTeacher, networkAdmin]) {
          const response = await call(method, path, cookie)
            .send({ name: 'X' })
            .expect(403);
          expect(response.body).toMatchObject({ code: 'ACCESS_DENIED' });
        }
      }
      await call('post', `${classId}/roster/import`, otherTeacher.cookie)
        .field({ mode: 'REPLACE' })
        .attach('file', Buffer.from('X'), 'roster.csv')
        .expect(403);
      expect(await names(classId)).toEqual(['Bopha Heng']);
    });

    it('refuses a change from another website', async () => {
      const classId = await createClassroom();
      await call('post', `${classId}/roster`)
        .set('Origin', 'https://evil.example')
        .send({ name: 'X' })
        .expect(403);
      expect(await names(classId)).toEqual([]);
    });

    it('returns 404 for an unknown class and 400 for a malformed id', async () => {
      await call('get', `${randomUUID()}/roster`).expect(404);
      const response = await call('get', 'nope/roster').expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
    });
  });

  describe('add and list', () => {
    it('saves a trimmed name and an upper-case reference, and lists oldest first', async () => {
      const classId = await createClassroom();
      const first = await add(classId, '  Sreymao Kheang ', ' wpa-051 ');
      await add(classId, 'Bopha Heng', ' ');

      expect(first).toMatchObject({
        name: 'Sreymao Kheang',
        studentReference: 'WPA-051',
        source: 'MANUAL',
      });
      const entries = await list(classId);
      expect(entries[0]).toEqual(first);
      expect(entries[1]).toMatchObject({
        name: 'Bopha Heng',
        studentReference: null,
      });
      expect(await auditActions(classId)).toEqual([
        'ADD_ROSTER_ENTRY',
        'ADD_ROSTER_ENTRY',
      ]);
    });

    it.each([
      [{}],
      [{ name: '  ' }],
      [{ name: 'a'.repeat(201) }],
      [{ name: 'Nita\u0000' }],
      [{ name: 'Nita', studentReference: '53' }],
      [{ name: 'Nita', email: 'nita@example.invalid' }],
      [[]],
    ])('refuses the body %j', async (body) => {
      const classId = await createClassroom();
      const response = await call('post', `${classId}/roster`)
        .send(body)
        .expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
    });

    it('refuses a used reference, and a repeated name with no reference', async () => {
      const classId = await createClassroom();
      await add(classId, 'Nita Chhun', 'WPA-052');

      const reference = await call('post', `${classId}/roster`)
        .send({ name: 'Someone Else', studentReference: 'wpa-052' })
        .expect(409);
      expect(reference.body).toMatchObject({ code: 'DUPLICATE_REFERENCE' });
      const name = await call('post', `${classId}/roster`)
        .send({ name: 'nita chhun' })
        .expect(409);
      expect(name.body).toMatchObject({ code: 'NAME_NEEDS_REFERENCE' });

      await add(classId, 'Nita Chhun', 'WPA-060');
      await add(await createClassroom(), 'Nita Chhun', 'WPA-052');
      expect(await names(classId)).toEqual(['Nita Chhun', 'Nita Chhun']);
    });

    it('adds a student once when the same request arrives many times together', async () => {
      const classId = await createClassroom();
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          call('post', `${classId}/roster`).send({ name: 'Rithy Sok' }),
        ),
      );
      expect(responses.map((response) => response.status).sort()).toEqual([
        201, 409, 409, 409, 409,
      ]);
      expect(await names(classId)).toEqual(['Rithy Sok']);
    });
  });

  describe('edit', () => {
    it('corrects an entry, keeps its identity and can clear the reference', async () => {
      const classId = await createClassroom();
      const entry = await add(classId, 'Bopa Heng', 'WPA-001');
      const path = `${classId}/roster/${entry.rosterEntryId}`;

      const renamed = await call('patch', path)
        .send({ name: 'Bopha Heng' })
        .expect(200);
      expect(renamed.body).toMatchObject({
        rosterEntryId: entry.rosterEntryId,
        name: 'Bopha Heng',
        studentReference: 'WPA-001',
        createdAt: entry.createdAt,
      });
      const cleared = await call('patch', path)
        .send({ studentReference: '' })
        .expect(200);
      expect(cleared.body).toMatchObject({
        name: 'Bopha Heng',
        studentReference: null,
      });
      // Sending the same values again changes and records nothing.
      await call('patch', path).send({ name: 'Bopha Heng' }).expect(200);
      expect(await auditActions(classId)).toEqual([
        'ADD_ROSTER_ENTRY',
        'EDIT_ROSTER_ENTRY',
        'EDIT_ROSTER_ENTRY',
      ]);
    });

    it('refuses an empty change, a conflict and an entry of another class', async () => {
      const classId = await createClassroom();
      await add(classId, 'Bopha Heng', 'WPA-001');
      const entry = await add(classId, 'Rithy Sok', 'WPA-003');
      const path = `${classId}/roster/${entry.rosterEntryId}`;

      await call('patch', path).send({}).expect(400);
      const conflict = await call('patch', path)
        .send({ studentReference: 'WPA-001' })
        .expect(409);
      expect(conflict.body).toMatchObject({ code: 'DUPLICATE_REFERENCE' });
      const other = await createClassroom();
      await call('patch', `${other}/roster/${entry.rosterEntryId}`)
        .send({ name: 'X' })
        .expect(404);
      expect(await list(classId)).toContainEqual(entry);
    });
  });

  describe('remove', () => {
    it('takes the student off the list, keeps the saved attendance and frees the reference', async () => {
      const classId = await createClassroom('OPEN');
      const entry = await add(classId, 'Bopha Heng', 'WPA-001');
      const requestedAt = new Date();
      const participantId = await fixtures.createParticipant({
        classroomSessionId: classId,
        identityReference: `ref-${randomUUID()}`,
        admissionState: 'ADMITTED',
        requestedAt,
      });
      const record = await db.attendanceRecord.create({
        data: {
          classroomSessionId: classId,
          rosterEntryId: entry.rosterEntryId,
          participantId,
          firstRequestedAt: requestedAt,
          automaticStatus: 'PRESENT',
        },
      });
      const path = `${classId}/roster/${entry.rosterEntryId}`;

      await call('delete', path).expect(204);

      expect(await list(classId)).toEqual([]);
      expect(
        await db.attendanceRecord.findUnique({ where: { id: record.id } }),
      ).toEqual(record);
      expect(
        await db.expectedRosterEntry.findUnique({
          where: { id: entry.rosterEntryId },
        }),
      ).toMatchObject({ name: 'Bopha Heng', removedBy: teacher.id });
      expect(
        await db.participant.findUnique({ where: { id: participantId } }),
      ).toMatchObject({ admissionState: 'ADMITTED' });

      await call('delete', path).expect(404);
      await call('patch', path).send({ name: 'X' }).expect(404);
      const again = await add(classId, 'Bopha Heng', 'WPA-001');
      expect(again.rosterEntryId).not.toBe(entry.rosterEntryId);
    });
  });

  it('can still change after the class has ended', async () => {
    const classId = await createClassroom('ENDED');
    await add(classId, 'Bopha Heng');
    expect(await names(classId)).toEqual(['Bopha Heng']);
  });

  describe('CSV import', () => {
    const FILE =
      'name,student_ref\nBopha Heng,WPA-001\nSreymao Kheang,wpa-051\nRangsey Nov,53\n,WPA-053\n';

    it('checks a file without saving anything', async () => {
      const classId = await createClassroom();
      await add(classId, 'Bopha Heng', 'WPA-001');
      await add(classId, 'Rithy Sok');

      const response = await importCsv(classId, FILE, {
        mode: 'REPLACE',
        dryRun: 'true',
      }).expect(200);

      expect(response.body).toEqual({
        dryRun: true,
        added: 1,
        alreadyListed: 1,
        invalid: 2,
        removed: 1,
        rows: [
          {
            line: 2,
            name: 'Bopha Heng',
            studentReference: 'WPA-001',
            result: 'ALREADY_LISTED',
            error: null,
          },
          {
            line: 3,
            name: 'Sreymao Kheang',
            studentReference: 'WPA-051',
            result: 'NEW',
            error: null,
          },
          {
            line: 4,
            name: 'Rangsey Nov',
            studentReference: '53',
            result: 'INVALID',
            error: 'INVALID_REFERENCE',
          },
          {
            line: 5,
            name: '',
            studentReference: 'WPA-053',
            result: 'INVALID',
            error: 'NAME_REQUIRED',
          },
        ],
      } satisfies RosterImportResponse);
      expect(await names(classId)).toEqual(['Bopha Heng', 'Rithy Sok']);
      expect(await auditActions(classId)).not.toContain('IMPORT_ROSTER');
    });

    it('ADD keeps the list, skips invalid rows and is safe to repeat', async () => {
      const classId = await createClassroom();
      const kept = await add(classId, 'Rithy Sok');

      const first = await importCsv(classId, FILE).expect(200);
      expect(first.body).toMatchObject({ added: 2, invalid: 2, removed: 0 });
      const entries = await list(classId);
      expect(entries[0]).toEqual(kept);
      expect(entries.slice(1)).toMatchObject([
        {
          name: 'Bopha Heng',
          studentReference: 'WPA-001',
          source: 'CSV',
        },
        {
          name: 'Sreymao Kheang',
          studentReference: 'WPA-051',
          source: 'CSV',
        },
      ]);

      const second = await importCsv(classId, FILE).expect(200);
      expect(second.body).toMatchObject({ added: 0, alreadyListed: 2 });
      expect(await list(classId)).toEqual(entries);
    });

    it('REPLACE keeps listed students and takes the others off', async () => {
      const classId = await createClassroom();
      const kept = await add(classId, 'Bopha Heng', 'WPA-001');
      const dropped = await add(classId, 'Rithy Sok', 'WPA-003');

      const response = await importCsv(classId, FILE, {
        mode: 'REPLACE',
      }).expect(200);

      expect(response.body).toMatchObject({
        dryRun: false,
        added: 1,
        alreadyListed: 1,
        removed: 1,
      });
      expect(await list(classId)).toMatchObject([
        kept,
        { name: 'Sreymao Kheang' },
      ]);
      expect(
        await db.expectedRosterEntry.findUnique({
          where: { id: dropped.rosterEntryId },
        }),
      ).toMatchObject({ removedBy: teacher.id });
    });

    it('REPLACE never empties the list because every row is invalid', async () => {
      const classId = await createClassroom();
      await add(classId, 'Rithy Sok');
      const response = await importCsv(classId, 'Bopha Heng,53', {
        mode: 'REPLACE',
      }).expect(400);
      expect(response.body).toMatchObject({ code: 'NO_VALID_ROWS' });
      expect(await names(classId)).toEqual(['Rithy Sok']);
    });

    it('saves Khmer names unchanged', async () => {
      const classId = await createClassroom();
      await importCsv(classId, '\uFEFFname;student_ref\r\nសុខ ដារ៉ា;WPA-001')
        // Excel in some regions separates columns with ";".
        .expect(200);
      expect(await names(classId)).toEqual(['សុខ ដារ៉ា']);
    });

    it('refuses a file that is not a UTF-8 CSV, is empty, or is over 200 KB', async () => {
      const classId = await createClassroom();
      for (const file of [Buffer.from('Ren\xe9', 'latin1'), 'name\n']) {
        const response = await importCsv(classId, file).expect(400);
        expect(response.body).toMatchObject({ code: 'INVALID_CSV' });
      }
      await importCsv(classId, 'a'.repeat(200_001)).expect(413);
      expect(await names(classId)).toEqual([]);
    });

    it('refuses a missing file or an unknown mode', async () => {
      const classId = await createClassroom();
      for (const response of [
        await call('post', `${classId}/roster/import`).field({ mode: 'ADD' }),
        await call('post', `${classId}/roster/import`).send({ mode: 'ADD' }),
        await importCsv(classId, FILE, { mode: 'MERGE' }),
        await importCsv(classId, FILE, {}),
      ]) {
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
      }
      expect(await names(classId)).toEqual([]);
    });
  });
});
