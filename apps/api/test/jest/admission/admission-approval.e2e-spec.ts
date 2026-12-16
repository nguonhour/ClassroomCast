import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AdmissionApprovalService } from '../../../src/modules/admission/admission-approval.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { SeatAllocationService } from '../../../src/modules/admission/seat-allocation.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('AdmissionApprovalService (database, T13.44, T13.45)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: AdmissionApprovalService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;
  let otherTeacherId: string;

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

  const decisionOf = async (participantId: string) =>
    prisma.participant.findUniqueOrThrow({
      where: { id: participantId },
      select: { admissionState: true, admittedAt: true, rejectedAt: true },
    });

  const stillWaiting = { admissionState: 'PENDING', admittedAt: null };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [
        PrismaService,
        JoinCodeService,
        SeatAllocationService,
        AdmissionApprovalService,
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(AdmissionApprovalService);
    fixtures = new ClassroomFixtures(prisma, moduleRef.get(JoinCodeService));
    teacherId = await fixtures.createTeacher();
    otherTeacherId = await fixtures.createTeacher();
  });

  afterAll(async () => {
    try {
      await fixtures?.cleanup();
    } finally {
      await moduleRef?.close();
    }
  });

  it('admits a waiting student when the owning teacher approves', async () => {
    const classroom = await createClassroom();
    const participantId = await createParticipant(classroom.id);

    await expect(
      service.approve({
        teacherId,
        classroomSessionId: classroom.id,
        participantId,
        now,
      }),
    ).resolves.toEqual({ status: 'admitted', admittedAt: now });
    expect(await stateOf(participantId)).toEqual({
      admissionState: 'ADMITTED',
      admittedAt: now,
    });
  });

  describe('who may approve (TC-ADM04)', () => {
    it('refuses another teacher and leaves the student waiting', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.approve({
          teacherId: otherTeacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'not_owner' });
      expect(await stateOf(participantId)).toEqual(stillWaiting);
    });

    it('reports not_found for a class that does not exist', async () => {
      await expect(
        service.approve({
          teacherId,
          classroomSessionId: randomUUID(),
          participantId: randomUUID(),
          now,
        }),
      ).resolves.toEqual({ status: 'not_found' });
    });

    it('reports not_found for a student of another class and leaves them waiting', async () => {
      const classroom = await createClassroom();
      const otherClassroom = await createClassroom();
      const participantId = await createParticipant(otherClassroom.id);

      await expect(
        service.approve({
          teacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'not_found' });
      expect(await stateOf(participantId)).toEqual(stillWaiting);
    });
  });

  describe('things that change while the student waits (TC-ADM05)', () => {
    it.each(['ENDING', 'ENDED'])(
      'reports class_not_open once the class is %s',
      async (state) => {
        const classroom = await createClassroom();
        const participantId = await createParticipant(classroom.id);
        await prisma.classroomSession.update({
          where: { id: classroom.id },
          data: { classroomState: state },
        });

        await expect(
          service.approve({
            teacherId,
            classroomSessionId: classroom.id,
            participantId,
            now,
          }),
        ).resolves.toEqual({ status: 'class_not_open' });
        expect(await stateOf(participantId)).toEqual(stillWaiting);
      },
    );

    it('reports code_expired once the join code has expired', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);
      await prisma.classroomSession.update({
        where: { id: classroom.id },
        data: { joinCodeExpiresAt: now },
      });

      await expect(
        service.approve({
          teacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'code_expired' });
      expect(await stateOf(participantId)).toEqual(stillWaiting);
    });

    it('reports not_pending once the student is blocked and keeps the block', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);
      await prisma.participant.update({
        where: { id: participantId },
        data: { admissionState: 'BLOCKED', blockedAt: now },
      });

      await expect(
        service.approve({
          teacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'not_pending' });
      expect(await stateOf(participantId)).toEqual({
        admissionState: 'BLOCKED',
        admittedAt: null,
      });
    });

    it('reports class_full once other students fill every seat', async () => {
      const classroom = await createClassroom({ capacity: 1 });
      const participantId = await createParticipant(classroom.id);
      await createParticipant(classroom.id, 'ADMITTED');

      await expect(
        service.approve({
          teacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'class_full' });
      expect(await stateOf(participantId)).toEqual(stillWaiting);
    });
  });

  describe('rejection (T13.45)', () => {
    it('rejects a waiting student when the owning teacher decides so', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.reject({
          teacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'rejected', rejectedAt: now });
      expect(await decisionOf(participantId)).toEqual({
        admissionState: 'REJECTED',
        admittedAt: null,
        rejectedAt: now,
      });
    });

    it('refuses another teacher and leaves the student waiting', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);

      await expect(
        service.reject({
          teacherId: otherTeacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'not_owner' });
      expect(await decisionOf(participantId)).toEqual({
        ...stillWaiting,
        rejectedAt: null,
      });
    });

    it('reports not_found for a class that does not exist', async () => {
      await expect(
        service.reject({
          teacherId,
          classroomSessionId: randomUUID(),
          participantId: randomUUID(),
          now,
        }),
      ).resolves.toEqual({ status: 'not_found' });
    });

    it('reports not_found for a student of another class and leaves them waiting', async () => {
      const classroom = await createClassroom();
      const otherClassroom = await createClassroom();
      const participantId = await createParticipant(otherClassroom.id);

      await expect(
        service.reject({
          teacherId,
          classroomSessionId: classroom.id,
          participantId,
          now,
        }),
      ).resolves.toEqual({ status: 'not_found' });
      expect(await decisionOf(participantId)).toEqual({
        ...stillWaiting,
        rejectedAt: null,
      });
    });

    it.each(['ADMITTED', 'REJECTED', 'REMOVED', 'BLOCKED'])(
      'reports not_pending for a %s student and changes nothing',
      async (admissionState) => {
        const classroom = await createClassroom();
        const participantId = await createParticipant(
          classroom.id,
          admissionState,
        );
        const before = await decisionOf(participantId);

        await expect(
          service.reject({
            teacherId,
            classroomSessionId: classroom.id,
            participantId,
            now,
          }),
        ).resolves.toEqual({ status: 'not_pending' });
        expect(await decisionOf(participantId)).toEqual(before);
      },
    );

    it('stops a later approval of the rejected student', async () => {
      const classroom = await createClassroom();
      const participantId = await createParticipant(classroom.id);
      const decision = {
        teacherId,
        classroomSessionId: classroom.id,
        participantId,
        now,
      };
      await service.reject(decision);

      await expect(service.approve(decision)).resolves.toEqual({
        status: 'not_pending',
      });
      expect(await decisionOf(participantId)).toMatchObject({
        admissionState: 'REJECTED',
        admittedAt: null,
      });
    });

    it('lets only one decision win when approval and rejection arrive at once', async () => {
      const classroom = await createClassroom({ capacity: 150 });
      const participantIds = await Promise.all(
        Array.from({ length: 20 }, () => createParticipant(classroom.id)),
      );

      const outcomes = await Promise.all(
        participantIds.map(async (participantId) => {
          const decision = {
            teacherId,
            classroomSessionId: classroom.id,
            participantId,
            now,
          };
          const [approval, rejection] = await Promise.all([
            service.approve(decision),
            service.reject(decision),
          ]);
          return { participantId, approval, rejection };
        }),
      );

      for (const { participantId, approval, rejection } of outcomes) {
        const state = await decisionOf(participantId);
        if (approval.status === 'admitted') {
          expect(rejection).toEqual({ status: 'not_pending' });
          expect(state).toMatchObject({
            admissionState: 'ADMITTED',
            rejectedAt: null,
          });
        } else {
          expect(approval).toEqual({ status: 'not_pending' });
          expect(rejection).toEqual({ status: 'rejected', rejectedAt: now });
          expect(state).toMatchObject({
            admissionState: 'REJECTED',
            admittedAt: null,
          });
        }
      }
    });
  });
});
