import type { AttendanceStatus } from '@classroomcast/shared';
import { nameKey } from '../roster/roster-rules';

/** MVP-D06: on time up to and including 15:00 after the class started. */
export const ON_TIME_MS = 15 * 60_000;

type Student = { id: string; name: string; studentReference: string | null };
type Guest = {
  id: string;
  displayName: string | null;
  studentReference: string | null;
  requestedAt: Date;
};

/**
 * The automatic result of one expected student (D32). `requestedAt` is the
 * matched guest's first valid join request, or `null` when nobody is matched.
 */
export function automaticStatus(params: {
  openedAt: Date | null;
  requestedAt: Date | null;
  finalised: boolean;
}): AttendanceStatus {
  const { openedAt, requestedAt, finalised } = params;
  if (!requestedAt) return finalised ? 'ABSENT' : 'PENDING';
  // Asking before the class starts is on time.
  return !openedAt || requestedAt.getTime() <= openedAt.getTime() + ON_TIME_MS
    ? 'PRESENT'
    : 'LATE';
}

/**
 * The expected student a guest matches without the teacher's help (UI20): by
 * student reference when the guest gave one, otherwise by exact name. An
 * unknown reference or a name two students share is left to the teacher.
 */
export function rosterEntryFor<S extends Student>(
  guest: Omit<Guest, 'requestedAt'>,
  roster: S[],
): S | undefined {
  if (guest.studentReference) {
    return roster.find((s) => s.studentReference === guest.studentReference);
  }
  if (!guest.displayName) return undefined;
  const key = nameKey(guest.displayName);
  const sameName = roster.filter((s) => nameKey(s.name) === key);
  return sameName.length === 1 ? sameName[0] : undefined;
}

/**
 * Matches admitted guests to expected students. `current` and the result map
 * a roster entry ID to a guest ID. A match is kept, with one exception: when
 * two guests both match a student by reference or name, the one who asked
 * first counts (MVP-D05). A match only the teacher could make always stays.
 */
export function matchGuests(
  roster: Student[],
  guests: Guest[],
  current: ReadonlyMap<string, string>,
): Map<string, string> {
  const matches = new Map(current);
  const taken = new Set(current.values());
  const byId = new Map(guests.map((guest) => [guest.id, guest]));
  const oldestFirst = guests
    .filter((guest) => !taken.has(guest.id))
    .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());

  for (const guest of oldestFirst) {
    const student = rosterEntryFor(guest, roster);
    if (!student) continue;
    const matched = byId.get(matches.get(student.id) ?? '');
    if (
      !matched ||
      (guest.requestedAt < matched.requestedAt &&
        rosterEntryFor(matched, roster)?.id === student.id)
    ) {
      matches.set(student.id, guest.id);
    }
  }
  return matches;
}
