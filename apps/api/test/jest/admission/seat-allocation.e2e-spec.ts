import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { SeatAllocationService } from '../../../src/modules/admission/seat-allocation.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('SeatAllocationService (database, T13.41)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: SeatAllocationService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;

  const now = new Date('2026-12-11T08:00:00.000Z');
  const requestedAt = new Date('2026-12-11T07:55:00.000Z');

  const createClassroom = (
    options: Omit<
      Parameters<ClassroomFixtures['createClassroom']>[0],
      'teacherId' | 'issuedAt'
    > = {},
  ) =>
    fixtures.createClassroom({ teacherId, issuedAt: requestedAt, ...options });

  const createParticipant = (
    classroomSessionId: string,
    admissionState = 'PENDING',
  ) =>
    fixtures.createParticipant({
      classroomSessionId,
      identityReference: `ref-${randomUUID()}`,
      admissionState,
      requestedAt,
    });

  const stateOf = async (participantId: string) =>
    prisma.participant.findUniqueOrThrow({
      where: { id: participantId },
      select: { admissionState: true, admittedAt: true },
    });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [PrismaService, JoinCodeService, SeatAllocationService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(SeatAllocationService);
    fixtures = new ClassroomFixtures(prisma, moduleRef.get(JoinCodeService));
    teacherId = await fixtures.createTeacher();
  });

  afterAll(async () => {
    try {
      await fixtures?.cleanup();
    } finally {
      await moduleRef?.close();
    }
  });

  it('admits a pending student into a free seat', async () => {
    const classroom = await createClassroom({ capacity: 2 });
    const participantId = await createParticipant(classroom.id);

    await expect(
      service.admit({ classroomSessionId: classroom.id, participantId, now }),
    ).resolves.toEqual({ status: 'admitted', admittedAt: now });
    expect(await stateOf(participantId)).toEqual({
      admissionState: 'ADMITTED',
      admittedAt: now,
    });
  });

  describe('seat limit', () => {
    it('refuses when every seat is taken and leaves the student waiting', async () => {
      const classroom = await createClassroom({ capacity: 2 });
      await createParticipant(classroom.id, 'ADMITTED');
      await createParticipant(classroom.id, 'ADMITTED');
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toEqual({ status: 'class_full' });
      expect(await stateOf(participantId)).toEqual({
        admissionState: 'PENDING',
        admittedAt: null,
      });
    });

    it('admits into the last free seat', async () => {
      const classroom = await createClassroom({ capacity: 2 });
      await createParticipant(classroom.id, 'ADMITTED');
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toMatchObject({ status: 'admitted' });
    });

    it('counts only admitted students towards the seats', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      for (const state of ['PENDING', 'REJECTED', 'REMOVED', 'BLOCKED']) {
        await createParticipant(classroom.id, state);
      }
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toMatchObject({ status: 'admitted' });
    });

    it('counts only students in the same class', async () => {
      const full = await createClassroom({ capacity: 1 });
      await createParticipant(full.id, 'ADMITTED');
      const classroom = await createClassroom({ capacity: 1 });
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toMatchObject({ status: 'admitted' });
    });
  });

  describe('only a waiting student in an open class gets a seat', () => {
    it.each(['ADMITTED', 'REJECTED', 'REMOVED', 'BLOCKED'])(
      'reports not_pending for a %s student and changes nothing',
      async (admissionState) => {
        const classroom = await createClassroom({ capacity: 5 });
        const participantId = await createParticipant(
          classroom.id,
          admissionState,
        );
        const before = await stateOf(participantId);

        await expect(
          service.admit({
            classroomSessionId: classroom.id,
            participantId,
            now,
          }),
        ).resolves.toEqual({ status: 'not_pending' });
        expect(await stateOf(participantId)).toEqual(before);
      },
    );

    it('reports not_pending, not class_full, for a student who holds the last seat', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      const participantId = await createParticipant(classroom.id, 'ADMITTED');

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toEqual({ status: 'not_pending' });
    });

    it.each(['CREATED', 'ENDING', 'ENDED'])(
      'reports class_not_open for a %s class and leaves the student waiting',
      async (state) => {
        const classroom = await createClassroom({ capacity: 5, state });
        const participantId = await createParticipant(classroom.id);

        await expect(
          service.admit({
            classroomSessionId: classroom.id,
            participantId,
            now,
          }),
        ).resolves.toEqual({ status: 'class_not_open' });
        expect(await stateOf(participantId)).toEqual({
          admissionState: 'PENDING',
          admittedAt: null,
        });
      },
    );

    it('reports not_found for a student of another class and changes nothing', async () => {
      const classroom = await createClassroom({ capacity: 5 });
      const otherClassroom = await createClassroom({ capacity: 5 });
      const participantId = await createParticipant(otherClassroom.id);

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toEqual({ status: 'not_found' });
      expect(await stateOf(participantId)).toEqual({
        admissionState: 'PENDING',
        admittedAt: null,
      });
    });

    it('reports not_found for a student that does not exist', async () => {
      const classroom = await createClassroom({ capacity: 5 });

      await expect(
        service.admit({
          classroomSessionId: classroom.id,
          participantId: randomUUID(),
          now,
        }),
      ).resolves.toEqual({ status: 'not_found' });
    });

    it('reports not_found for a class that does not exist', async () => {
      const classroom = await createClassroom({ capacity: 5 });
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.admit({
          classroomSessionId: randomUUID(),
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'not_found' });
    });
  });

  describe('final recheck of the code and block (BR03, T13.44)', () => {
    it('reports code_expired once the class join code has expired and leaves the student waiting', async () => {
      // Issued at 07:55 for 5 minutes: the code stops working at 08:00.
      const classroom = await createClassroom({ validityMinutes: 5 });
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toEqual({ status: 'code_expired' });
      expect(await stateOf(participantId)).toEqual({
        admissionState: 'PENDING',
        admittedAt: null,
      });
    });

    it('admits while the class join code still works', async () => {
      const classroom = await createClassroom({ validityMinutes: 6 });
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toMatchObject({ status: 'admitted' });
    });

    it('reports blocked when the same browser is blocked in this class and leaves the student waiting', async () => {
      const classroom = await createClassroom();
      const identityReference = `ref-${randomUUID()}`;
      await fixtures.createParticipant({
        classroomSessionId: classroom.id,
        identityReference,
        admissionState: 'BLOCKED',
        requestedAt,
      });
      const participantId = await fixtures.createParticipant({
        classroomSessionId: classroom.id,
        identityReference,
        admissionState: 'PENDING',
        requestedAt,
      });

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toEqual({ status: 'blocked' });
      expect(await stateOf(participantId)).toEqual({
        admissionState: 'PENDING',
        admittedAt: null,
      });
    });

    it('ignores a block in another class', async () => {
      const classroom = await createClassroom();
      const otherClassroom = await createClassroom();
      const identityReference = `ref-${randomUUID()}`;
      await fixtures.createParticipant({
        classroomSessionId: otherClassroom.id,
        identityReference,
        admissionState: 'BLOCKED',
        requestedAt,
      });
      const participantId = await fixtures.createParticipant({
        classroomSessionId: classroom.id,
        identityReference,
        admissionState: 'PENDING',
        requestedAt,
      });

      await expect(
        service.admit({ classroomSessionId: classroom.id, participantId, now }),
      ).resolves.toMatchObject({ status: 'admitted' });
    });
  });

  describe('concurrent admissions', () => {
    it('never admits more students than there are seats', async () => {
      const classroom = await createClassroom({ capacity: 3 });
      const participantIds: string[] = [];
      for (let i = 0; i < 10; i++) {
        participantIds.push(await createParticipant(classroom.id));
      }

      const results = await Promise.all(
        participantIds.map((participantId) =>
          service.admit({
            classroomSessionId: classroom.id,
            participantId,
            now,
          }),
        ),
      );

      const statuses = results.map((result) => result.status).sort();
      expect(statuses).toEqual([
        'admitted',
        'admitted',
        'admitted',
        'class_full',
        'class_full',
        'class_full',
        'class_full',
        'class_full',
        'class_full',
        'class_full',
      ]);
      await expect(
        prisma.participant.count({
          where: {
            classroomSessionId: classroom.id,
            admissionState: 'ADMITTED',
          },
        }),
      ).resolves.toBe(3);
    });

    it('admits a student once when the same approval arrives several times at once', async () => {
      const classroom = await createClassroom({ capacity: 5 });
      const participantId = await createParticipant(classroom.id);
      const admit = () =>
        service.admit({ classroomSessionId: classroom.id, participantId, now });

      const results = await Promise.all([
        admit(),
        admit(),
        admit(),
        admit(),
        admit(),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual([
        'admitted',
        'not_pending',
        'not_pending',
        'not_pending',
        'not_pending',
      ]);
    });
  });
});
