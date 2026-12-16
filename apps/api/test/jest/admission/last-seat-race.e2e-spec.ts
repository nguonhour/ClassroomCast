import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AdmissionApprovalService } from '../../../src/modules/admission/admission-approval.service';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { JoinEligibilityService } from '../../../src/modules/admission/join-eligibility.service';
import { PendingRequestService } from '../../../src/modules/admission/pending-request.service';
import { SeatAllocationService } from '../../../src/modules/admission/seat-allocation.service';
import { StudentJoinService } from '../../../src/modules/admission/student-join.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// TC-ADM06: two requests compete for the final seat at the same moment, and
// at most one is admitted. Each test runs ROUNDS classes side by side, each
// with one free seat, so a missing lock shows up as an extra admission.
//
// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('last-seat race (database, T13.52)', () => {
  const ROUNDS = 10;
  const CAPACITY = 3;

  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let approvals: AdmissionApprovalService;
  let joins: StudentJoinService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;

  const now = new Date('2026-12-11T08:00:00.000Z');
  const requestedAt = new Date('2026-12-11T07:55:00.000Z');

  /** A class whose seats are all taken but one. */
  async function classWithOneFreeSeat(admissionMode: 'AUTO' | 'MANUAL') {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: requestedAt,
      capacity: CAPACITY,
      admissionMode,
    });
    for (let i = 1; i < CAPACITY; i++) {
      await waitingStudent(classroom.id, 'ADMITTED');
    }
    return classroom;
  }

  const waitingStudent = (
    classroomSessionId: string,
    admissionState = 'PENDING',
  ) =>
    fixtures.createParticipant({
      classroomSessionId,
      identityReference: `ref-${randomUUID()}`,
      admissionState,
      requestedAt,
    });

  const approve = (classroomSessionId: string, participantId: string) =>
    approvals.approve({ teacherId, classroomSessionId, participantId, now });

  const join = (code: string) =>
    joins.join({ code, displayName: 'Racing student', now });

  const admittedIn = (classroomSessionId: string) =>
    prisma.participant.count({
      where: { classroomSessionId, admissionState: 'ADMITTED' },
    });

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
        AdmissionApprovalService,
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    approvals = moduleRef.get(AdmissionApprovalService);
    joins = moduleRef.get(StudentJoinService);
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

  it('gives the last seat to one of two students the teacher approves at once', async () => {
    const rounds = await Promise.all(
      Array.from({ length: ROUNDS }, async () => {
        const classroom = await classWithOneFreeSeat('MANUAL');
        const first = await waitingStudent(classroom.id);
        const second = await waitingStudent(classroom.id);
        const results = await Promise.all([
          approve(classroom.id, first),
          approve(classroom.id, second),
        ]);
        return { classroom, results };
      }),
    );

    for (const { classroom, results } of rounds) {
      // One approval wins the seat; the other finds the class full and
      // that student keeps waiting.
      expect(results.map((r) => r.status).sort()).toEqual([
        'admitted',
        'class_full',
      ]);
      await expect(admittedIn(classroom.id)).resolves.toBe(CAPACITY);
    }
  });

  it('gives the last seat to one of two students who join an automatic class at once', async () => {
    const rounds = await Promise.all(
      Array.from({ length: ROUNDS }, async () => {
        const classroom = await classWithOneFreeSeat('AUTO');
        const results = await Promise.all([
          join(classroom.code),
          join(classroom.code),
        ]);
        return { classroom, results };
      }),
    );

    for (const { classroom, results } of rounds) {
      const statuses = results.map((r) => r.status);
      // The loser either saw the class full before saving a request, or
      // saved one and was left waiting when the seat went.
      expect(statuses.filter((s) => s === 'admitted')).toHaveLength(1);
      expect(
        statuses.every((s) =>
          ['admitted', 'pending', 'class_full'].includes(s),
        ),
      ).toBe(true);
      await expect(admittedIn(classroom.id)).resolves.toBe(CAPACITY);
    }
  });

  it('gives the last seat to only one when an approval and an automatic join race', async () => {
    const rounds = await Promise.all(
      Array.from({ length: ROUNDS }, async () => {
        const classroom = await classWithOneFreeSeat('AUTO');
        // Waiting from before, for example while the class had not started.
        const waiting = await waitingStudent(classroom.id);
        const [approval, joined] = await Promise.all([
          approve(classroom.id, waiting),
          join(classroom.code),
        ]);
        return { classroom, approval, joined };
      }),
    );

    for (const { classroom, approval, joined } of rounds) {
      const admitted = [approval.status, joined.status].filter(
        (s) => s === 'admitted',
      );
      expect(admitted).toHaveLength(1);
      await expect(admittedIn(classroom.id)).resolves.toBe(CAPACITY);
    }
  });
});
