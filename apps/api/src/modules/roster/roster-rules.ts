import type {
  RosterImportRow,
  RosterImportRowError,
} from '@classroomcast/shared';
import { parse } from 'csv-parse/sync';

export const MAX_ROSTER_NAME_LENGTH = 200;
/** Two to four letters, a dash and three digits, after upper-casing (UI20). */
export const STUDENT_REFERENCE = /^[A-Z]{2,4}-\d{3}$/;
/** PostgreSQL text cannot hold NUL, and a name is always one line. */
export const NAME_CHARACTERS = /^\P{Cc}*$/u;

const NAME_HEADERS = ['name', 'fullname', 'studentname'];
const REFERENCE_HEADERS = [
  'studentref',
  'studentreference',
  'reference',
  'ref',
];

type RosterStudent = { name: string; studentReference: string | null };
export type CsvRow = RosterStudent & { line: number };

/**
 * A reference as a student types it when joining (UI12): any letter case, and
 * the dash may be missing. `undefined` stays `undefined`; blank is `null`.
 * Check the result against `STUDENT_REFERENCE`.
 */
export function typedReference(
  text: string | null | undefined,
): string | null | undefined {
  if (text == null) return text;
  const reference = text.trim().toUpperCase();
  return reference.replace(/^([A-Z]+)(\d+)$/, '$1-$2') || null;
}

/** Two names are the same when only letter case or spacing differs. */
export const nameKey = (name: string) =>
  name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Whether `student` may sit on a list beside `others` (UI20): references are
 * unique, and a repeated name needs a reference to tell the two apart.
 */
export function rosterConflict(
  student: RosterStudent,
  others: RosterStudent[],
): 'DUPLICATE_REFERENCE' | 'NAME_NEEDS_REFERENCE' | null {
  if (student.studentReference) {
    return others.some((o) => o.studentReference === student.studentReference)
      ? 'DUPLICATE_REFERENCE'
      : null;
  }
  const key = nameKey(student.name);
  return others.some((o) => nameKey(o.name) === key)
    ? 'NAME_NEEDS_REFERENCE'
    : null;
}

/**
 * Reads the rows of a roster file: name, then an optional student reference.
 * A header row may name the columns in any order. Returns `null` when the
 * file is not a UTF-8 CSV, so a name is never saved with broken letters.
 */
export function readRosterCsv(file: Uint8Array): CsvRow[] | null {
  let records: { record: string[]; info: { lines: number } }[];
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(file);
    if (text.includes('\0')) return null;
    records = parse(text, {
      // Excel writes ";" instead of "," in some regions.
      delimiter: [',', ';'],
      info: true,
      relax_column_count: true,
      relax_quotes: true,
      skip_records_with_empty_values: true,
      trim: true,
    }) as unknown as typeof records;
  } catch {
    return null;
  }

  const header = (records[0]?.record ?? []).map((cell) =>
    cell.toLowerCase().replace(/[^a-z]/g, ''),
  );
  const named = header.findIndex((cell) => NAME_HEADERS.includes(cell));
  const hasHeader = named !== -1;
  const nameColumn = hasHeader ? named : 0;
  const referenceColumn = hasHeader
    ? header.findIndex((cell) => REFERENCE_HEADERS.includes(cell))
    : 1;

  return records.slice(hasHeader ? 1 : 0).map(({ record, info }) => ({
    line: info.lines,
    name: record[nameColumn] ?? '',
    studentReference: record[referenceColumn]?.toUpperCase() || null,
  }));
}

/**
 * Sorts the rows of a file into new, already listed and invalid (UI21).
 * `listedIds` are the current entries the file names; a replace keeps only
 * those.
 */
export function checkRosterRows(
  rows: CsvRow[],
  roster: (RosterStudent & { id: string })[],
): { rows: RosterImportRow[]; listedIds: Set<string> } {
  const names = new Set<string>();
  const references = new Set<string>();
  const listedIds = new Set<string>();

  const errorOf = (row: CsvRow): RosterImportRowError | null => {
    if (!row.name) return 'NAME_REQUIRED';
    if (
      row.name.length > MAX_ROSTER_NAME_LENGTH ||
      !NAME_CHARACTERS.test(row.name)
    ) {
      return 'INVALID_NAME';
    }
    if (row.studentReference) {
      if (!STUDENT_REFERENCE.test(row.studentReference)) {
        return 'INVALID_REFERENCE';
      }
      return references.has(row.studentReference) ? 'REPEATED_IN_FILE' : null;
    }
    return names.has(nameKey(row.name)) ? 'REPEATED_IN_FILE' : null;
  };

  const findListed = (row: CsvRow) => {
    if (row.studentReference) {
      return roster.find((r) => r.studentReference === row.studentReference);
    }
    const sameName = roster.filter(
      (r) => nameKey(r.name) === nameKey(row.name),
    );
    return sameName.find((r) => !r.studentReference) ?? sameName[0];
  };

  const checked = rows.map((row): RosterImportRow => {
    const error = errorOf(row);
    if (error) return { ...row, result: 'INVALID', error };
    names.add(nameKey(row.name));
    if (row.studentReference) references.add(row.studentReference);
    const listed = findListed(row);
    if (!listed) return { ...row, result: 'NEW', error: null };
    listedIds.add(listed.id);
    return { ...row, result: 'ALREADY_LISTED', error: null };
  });
  return { rows: checked, listedIds };
}
