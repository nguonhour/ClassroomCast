import type {
  AttendanceResponse,
  AttendanceStatus,
  StudentAttendance,
} from '@classroomcast/shared';
import {
  attendanceCsv,
  attendanceFileName,
  attendanceSummary,
} from './attendance-report';

const student = (
  status: AttendanceStatus,
  changes: Partial<StudentAttendance> = {},
): StudentAttendance => ({
  rosterEntryId: 'entry',
  name: 'Bopha Heng',
  studentReference: null,
  status,
  automaticStatus: status,
  correction: null,
  participantId: null,
  joinedAs: null,
  firstRequestedAt: null,
  waiting: false,
  ...changes,
});

const correctedTo = (status: 'PRESENT' | 'LATE' | 'ABSENT') => ({
  status,
  correction: {
    status,
    reason: 'Arrived with a broken laptop',
    correctedBy: 'Sokha Chea',
    correctedAt: '2026-12-06T02:40:00.000Z',
  },
});

const attendance = (
  students: StudentAttendance[],
  changes: Partial<AttendanceResponse> = {},
): AttendanceResponse => ({
  classState: 'ENDED',
  openedAt: '2026-12-06T01:02:00.000Z',
  onTimeUntil: '2026-12-06T01:17:00.000Z',
  finalisedAt: null,
  students,
  unmatched: [],
  ...changes,
});

describe('attendanceSummary (T21.04)', () => {
  it('counts the result that applies, and leaves unmatched guests out', () => {
    const summary = attendanceSummary(
      attendance(
        [
          student('PRESENT'),
          student('LATE'),
          student('PENDING'),
          student('PENDING', correctedTo('PRESENT')),
          student('PENDING', correctedTo('ABSENT')),
          student('PRESENT'),
        ],
        {
          unmatched: [
            {
              participantId: 'guest',
              displayName: 'Lina',
              studentReference: null,
              requestedAt: '2026-12-06T01:03:00.000Z',
            },
          ],
        },
      ),
    );
    expect(summary).toEqual({
      classState: 'ENDED',
      openedAt: '2026-12-06T01:02:00.000Z',
      onTimeUntil: '2026-12-06T01:17:00.000Z',
      finalisedAt: null,
      expected: 6,
      present: 3,
      late: 1,
      pending: 1,
      absent: 1,
      attendedPercent: 67,
      corrected: 2,
      unmatched: 1,
    });
  });

  it('is all zero for a class with no expected students', () => {
    expect(attendanceSummary(attendance([]))).toMatchObject({
      expected: 0,
      attendedPercent: 0,
    });
  });
});

describe('attendanceCsv (T21.05)', () => {
  const lines = (students: StudentAttendance[], timeZone = 'UTC') =>
    attendanceCsv(attendance(students), timeZone)
      .replace(/^\uFEFF/, '')
      .split('\r\n');

  it('has the columns of the report, with times in the given zone', () => {
    const csv = attendanceCsv(
      attendance([
        student('PRESENT', {
          studentReference: 'WPA-008',
          firstRequestedAt: '2026-12-06T01:02:31.900Z',
        }),
        student('ABSENT', {
          name: 'ដារា គឹម',
          automaticStatus: 'LATE',
          ...correctedTo('ABSENT'),
          firstRequestedAt: '2026-12-06T17:00:00.000Z',
        }),
      ]),
      'Asia/Phnom_Penh',
    );
    expect(csv).toBe(
      '\uFEFF' +
        '"#","Student","Reference","First valid request (Asia/Phnom_Penh)","Status","Corrected"\r\n' +
        '"1","Bopha Heng","WPA-008","2026-12-06 08:02:31","Present",""\r\n' +
        '"2","ដារា គឹម","","2026-12-07 00:00:00","Absent","Yes (was Late)"\r\n',
    );
  });

  it('keeps commas and quotes inside one field', () => {
    const [, row] = lines([student('PENDING', { name: 'Kim, "Dara"' })]);
    expect(row).toBe('"1","Kim, ""Dara""","","","Pending",""');
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '  =1+1', '＝1+1'])(
    'never lets a spreadsheet run the name %s',
    (name) => {
      const [, row] = lines([student('PENDING', { name })]);
      expect(row).toBe(`"1","'${name}","","","Pending",""`);
    },
  );
});

describe('attendanceFileName (T21.05)', () => {
  const name = (title: string, finalised = true, timeZone = 'UTC') =>
    attendanceFileName({
      title,
      date: new Date('2026-12-06T18:00:00Z'),
      finalised,
      timeZone,
    });

  it('names the class and its date in the given zone', () => {
    expect(name('Web Programming — Group A')).toBe(
      'attendance-web-programming-group-a-2026-12-06.csv',
    );
    expect(name('Lab', true, 'Asia/Phnom_Penh')).toBe(
      'attendance-lab-2026-12-07.csv',
    );
  });

  it('says when the results are not final', () => {
    expect(name('Lab', false)).toBe(
      'attendance-lab-2026-12-06-provisional.csv',
    );
  });

  it('keeps Khmer titles and drops path characters', () => {
    expect(name('../គណិតវិទ្យា/1')).toBe('attendance-គណិតវិទ្យា-1-2026-12-06.csv');
    expect(name('—')).toBe('attendance-2026-12-06.csv');
  });
});
