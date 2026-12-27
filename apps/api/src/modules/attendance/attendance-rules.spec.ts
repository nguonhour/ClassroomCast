import {
  automaticStatus,
  matchGuests,
  rosterEntryFor,
} from './attendance-rules';

const at = (time: string) => new Date(`2026-12-27T${time}Z`);
const OPENED = at('08:02:00');

const student = (
  id: string,
  name: string,
  studentReference: string | null = null,
) => ({ id, name, studentReference });

const guest = (
  id: string,
  displayName: string | null,
  studentReference: string | null = null,
  requestedAt = at('08:05:00'),
) => ({ id, displayName, studentReference, requestedAt });

describe('automaticStatus (T16.26–T16.28)', () => {
  const status = (requestedAt: Date | null, finalised = false) =>
    automaticStatus({ openedAt: OPENED, requestedAt, finalised });

  it('is Present up to and including 15:00 after the start', () => {
    expect(status(at('08:02:00'))).toBe('PRESENT');
    expect(status(at('08:17:00'))).toBe('PRESENT');
  });

  it('is Late from the first moment after 15:00', () => {
    expect(status(at('08:17:00.001'))).toBe('LATE');
  });

  it('is Present when the student asked before the class started', () => {
    expect(status(at('07:55:00'))).toBe('PRESENT');
  });

  it('is Pending without a matched guest, and Absent once finalised', () => {
    expect(status(null)).toBe('PENDING');
    expect(status(null, true)).toBe('ABSENT');
  });

  it('keeps Present and Late when finalised', () => {
    expect(status(at('08:10:00'), true)).toBe('PRESENT');
    expect(status(at('08:20:00'), true)).toBe('LATE');
  });
});

describe('rosterEntryFor (T16.25)', () => {
  const roster = [
    student('r1', 'Bopha Heng', 'WPA-001'),
    student('r2', 'Sok Dara', 'WPA-002'),
    student('r3', 'Sok Dara', 'WPA-003'),
    student('r4', 'សុខ ចាន់'),
  ];
  const entryId = (displayName: string | null, reference?: string) =>
    rosterEntryFor(guest('g', displayName, reference), roster)?.id;

  it('matches on the student reference, whatever name was typed', () => {
    expect(entryId('Lina', 'WPA-003')).toBe('r3');
  });

  it('does not fall back to the name when the reference is unknown', () => {
    expect(entryId('Bopha Heng', 'WPA-099')).toBeUndefined();
  });

  it('matches on the exact name, ignoring letter case and spacing', () => {
    expect(entryId(' bopha  HENG ')).toBe('r1');
    expect(entryId('សុខ ចាន់')).toBe('r4');
    expect(entryId('Bopha')).toBeUndefined();
  });

  it('leaves a name shared by two students to the teacher', () => {
    expect(entryId('Sok Dara')).toBeUndefined();
  });

  it('does not match a guest with no name', () => {
    expect(entryId(null)).toBeUndefined();
  });
});

describe('matchGuests (T16.25, T16.38)', () => {
  const roster = [student('r1', 'Bopha Heng'), student('r2', 'Rithy Sok')];
  const match = (
    guests: ReturnType<typeof guest>[],
    current: [string, string][] = [],
  ) => Object.fromEntries(matchGuests(roster, guests, new Map(current)));

  it('gives a student the guest who asked first', () => {
    const later = guest('g1', 'Bopha Heng', null, at('08:20:00'));
    const first = guest('g2', 'Bopha Heng', null, at('08:04:00'));
    expect(match([later, first])).toEqual({ r1: 'g2' });
  });

  it('moves a student to a guest let in later who asked earlier', () => {
    const later = guest('g1', 'Bopha Heng', null, at('08:20:00'));
    const first = guest('g2', 'Bopha Heng', null, at('08:04:00'));
    expect(match([later, first], [['r1', 'g1']])).toEqual({ r1: 'g2' });
  });

  it("keeps the teacher's match over an earlier guest with the right name", () => {
    const chosen = guest('g1', 'Lina', null, at('08:20:00'));
    const named = guest('g2', 'Bopha Heng', null, at('08:04:00'));
    expect(match([chosen, named], [['r1', 'g1']])).toEqual({ r1: 'g1' });
  });

  it('never counts one guest for two students', () => {
    // The teacher matched this guest to r2; their name also fits r1.
    const bopha = guest('g1', 'Bopha Heng');
    expect(match([bopha], [['r2', 'g1']])).toEqual({ r2: 'g1' });
  });
});
