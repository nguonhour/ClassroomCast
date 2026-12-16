import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { JoinEligibilityService } from '../../../src/modules/admission/join-eligibility.service';
import { PendingRequestService } from '../../../src/modules/admission/pending-request.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('PendingRequestService (database, T13.43)', () => {
  let moduleRef: TestingModule;
  let service: PendingRequestService;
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

  const participantsIn = (classroomSessionId: string) =>
    prisma.participant.count({ where: { classroomSessionId } });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [
        PrismaService,
        JoinCodeService,
        ClassroomCodeService,
        JoinEligibilityService,
        PendingRequestService,
      ],
    }).compile();
    await moduleRef.init();
    service = moduleRef.get(PendingRequestService);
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

  describe('a valid request', () => {
    it('saves the student as waiting, under the trimmed name', async () => {
      const classroom = await createClassroom();

      const result = await service.request({
        code: classroom.code,
        displayName: '  Sokha Chan  ',
        now,
      });

      expect(result).toMatchObject({
        status: 'pending',
        classroomSessionId: classroom.id,
        requestedAt: now,
      });
      if (result.status !== 'pending') return;
      await expect(
        prisma.participant.findUniqueOrThrow({
          where: { id: result.participantId },
        }),
      ).resolves.toMatchObject({
        classroomSessionId: classroom.id,
        identityReference: result.identityReference,
        displayName: 'Sokha Chan',
        admissionState: 'PENDING',
        connectionState: 'DISCONNECTED',
        requestedAt: now,
        admittedAt: null,
      });
    });

    it('gives each request its own identity reference', async () => {
      const classroom = await createClassroom();

      const first = await service.request({
        code: classroom.code,
        displayName: 'Sokha Chan',
        now,
      });
      const second = await service.request({
        code: classroom.code,
        displayName: 'Dara Kim',
        now,
      });

      if (first.status !== 'pending' || second.status !== 'pending') {
        throw new Error('both requests should be pending');
      }
      expect(first.identityReference).toEqual(expect.any(String));
      expect(first.identityReference.length).toBeGreaterThanOrEqual(32);
      expect(second.identityReference).not.toBe(first.identityReference);
    });

    it('keeps a student waiting in a class that has not started, and says so', async () => {
      const classroom = await createClassroom({ state: 'CREATED' });

      await expect(
        service.request({
          code: classroom.code,
          displayName: 'Sokha Chan',
          now,
        }),
      ).resolves.toMatchObject({ status: 'pending', classStarted: false });
      await expect(participantsIn(classroom.id)).resolves.toBe(1);
    });

    it('leaves an automatic-admission student waiting and reports the mode', async () => {
      const classroom = await createClassroom({ admissionMode: 'AUTO' });

      const result = await service.request({
        code: classroom.code,
        displayName: 'Sokha Chan',
        now,
      });

      expect(result).toMatchObject({
        status: 'pending',
        admissionMode: 'AUTO',
        classStarted: true,
      });
      await expect(
        prisma.participant.findFirstOrThrow({
          where: { classroomSessionId: classroom.id },
        }),
      ).resolves.toMatchObject({ admissionState: 'PENDING' });
    });
  });

  describe('a name the teacher cannot use', () => {
    it.each([
      ['empty', ''],
      ['only spaces', '    '],
      ['one letter after trimming', '  A  '],
      ['longer than 200 characters', 'A'.repeat(201)],
    ])(
      'refuses a name that is %s and saves nothing',
      async (_, displayName) => {
        const classroom = await createClassroom();

        await expect(
          service.request({ code: classroom.code, displayName, now }),
        ).resolves.toEqual({ status: 'invalid_name' });
        await expect(participantsIn(classroom.id)).resolves.toBe(0);
      },
    );

    it('accepts a name of exactly 200 characters', async () => {
      const classroom = await createClassroom();

      await expect(
        service.request({
          code: classroom.code,
          displayName: 'A'.repeat(200),
          now,
        }),
      ).resolves.toMatchObject({ status: 'pending' });
    });
  });

  describe('a class the student cannot join', () => {
    it('reports code_not_found for a code no class uses', async () => {
      await expect(
        service.request({ code: 'K7Q-42M', displayName: 'Sokha Chan', now }),
      ).resolves.toEqual({ status: 'code_not_found' });
    });

    it('reports code_expired and saves nothing', async () => {
      const classroom = await createClassroom({ validityMinutes: 30 });
      const later = new Date(now.getTime() + 30 * 60_000);

      await expect(
        service.request({
          code: classroom.code,
          displayName: 'Sokha Chan',
          now: later,
        }),
      ).resolves.toEqual({ status: 'code_expired' });
      await expect(participantsIn(classroom.id)).resolves.toBe(0);
    });

    it.each(['ENDING', 'ENDED'])(
      'reports class_ended for a class that is %s and saves nothing',
      async (state) => {
        const classroom = await createClassroom({ state });

        await expect(
          service.request({
            code: classroom.code,
            displayName: 'Sokha Chan',
            now,
          }),
        ).resolves.toEqual({ status: 'class_ended' });
        await expect(participantsIn(classroom.id)).resolves.toBe(0);
      },
    );

    it('reports class_full when admitted students fill every seat and saves nothing', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      await fixtures.createParticipant({
        classroomSessionId: classroom.id,
        identityReference: 'seated-student',
        admissionState: 'ADMITTED',
        requestedAt: now,
      });

      await expect(
        service.request({
          code: classroom.code,
          displayName: 'Sokha Chan',
          now,
        }),
      ).resolves.toEqual({ status: 'class_full' });
      await expect(participantsIn(classroom.id)).resolves.toBe(1);
    });
  });
});
