import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { JoinEligibilityService } from '../../../src/modules/admission/join-eligibility.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('JoinEligibilityService (database)', () => {
  let moduleRef: TestingModule;
  let service: JoinEligibilityService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;

  const now = new Date('2026-12-08T08:00:00.000Z');

  const createClassroom = (
    options: Omit<
      Parameters<ClassroomFixtures['createClassroom']>[0],
      'teacherId' | 'issuedAt'
    > = {},
  ) => fixtures.createClassroom({ teacherId, issuedAt: now, ...options });

  const createParticipant = (
    classroomSessionId: string,
    identityReference: string,
    admissionState: string,
  ) =>
    fixtures.createParticipant({
      classroomSessionId,
      identityReference,
      admissionState,
      requestedAt: now,
    });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [
        PrismaService,
        JoinCodeService,
        ClassroomCodeService,
        JoinEligibilityService,
      ],
    }).compile();
    await moduleRef.init();
    service = moduleRef.get(JoinEligibilityService);
    fixtures = new ClassroomFixtures(
      moduleRef.get(PrismaService),
      moduleRef.get(JoinCodeService),
    );
    teacherId = await fixtures.createTeacher();
  });

  afterAll(async () => {
    try {
      await fixtures?.cleanup();
    } finally {
      await moduleRef?.close();
    }
  });

  describe('T94: join code', () => {
    it('reports code_not_found for a code no class uses', async () => {
      await expect(service.check({ code: 'K7Q-42M', now })).resolves.toEqual({
        status: 'code_not_found',
      });
    });

    it('reports code_not_found for input that cannot be a code', async () => {
      await expect(service.check({ code: '', now })).resolves.toEqual({
        status: 'code_not_found',
      });
    });

    it('reports code_expired once the validity period has passed', async () => {
      const classroom = await createClassroom({ validityMinutes: 30 });
      const later = new Date(now.getTime() + 30 * 60_000);

      await expect(
        service.check({ code: classroom.code, now: later }),
      ).resolves.toEqual({ status: 'code_expired' });
    });
  });

  describe('T95: active class and eligibility', () => {
    it('lets a student join an open class', async () => {
      const classroom = await createClassroom({ admissionMode: 'AUTO' });

      await expect(
        service.check({ code: classroom.code, now }),
      ).resolves.toEqual({
        status: 'eligible',
        classroomSessionId: classroom.id,
        admissionMode: 'AUTO',
        classStarted: true,
      });
    });

    it('lets a student ask to join a class that has not started, and says so', async () => {
      const classroom = await createClassroom({ state: 'CREATED' });

      await expect(
        service.check({ code: classroom.code, now }),
      ).resolves.toMatchObject({ status: 'eligible', classStarted: false });
    });

    it.each(['ENDING', 'ENDED'])(
      'reports class_ended for a class that is %s',
      async (state) => {
        const classroom = await createClassroom({ state });

        await expect(
          service.check({ code: classroom.code, now }),
        ).resolves.toEqual({ status: 'class_ended' });
      },
    );

    it('reports blocked for a browser the teacher blocked in this class', async () => {
      const classroom = await createClassroom({});
      const reference = randomUUID();
      await createParticipant(classroom.id, reference, 'BLOCKED');

      await expect(
        service.check({
          code: classroom.code,
          identityReference: reference,
          now,
        }),
      ).resolves.toEqual({ status: 'blocked' });
    });

    it('does not carry a block over from another class', async () => {
      const other = await createClassroom({});
      const classroom = await createClassroom({});
      const reference = randomUUID();
      await createParticipant(other.id, reference, 'BLOCKED');

      await expect(
        service.check({
          code: classroom.code,
          identityReference: reference,
          now,
        }),
      ).resolves.toMatchObject({ status: 'eligible' });
    });

    it.each(['REMOVED', 'REJECTED'])(
      'lets a %s student ask to join again',
      async (admissionState) => {
        const classroom = await createClassroom({});
        const reference = randomUUID();
        await createParticipant(classroom.id, reference, admissionState);

        await expect(
          service.check({
            code: classroom.code,
            identityReference: reference,
            now,
          }),
        ).resolves.toMatchObject({ status: 'eligible' });
      },
    );

    it('reports class_full when admitted students fill every seat', async () => {
      const classroom = await createClassroom({ capacity: 2 });
      await createParticipant(classroom.id, randomUUID(), 'ADMITTED');
      await createParticipant(classroom.id, randomUUID(), 'ADMITTED');

      await expect(
        service.check({ code: classroom.code, now }),
      ).resolves.toEqual({ status: 'class_full' });
    });

    it('counts only admitted students against the seat limit', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      for (const state of ['PENDING', 'REJECTED', 'REMOVED', 'BLOCKED']) {
        await createParticipant(classroom.id, randomUUID(), state);
      }

      await expect(
        service.check({ code: classroom.code, now }),
      ).resolves.toMatchObject({ status: 'eligible' });
    });

    it('reports blocked before class_full', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      const reference = randomUUID();
      await createParticipant(classroom.id, randomUUID(), 'ADMITTED');
      await createParticipant(classroom.id, reference, 'BLOCKED');

      await expect(
        service.check({
          code: classroom.code,
          identityReference: reference,
          now,
        }),
      ).resolves.toEqual({ status: 'blocked' });
    });

    it('reports class_ended before blocked once the class has ended', async () => {
      const classroom = await createClassroom({ state: 'ENDED' });
      const reference = randomUUID();
      await createParticipant(classroom.id, reference, 'BLOCKED');

      await expect(
        service.check({
          code: classroom.code,
          identityReference: reference,
          now,
        }),
      ).resolves.toEqual({ status: 'class_ended' });
    });
  });
});
