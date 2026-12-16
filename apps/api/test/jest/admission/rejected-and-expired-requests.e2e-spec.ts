import { ConfigModule } from '@nestjs/config';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdmissionApprovalService } from '../../../src/modules/admission/admission-approval.service';
import { ClassroomCodeService } from '../../../src/modules/classroom/classroom-code.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { JoinEligibilityService } from '../../../src/modules/admission/join-eligibility.service';
import { PendingRequestService } from '../../../src/modules/admission/pending-request.service';
import { SeatAllocationService } from '../../../src/modules/admission/seat-allocation.service';
import { StudentJoinService } from '../../../src/modules/admission/student-join.service';
import {
  AdmittedParticipantGuard,
  type RequestWithParticipant,
} from '../../../src/modules/participants/admitted-participant.guard';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

// TC-ADM03: rejected and waiting requests get no media access. Students go
// through the real join and teacher decisions, then ask the guard that
// protects every student media route (subscribe token, stream connect,
// disconnect and status). The guard is called directly: the middleware
// that puts the student session on a request waits on D03.
//
// TODO(D02): timed-out requests are not tested; the timeout is unresolved.
//
// Runs against the development database (docker compose up, migrations
// applied). Rows are removed in afterAll.
describe('rejected and expired requests (database, T13.53)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let joins: StudentJoinService;
  let decisions: AdmissionApprovalService;
  let guard: AdmittedParticipantGuard;
  let fixtures: ClassroomFixtures;
  let teacherId: string;

  const now = new Date('2026-12-11T08:00:00.000Z');

  /** A student who asked to join a MANUAL class and is waiting. */
  async function waitingStudent(options: { validityMinutes?: number } = {}) {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: now,
      admissionMode: 'MANUAL',
      ...options,
    });
    const request = await joins.join({
      code: classroom.code,
      displayName: 'Sokha Chan',
      now,
    });
    if (request.status !== 'pending') {
      throw new Error(`expected a pending request, got ${request.status}`);
    }
    return request;
  }

  const decision = (student: {
    classroomSessionId: string;
    participantId: string;
  }) => ({
    teacherId,
    classroomSessionId: student.classroomSessionId,
    participantId: student.participantId,
  });

  /** Asks for media access the way the student routes do. */
  const mediaAccess = (
    classroomSessionId: string,
    participantSession: RequestWithParticipant['participantSession'],
  ) =>
    guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({
          params: { id: classroomSessionId },
          participantSession,
        }),
      }),
    } as unknown as ExecutionContext);

  /**
   * Media access by participant id and by the browser's reference. Each
   * call starts only when it is awaited, so a refusal is never unhandled.
   */
  const bothWays = (student: {
    classroomSessionId: string;
    participantId: string;
    identityReference: string;
  }) => [
    () =>
      mediaAccess(student.classroomSessionId, {
        classroomSessionId: student.classroomSessionId,
        participantId: student.participantId,
      }),
    () =>
      mediaAccess(student.classroomSessionId, {
        classroomSessionId: student.classroomSessionId,
        identityReference: student.identityReference,
      }),
  ];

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
        AdmittedParticipantGuard,
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    joins = moduleRef.get(StudentJoinService);
    decisions = moduleRef.get(AdmissionApprovalService);
    guard = moduleRef.get(AdmittedParticipantGuard);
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

  it('gives an approved student media access', async () => {
    const student = await waitingStudent();
    await expect(
      decisions.approve({ ...decision(student), now }),
    ).resolves.toMatchObject({ status: 'admitted' });

    for (const access of bothWays(student)) {
      await expect(access()).resolves.toBe(true);
    }
  });

  it('gives a waiting student no media access', async () => {
    const student = await waitingStudent();

    for (const access of bothWays(student)) {
      await expect(access()).rejects.toThrow(ForbiddenException);
    }
  });

  describe('a rejected request', () => {
    it('gives the student no media access', async () => {
      const student = await waitingStudent();
      await expect(
        decisions.reject({ ...decision(student), now }),
      ).resolves.toMatchObject({ status: 'rejected' });

      for (const access of bothWays(student)) {
        await expect(access()).rejects.toThrow(ForbiddenException);
      }
    });

    it('cannot be approved afterwards, so media access stays closed', async () => {
      const student = await waitingStudent();
      await decisions.reject({ ...decision(student), now });

      await expect(
        decisions.approve({ ...decision(student), now }),
      ).resolves.toEqual({ status: 'not_pending' });
      for (const access of bothWays(student)) {
        await expect(access()).rejects.toThrow(ForbiddenException);
      }
    });
  });

  describe('a request whose join code expires while the student waits', () => {
    it('cannot be approved, so the student gets no media access', async () => {
      const student = await waitingStudent({ validityMinutes: 30 });
      const later = new Date(now.getTime() + 30 * 60_000);

      await expect(
        decisions.approve({ ...decision(student), now: later }),
      ).resolves.toEqual({ status: 'code_expired' });
      for (const access of bothWays(student)) {
        await expect(access()).rejects.toThrow(ForbiddenException);
      }
    });

    it('is still waiting, so the teacher can approve it once the code is replaced', async () => {
      const student = await waitingStudent({ validityMinutes: 30 });
      const later = new Date(now.getTime() + 30 * 60_000);
      await decisions.approve({ ...decision(student), now: later });
      // What rotating the code does to the classroom: a new validity period.
      await prisma.classroomSession.update({
        where: { id: student.classroomSessionId },
        data: { joinCodeExpiresAt: new Date(later.getTime() + 60 * 60_000) },
      });

      await expect(
        decisions.approve({ ...decision(student), now: later }),
      ).resolves.toMatchObject({ status: 'admitted' });
      for (const access of bothWays(student)) {
        await expect(access()).resolves.toBe(true);
      }
    });
  });
});
