import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AttendanceErrorCode,
  AttendanceResponse,
  AttendanceStatus,
  AttendanceSummary,
  CorrectAttendanceRequest,
  CorrectedAttendanceStatus,
  StudentAttendance,
} from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';
import { classStateOf } from '../admission/class-state';
import { RealtimeServer } from '../realtime/realtime.server';
import { PrismaService } from '../../common/database/prisma.service';
import { auditClassroom } from '../audit/classroom-audit';
import {
  attendanceCsv,
  attendanceFileName,
  attendanceSummary,
} from './attendance-report';
import { ON_TIME_MS, rosterEntryFor } from './attendance-rules';
import { syncAttendance } from './attendance-sync';

type OwnClass = { teacherId: string; classroomSessionId: string };
type OwnStudent = OwnClass & { rosterEntryId: string };

export const attendanceError = (
  code: AttendanceErrorCode,
  message?: string,
) => ({ code, message });

function checkOwner(owner: string | undefined, teacherId: string) {
  if (!owner) throw new NotFoundException(attendanceError('NOT_FOUND'));
  if (owner !== teacherId) {
    throw new ForbiddenException(attendanceError('ACCESS_DENIED'));
  }
}

const iso = (value: Date | null) => value?.toISOString() ?? null;

async function readAttendance(
  db: Prisma.TransactionClient,
  classroomSessionId: string,
): Promise<AttendanceResponse> {
  const classroom = await db.classroomSession.findUniqueOrThrow({
    where: { id: classroomSessionId },
    select: {
      classroomState: true,
      openedAt: true,
      attendanceFinalisedAt: true,
      // The same order as the roster list.
      expectedRoster: {
        where: { removedAt: null },
        orderBy: [{ createdAt: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          studentReference: true,
          attendanceRecord: {
            include: {
              participant: { select: { displayName: true } },
              correctedByUser: { select: { fullName: true } },
            },
          },
        },
      },
      participants: {
        orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          displayName: true,
          studentReference: true,
          admissionState: true,
          requestedAt: true,
          admittedAt: true,
        },
      },
    },
  });
  const { openedAt, expectedRoster: roster, participants } = classroom;

  const waiting = new Set(
    participants
      .filter((guest) => guest.admissionState === 'PENDING')
      .map((guest) => rosterEntryFor(guest, roster)?.id),
  );
  const matched = new Set(roster.map((s) => s.attendanceRecord?.participantId));

  return {
    classState: classStateOf(classroom.classroomState),
    openedAt: iso(openedAt),
    onTimeUntil: openedAt
      ? new Date(openedAt.getTime() + ON_TIME_MS).toISOString()
      : null,
    finalisedAt: iso(classroom.attendanceFinalisedAt),
    students: roster.map(({ attendanceRecord: record, ...student }) => {
      const automaticStatus = (record?.automaticStatus ??
        'PENDING') as AttendanceStatus;
      // The database keeps the four correction fields set together.
      const correction = record?.correctedStatus
        ? {
            status: record.correctedStatus as CorrectedAttendanceStatus,
            reason: record.correctionReason!,
            correctedBy: record.correctedByUser!.fullName,
            correctedAt: record.correctedAt!.toISOString(),
          }
        : null;
      return {
        rosterEntryId: student.id,
        name: student.name,
        studentReference: student.studentReference,
        status: correction?.status ?? automaticStatus,
        automaticStatus,
        correction,
        participantId: record?.participantId ?? null,
        joinedAs: record?.participant?.displayName ?? null,
        firstRequestedAt: iso(record?.firstRequestedAt ?? null),
        waiting: !record?.participantId && waiting.has(student.id),
      };
    }),
    unmatched: participants
      .filter(
        (guest) =>
          guest.admittedAt &&
          guest.admissionState !== 'BLOCKED' &&
          !matched.has(guest.id),
      )
      .map((guest) => ({
        participantId: guest.id,
        displayName: guest.displayName,
        studentReference: guest.studentReference,
        requestedAt: guest.requestedAt.toISOString(),
      })),
  };
}

/**
 * The owning teacher reads the attendance of a class, matches guests the
 * rules could not (T16.25), finalises it (T16.28) and corrects results
 * (T16.29). The staff role is checked by the controller guard first.
 *
 * Matching and Present/Late happen in `syncAttendance`, when a student is
 * let in or the roster changes.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeServer,
  ) {}

  async list(params: OwnClass): Promise<AttendanceResponse> {
    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: { teacherId: true },
    });
    checkOwner(classroom?.teacherId, params.teacherId);
    return readAttendance(this.prisma, params.classroomSessionId);
  }

  async summary(params: OwnClass): Promise<AttendanceSummary> {
    return attendanceSummary(await this.list(params));
  }

  /** The attendance report as a CSV file, in any class state (T21.05). */
  async export(
    params: OwnClass & { timeZone: string },
  ): Promise<{ fileName: string; csv: string }> {
    const attendance = await this.list(params);
    const { title, openedAt, createdAt } =
      await this.prisma.classroomSession.findUniqueOrThrow({
        where: { id: params.classroomSessionId },
        select: { title: true, openedAt: true, createdAt: true },
      });
    return {
      fileName: attendanceFileName({
        title,
        date: openedAt ?? createdAt,
        finalised: attendance.finalisedAt !== null,
        timeZone: params.timeZone,
      }),
      csv: attendanceCsv(attendance, params.timeZone),
    };
  }

  match(
    params: OwnStudent & { participantId: string },
  ): Promise<StudentAttendance> {
    const { teacherId, classroomSessionId, rosterEntryId, participantId } =
      params;
    return this.withStudent(params, async (tx, student) => {
      const guest = await tx.participant.findFirst({
        where: { id: participantId, classroomSessionId },
        select: { admittedAt: true },
      });
      if (!guest) throw new NotFoundException(attendanceError('NOT_FOUND'));
      if (!guest.admittedAt) {
        throw new ConflictException(attendanceError('NOT_ADMITTED'));
      }
      if (student.participantId === participantId) return false;
      const guestIsMatched = await tx.attendanceRecord.count({
        where: {
          classroomSessionId,
          participantId,
          rosterEntry: { removedAt: null },
        },
      });
      if (student.participantId || guestIsMatched) {
        throw new ConflictException(attendanceError('ALREADY_MATCHED'));
      }

      const key = { classroomSessionId, rosterEntryId };
      await tx.attendanceRecord.upsert({
        where: { classroomSessionId_rosterEntryId: key },
        create: { ...key, participantId, automaticStatus: 'PENDING' },
        update: { participantId },
      });
      // Fills in the time and the status.
      await syncAttendance(tx, classroomSessionId);
      await auditClassroom(
        tx,
        teacherId,
        classroomSessionId,
        'MATCH_ATTENDANCE',
      );
      return true;
    });
  }

  /** Asking again returns the attendance and changes nothing (T16.38). */
  finalise(params: OwnClass): Promise<AttendanceResponse> {
    const { teacherId, classroomSessionId } = params;
    return this.withClass(params, async (tx) => {
      const classroom = await tx.classroomSession.findUniqueOrThrow({
        where: { id: classroomSessionId },
        select: {
          classroomState: true,
          openedAt: true,
          attendanceFinalisedAt: true,
        },
      });
      if (!classroom.attendanceFinalisedAt) {
        // TODO(D27): the classroom state vocabulary is a candidate set.
        if (classroom.classroomState !== 'ENDED') {
          throw new ConflictException(attendanceError('CLASS_NOT_ENDED'));
        }
        if (!classroom.openedAt) {
          throw new ConflictException(attendanceError('CLASS_CANCELLED'));
        }
        await tx.classroomSession.update({
          where: { id: classroomSessionId },
          data: {
            attendanceFinalisedAt: new Date(),
            attendanceFinalisedBy: teacherId,
          },
        });
        await syncAttendance(tx, classroomSessionId);
        await auditClassroom(
          tx,
          teacherId,
          classroomSessionId,
          'FINALISE_ATTENDANCE',
        );
      }
      return {
        value: await readAttendance(tx, classroomSessionId),
        changed: !classroom.attendanceFinalisedAt,
      };
    });
  }

  /** Allowed before and after finalising; the automatic result stays. */
  correct(
    params: OwnStudent & { input: CorrectAttendanceRequest },
  ): Promise<StudentAttendance> {
    const { teacherId, classroomSessionId, rosterEntryId, input } = params;
    return this.withStudent(params, async (tx, student) => {
      if (student.status === input.status) {
        // The same request again, such as a double click.
        if (student.correction?.reason === input.reason) return false;
        throw new ConflictException(attendanceError('STATUS_UNCHANGED'));
      }
      const key = { classroomSessionId, rosterEntryId };
      const correction = {
        correctedStatus: input.status,
        correctionReason: input.reason,
        correctedBy: teacherId,
        correctedAt: new Date(),
      };
      // Not an upsert: PostgreSQL would check the row it tries to insert
      // first, and a Present or Late row needs its guest and time.
      const saved = await tx.attendanceRecord.updateMany({
        where: key,
        data: correction,
      });
      if (!saved.count) {
        await tx.attendanceRecord.create({
          data: { ...key, ...correction, automaticStatus: 'PENDING' },
        });
      }
      await auditClassroom(
        tx,
        teacherId,
        classroomSessionId,
        'CORRECT_ATTENDANCE',
        {
          rosterEntryId,
          oldStatus: student.status,
          newStatus: input.status,
          reason: input.reason,
        },
      );
      return true;
    });
  }

  /** Goes back to the automatic result (UI22). */
  undoCorrection(params: OwnStudent): Promise<StudentAttendance> {
    const { teacherId, classroomSessionId, rosterEntryId } = params;
    return this.withStudent(params, async (tx, student) => {
      if (!student.correction) return false;
      await tx.attendanceRecord.update({
        where: {
          classroomSessionId_rosterEntryId: {
            classroomSessionId,
            rosterEntryId,
          },
        },
        data: {
          correctedStatus: null,
          correctionReason: null,
          correctedBy: null,
          correctedAt: null,
        },
      });
      await auditClassroom(
        tx,
        teacherId,
        classroomSessionId,
        'UNDO_ATTENDANCE_CORRECTION',
        {
          rosterEntryId,
          oldStatus: student.status,
          newStatus: student.automaticStatus,
          reason: student.correction.reason,
        },
      );
      return true;
    });
  }

  /** Changes one student on the list and returns their new attendance. */
  private withStudent(
    params: OwnStudent,
    change: (
      tx: Prisma.TransactionClient,
      student: StudentAttendance,
    ) => Promise<boolean>,
  ): Promise<StudentAttendance> {
    return this.withClass(params, async (tx) => {
      const find = async () =>
        (await readAttendance(tx, params.classroomSessionId)).students.find(
          (student) => student.rosterEntryId === params.rosterEntryId,
        );
      const student = await find();
      if (!student) throw new NotFoundException(attendanceError('NOT_FOUND'));
      const changed = await change(tx, student);
      return { value: changed ? (await find())! : student, changed };
    });
  }

  /**
   * Runs a change with the teacher's class row locked until commit, the lock
   * admission and the roster use too, so changes run one after another.
   */
  private async withClass<T>(
    { teacherId, classroomSessionId }: OwnClass,
    change: (
      tx: Prisma.TransactionClient,
    ) => Promise<{ value: T; changed: boolean }>,
  ): Promise<T> {
    const result = await this.prisma.$transaction(async (tx) => {
      const [classroom] = await tx.$queryRaw<{ teacher_id: string }[]>`
        SELECT teacher_id FROM classroom_sessions
        WHERE id = ${classroomSessionId}::uuid FOR UPDATE`;
      checkOwner(classroom?.teacher_id, teacherId);
      return change(tx);
    });
    if (result.changed)
      await this.realtime.notifyAttendance(classroomSessionId);
    return result.value;
  }
}
