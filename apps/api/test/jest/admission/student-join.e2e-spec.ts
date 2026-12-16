import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { JoinEligibilityService } from '../../../src/modules/admission/join-eligibility.service';
import { PendingRequestService } from '../../../src/modules/admission/pending-request.service';
import { SeatAllocationService } from '../../../src/modules/admission/seat-allocation.service';
import { StudentJoinService } from '../../../src/modules/admission/student-join.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('StudentJoinService (database, T13.42)', () => {
  let moduleRef: TestingModule;
  let service: StudentJoinService;
  let prisma: PrismaService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;

  const now = new Date('2026-12-11T08:00:00.000Z');

  const createClassroom = (
    options: Omit<
      Parameters<ClassroomFixtures['createClassroom']>[0],
      'teacherId' | 'issuedAt'
    > = {},
  ) => fixtures.createClassroom({ teacherId, issuedAt: now, ...options });

  const statesIn = async (classroomSessionId: string) =>
    (
      await prisma.participant.findMany({
        where: { classroomSessionId },
        select: { admissionState: true },
      })
    ).map((row) => row.admissionState);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [
        PrismaService,
        JoinCodeService,
        ClassroomCodeService,
        JoinEligibilityService,
        PendingRequestService,
        SeatAllocationService,
        StudentJoinService,
      ],
    }).compile();
    await moduleRef.init();
    service = moduleRef.get(StudentJoinService);
    prisma = moduleRef.get(PrismaService);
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

  describe('automatic admission', () => {
    it('admits a student into a free seat of an open class', async () => {
      const classroom = await createClassroom({ admissionMode: 'AUTO' });

      const result = await service.join({
        code: classroom.code,
        displayName: 'Sokha Chan',
        now,
      });

      expect(result).toMatchObject({
        status: 'admitted',
        classroomSessionId: classroom.id,
        admittedAt: now,
      });
      if (result.status !== 'admitted') return;
      expect(result.identityReference).toEqual(expect.any(String));
      await expect(
        prisma.participant.findUniqueOrThrow({
          where: { id: result.participantId },
        }),
      ).resolves.toMatchObject({
        identityReference: result.identityReference,
        admissionState: 'ADMITTED',
        admittedAt: now,
      });
    });

    it('keeps a student waiting while the class has not started', async () => {
      const classroom = await createClassroom({
        admissionMode: 'AUTO',
        state: 'CREATED',
      });

      await expect(
        service.join({ code: classroom.code, displayName: 'Sokha Chan', now }),
      ).resolves.toMatchObject({ status: 'pending', classStarted: false });
      await expect(statesIn(classroom.id)).resolves.toEqual(['PENDING']);
    });

    it('never admits more students than there are seats when they join at once', async () => {
      const classroom = await createClassroom({
        admissionMode: 'AUTO',
        capacity: 3,
      });

      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          service.join({
            code: classroom.code,
            displayName: `Student ${i}`,
            now,
          }),
        ),
      );

      // Each student either got a seat, is saved as waiting because the
      // last seat went while they joined, or was told the class is full.
      const statuses = results.map((result) => result.status);
      expect(statuses.filter((s) => s === 'admitted')).toHaveLength(3);
      expect(
        statuses.every((s) =>
          ['admitted', 'pending', 'class_full'].includes(s),
        ),
      ).toBe(true);
      const states = await statesIn(classroom.id);
      expect(states.filter((s) => s === 'ADMITTED')).toHaveLength(3);
      expect(states.filter((s) => s !== 'ADMITTED')).toEqual(
        statuses.filter((s) => s === 'pending').map(() => 'PENDING'),
      );
    });
  });

  describe('teacher approval', () => {
    it('keeps the student waiting for the teacher', async () => {
      const classroom = await createClassroom({ admissionMode: 'MANUAL' });

      await expect(
        service.join({ code: classroom.code, displayName: 'Sokha Chan', now }),
      ).resolves.toMatchObject({
        status: 'pending',
        admissionMode: 'MANUAL',
        classStarted: true,
      });
      await expect(statesIn(classroom.id)).resolves.toEqual(['PENDING']);
    });
  });

  describe('a request that is refused', () => {
    it('reports invalid_name and saves nothing', async () => {
      const classroom = await createClassroom({ admissionMode: 'AUTO' });

      await expect(
        service.join({ code: classroom.code, displayName: ' A ', now }),
      ).resolves.toEqual({ status: 'invalid_name' });
      await expect(statesIn(classroom.id)).resolves.toEqual([]);
    });

    it('reports class_full and admits no one', async () => {
      const classroom = await createClassroom({
        admissionMode: 'AUTO',
        capacity: 1,
      });
      await fixtures.createParticipant({
        classroomSessionId: classroom.id,
        identityReference: 'seated-student',
        admissionState: 'ADMITTED',
        requestedAt: now,
      });

      await expect(
        service.join({ code: classroom.code, displayName: 'Sokha Chan', now }),
      ).resolves.toEqual({ status: 'class_full' });
      await expect(statesIn(classroom.id)).resolves.toEqual(['ADMITTED']);
    });
  });
});
