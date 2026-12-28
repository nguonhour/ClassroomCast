import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AddRosterEntryRequest,
  EditRosterEntryRequest,
  RosterEntry,
  RosterEntrySource,
  RosterErrorCode,
  RosterImportMode,
  RosterImportResponse,
} from '@classroomcast/shared';
import type { Prisma } from '@prisma/client';
import { RealtimeServer } from '../realtime/realtime.server';
import { PrismaService } from '../../common/database/prisma.service';
import { syncAttendance } from '../attendance/attendance-sync';
import { auditClassroom } from '../audit/classroom-audit';
import { checkRosterRows, readRosterCsv, rosterConflict } from './roster-rules';

const ENTRY = {
  id: true,
  name: true,
  studentReference: true,
  source: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ExpectedRosterEntrySelect;

type EntryRow = Prisma.ExpectedRosterEntryGetPayload<{ select: typeof ENTRY }>;
type RosterClass = { teacherId: string; classroomSessionId: string };

export const rosterError = (code: RosterErrorCode, message?: string) => ({
  code,
  message,
});

function toEntry(row: EntryRow): RosterEntry {
  return {
    rosterEntryId: row.id,
    name: row.name,
    studentReference: row.studentReference,
    source: row.source as RosterEntrySource,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function checkOwner(owner: string | undefined, teacherId: string) {
  if (!owner) throw new NotFoundException(rosterError('NOT_FOUND'));
  if (owner !== teacherId) {
    throw new ForbiddenException(rosterError('ACCESS_DENIED'));
  }
}

function checkConflict(
  student: { name: string; studentReference: string | null },
  others: EntryRow[],
) {
  const conflict = rosterConflict(student, others);
  if (conflict) throw new ConflictException(rosterError(conflict));
}

const activeEntries = (
  db: Prisma.TransactionClient,
  classroomSessionId: string,
) =>
  db.expectedRosterEntry.findMany({
    where: { classroomSessionId, removedAt: null },
    orderBy: [{ createdAt: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    select: ENTRY,
  });

/**
 * The owning teacher keeps the list of students expected in a class
 * (T16.20–T16.24). The staff role is checked by the controller guard first.
 *
 * The list can change in any class state until attendance is finalised, which
 * locks it (T16.28). Every change updates the attendance of the class.
 */
@Injectable()
export class RosterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeServer,
  ) {}

  async list(params: RosterClass): Promise<RosterEntry[]> {
    const classroom = await this.prisma.classroomSession.findUnique({
      where: { id: params.classroomSessionId },
      select: { teacherId: true },
    });
    checkOwner(classroom?.teacherId, params.teacherId);
    const rows = await activeEntries(this.prisma, params.classroomSessionId);
    return rows.map(toEntry);
  }

  add(
    params: RosterClass & { input: AddRosterEntryRequest },
  ): Promise<RosterEntry> {
    const { teacherId, classroomSessionId } = params;
    const student = {
      name: params.input.name,
      studentReference: params.input.studentReference || null,
    };
    return this.withRoster(params, async (tx, roster) => {
      checkConflict(student, roster);
      const row = await tx.expectedRosterEntry.create({
        data: {
          ...student,
          classroomSessionId,
          source: 'MANUAL',
          createdBy: teacherId,
        },
        select: ENTRY,
      });
      await this.recordChange(tx, params, 'ADD_ROSTER_ENTRY');
      return { value: toEntry(row), changed: true };
    });
  }

  edit(
    params: RosterClass & {
      rosterEntryId: string;
      input: EditRosterEntryRequest;
    },
  ): Promise<RosterEntry> {
    const { rosterEntryId, input } = params;
    return this.withRoster(params, async (tx, roster) => {
      const current = roster.find((entry) => entry.id === rosterEntryId);
      if (!current) throw new NotFoundException(rosterError('NOT_FOUND'));
      const student = {
        name: input.name ?? current.name,
        studentReference:
          input.studentReference === undefined
            ? current.studentReference
            : input.studentReference || null,
      };
      if (
        student.name === current.name &&
        student.studentReference === current.studentReference
      ) {
        return { value: toEntry(current), changed: false };
      }
      checkConflict(
        student,
        roster.filter((entry) => entry.id !== rosterEntryId),
      );
      const row = await tx.expectedRosterEntry.update({
        where: { id: rosterEntryId },
        data: student,
        select: ENTRY,
      });
      await this.recordChange(tx, params, 'EDIT_ROSTER_ENTRY');
      return { value: toEntry(row), changed: true };
    });
  }

  /** Takes a student off the list. The row and its attendance stay (D32). */
  remove(params: RosterClass & { rosterEntryId: string }): Promise<void> {
    const { teacherId, rosterEntryId } = params;
    return this.withRoster(params, async (tx, roster) => {
      if (!roster.some((entry) => entry.id === rosterEntryId)) {
        throw new NotFoundException(rosterError('NOT_FOUND'));
      }
      await tx.expectedRosterEntry.update({
        where: { id: rosterEntryId },
        data: { removedAt: new Date(), removedBy: teacherId },
      });
      await this.recordChange(tx, params, 'REMOVE_ROSTER_ENTRY');
      return { value: undefined, changed: true };
    });
  }

  async importCsv(
    params: RosterClass & {
      file: Uint8Array;
      mode: RosterImportMode;
      dryRun: boolean;
    },
  ): Promise<RosterImportResponse> {
    const { teacherId, classroomSessionId, mode, dryRun } = params;
    const fileRows = readRosterCsv(params.file);
    if (!fileRows?.length) {
      throw new BadRequestException(
        rosterError(
          'INVALID_CSV',
          fileRows ? 'The file has no students' : 'Expected a UTF-8 CSV file',
        ),
      );
    }

    return this.withRoster(params, async (tx, roster) => {
      const { rows, listedIds } = checkRosterRows(fileRows, roster);
      const added = rows.filter((row) => row.result === 'NEW');
      const alreadyListed = rows.filter(
        (row) => row.result === 'ALREADY_LISTED',
      ).length;
      const dropped =
        mode === 'REPLACE'
          ? roster.filter((entry) => !listedIds.has(entry.id))
          : [];
      const result = {
        dryRun,
        added: added.length,
        alreadyListed,
        invalid: rows.length - added.length - alreadyListed,
        removed: dropped.length,
        rows,
      };
      if (dryRun) return { value: result, changed: false };
      if (mode === 'REPLACE' && result.invalid === rows.length) {
        throw new BadRequestException(rosterError('NO_VALID_ROWS'));
      }
      if (!added.length && !dropped.length)
        return { value: result, changed: false };

      // Take students off first: a new row may reuse a freed reference.
      await tx.expectedRosterEntry.updateMany({
        where: { id: { in: dropped.map((entry) => entry.id) } },
        data: { removedAt: new Date(), removedBy: teacherId },
      });
      await tx.expectedRosterEntry.createMany({
        data: added.map(({ name, studentReference }) => ({
          name,
          studentReference,
          classroomSessionId,
          source: 'CSV',
          createdBy: teacherId,
        })),
      });
      await this.recordChange(tx, params, 'IMPORT_ROSTER');
      return { value: result, changed: true };
    });
  }

  /** Records a change to the list and updates attendance to match it. */
  private async recordChange(
    tx: Prisma.TransactionClient,
    { teacherId, classroomSessionId }: RosterClass,
    action: Parameters<typeof auditClassroom>[3],
  ) {
    await syncAttendance(tx, classroomSessionId);
    await auditClassroom(tx, teacherId, classroomSessionId, action);
  }

  /**
   * Runs a change against the current list of the teacher's class. The class
   * row stays locked until commit, so two changes cannot both pass the
   * duplicate checks.
   */
  private async withRoster<T>(
    { teacherId, classroomSessionId }: RosterClass,
    work: (
      tx: Prisma.TransactionClient,
      roster: EntryRow[],
    ) => Promise<{ value: T; changed: boolean }>,
  ): Promise<T> {
    const result = await this.prisma.$transaction(async (tx) => {
      const [classroom] = await tx.$queryRaw<
        { teacher_id: string; attendance_finalised_at: Date | null }[]
      >`
        SELECT teacher_id, attendance_finalised_at FROM classroom_sessions
        WHERE id = ${classroomSessionId}::uuid FOR UPDATE`;
      checkOwner(classroom?.teacher_id, teacherId);
      if (classroom.attendance_finalised_at) {
        throw new ConflictException(rosterError('ATTENDANCE_FINALISED'));
      }
      return work(tx, await activeEntries(tx, classroomSessionId));
    });
    if (result.changed)
      await this.realtime.notifyAttendance(classroomSessionId);
    return result.value;
  }
}
