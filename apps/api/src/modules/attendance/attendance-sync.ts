import type { Prisma } from '@prisma/client';
import { automaticStatus, matchGuests } from './attendance-rules';

/**
 * Brings the saved attendance of a class up to date with its expected roster
 * and the guests who were let in (T16.25–T16.28). Call it in the transaction
 * that changed either one, with the class row locked `FOR UPDATE`: the lock
 * is what keeps one guest from counting for two students.
 *
 * Running it again changes nothing (T16.38). A student with no saved record
 * is Pending; corrections are never touched.
 */
export async function syncAttendance(
  tx: Prisma.TransactionClient,
  classroomSessionId: string,
): Promise<void> {
  const roster = await tx.expectedRosterEntry.findMany({
    where: { classroomSessionId, removedAt: null },
    select: {
      id: true,
      name: true,
      studentReference: true,
      attendanceRecord: {
        select: {
          id: true,
          participantId: true,
          firstRequestedAt: true,
          automaticStatus: true,
        },
      },
    },
  });
  if (!roster.length) return;

  const classroom = await tx.classroomSession.findUniqueOrThrow({
    where: { id: classroomSessionId },
    select: { openedAt: true, attendanceFinalisedAt: true },
  });
  // Once let in, a guest counts even if they are removed or blocked later.
  const guests = await tx.participant.findMany({
    where: { classroomSessionId, admittedAt: { not: null } },
    select: {
      id: true,
      displayName: true,
      studentReference: true,
      requestedAt: true,
    },
  });

  const current = new Map<string, string>();
  for (const { id, attendanceRecord } of roster) {
    if (attendanceRecord?.participantId) {
      current.set(id, attendanceRecord.participantId);
    }
  }
  const matches = matchGuests(roster, guests, current);
  const requestedAt = new Map(guests.map((g) => [g.id, g.requestedAt]));

  const added: Prisma.AttendanceRecordCreateManyInput[] = [];
  for (const { id: rosterEntryId, attendanceRecord: saved } of roster) {
    const participantId = matches.get(rosterEntryId) ?? null;
    const firstRequestedAt = requestedAt.get(participantId ?? '') ?? null;
    const result = {
      participantId,
      firstRequestedAt,
      automaticStatus: automaticStatus({
        openedAt: classroom.openedAt,
        requestedAt: firstRequestedAt,
        finalised: classroom.attendanceFinalisedAt !== null,
      }),
    };
    if (!saved) {
      if (result.automaticStatus !== 'PENDING') {
        added.push({ classroomSessionId, rosterEntryId, ...result });
      }
    } else if (
      saved.participantId !== participantId ||
      saved.firstRequestedAt?.getTime() !== firstRequestedAt?.getTime() ||
      saved.automaticStatus !== result.automaticStatus
    ) {
      await tx.attendanceRecord.update({
        where: { id: saved.id },
        data: result,
      });
    }
  }
  if (added.length) await tx.attendanceRecord.createMany({ data: added });
}
