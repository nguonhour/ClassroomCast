import type {
  AttendanceResponse,
  AttendanceStatus,
  AttendanceSummary,
} from '@classroomcast/shared';

/** The labels of UI23. */
const STATUS_LABEL: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  PENDING: 'Pending',
  ABSENT: 'Absent',
};

/** The totals of one class (T21.04). Unmatched guests are not expected. */
export function attendanceSummary(
  attendance: AttendanceResponse,
): AttendanceSummary {
  const { students, unmatched, ...times } = attendance;
  const count = (status: AttendanceStatus) =>
    students.filter((student) => student.status === status).length;
  const expected = students.length;
  const present = count('PRESENT');
  const late = count('LATE');
  return {
    ...times,
    expected,
    present,
    late,
    pending: count('PENDING'),
    absent: count('ABSENT'),
    attendedPercent: expected
      ? Math.round(((present + late) * 100) / expected)
      : 0,
    corrected: students.filter((student) => student.correction).length,
    unmatched: unmatched.length,
  };
}

/** `2026-12-06 08:02:31`, which spreadsheets read as a date and time. */
const localTime = (time: Date, timeZone: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(time);

/**
 * One quoted field. Names come from people, so text that a spreadsheet would
 * run as a formula gets a leading apostrophe.
 */
function field(value: string | number): string {
  const text = String(value);
  const safe = /^\s*[=+\-@＝＋－＠]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * The table of the attendance report (UI23, T21.05) in roster order. It
 * starts with a byte order mark: without one Excel breaks Khmer letters.
 */
export function attendanceCsv(
  { students }: AttendanceResponse,
  timeZone: string,
): string {
  const rows = [
    [
      '#',
      'Student',
      'Reference',
      `First valid request (${timeZone})`,
      'Status',
      'Corrected',
    ],
    ...students.map((student, index) => [
      index + 1,
      student.name,
      student.studentReference ?? '',
      student.firstRequestedAt
        ? localTime(new Date(student.firstRequestedAt), timeZone)
        : '',
      STATUS_LABEL[student.status],
      student.correction
        ? `Yes (was ${STATUS_LABEL[student.automaticStatus]})`
        : '',
    ]),
  ];
  return (
    '\uFEFF' + rows.map((row) => row.map(field).join(',') + '\r\n').join('')
  );
}

/** Such as `attendance-web-programming-a-2026-12-06.csv` (UI23). */
export function attendanceFileName(params: {
  title: string;
  date: Date;
  finalised: boolean;
  timeZone: string;
}): string {
  const title = params.title
    .toLowerCase()
    .slice(0, 80)
    // Marks are part of Khmer words.
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
  const parts = [
    'attendance',
    title,
    localTime(params.date, params.timeZone).slice(0, 10),
    params.finalised ? '' : 'provisional',
  ];
  return `${parts.filter(Boolean).join('-')}.csv`;
}
