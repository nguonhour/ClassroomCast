import { checkRosterRows, readRosterCsv, rosterConflict } from './roster-rules';

const csv = (text: string) => readRosterCsv(Buffer.from(text));
const student = (name: string, studentReference: string | null = null) => ({
  name,
  studentReference,
});

describe('readRosterCsv', () => {
  it('reads name and reference by position without a header', () => {
    expect(csv('Bopha Heng,wpa-001\nPisey Lach\n')).toEqual([
      { line: 1, name: 'Bopha Heng', studentReference: 'WPA-001' },
      { line: 2, name: 'Pisey Lach', studentReference: null },
    ]);
  });

  it('follows the header when the columns are in another order', () => {
    expect(csv('No,student_ref,Full name\n1,WPA-001,Bopha Heng')).toEqual([
      { line: 2, name: 'Bopha Heng', studentReference: 'WPA-001' },
    ]);
  });

  it('reads no reference when the header does not name that column', () => {
    expect(csv('name,class\nBopha Heng,A')).toEqual([
      { line: 2, name: 'Bopha Heng', studentReference: null },
    ]);
  });

  it('reads an Excel file: BOM, CRLF, semicolons and empty trailing rows', () => {
    expect(csv('\uFEFFname;student_ref\r\nសុខ ដារ៉ា;WPA-001\r\n;\r\n')).toEqual([
      { line: 2, name: 'សុខ ដារ៉ា', studentReference: 'WPA-001' },
    ]);
  });

  it('keeps commas and quotes inside a quoted name', () => {
    expect(csv('"Heng, ""Bo"" Bopha",WPA-001')).toEqual([
      { line: 1, name: 'Heng, "Bo" Bopha', studentReference: 'WPA-001' },
    ]);
  });

  it('refuses text that is not UTF-8, NUL bytes and an unclosed quote', () => {
    expect(readRosterCsv(Buffer.from('Ren\xe9,WPA-001', 'latin1'))).toBeNull();
    expect(csv('PK\0\0')).toBeNull();
    expect(csv('"Bopha Heng,WPA-001\nPisey')).toBeNull();
  });

  it('returns no rows for an empty file or only a header', () => {
    expect(csv('')).toEqual([]);
    expect(csv('name,student_ref\n')).toEqual([]);
  });
});

describe('rosterConflict', () => {
  it('refuses a reference another student has', () => {
    expect(
      rosterConflict(student('Nita', 'WPA-001'), [student('Bopha', 'WPA-001')]),
    ).toBe('DUPLICATE_REFERENCE');
  });

  it('asks for a reference when the name is listed, ignoring case and spacing', () => {
    expect(
      rosterConflict(student('nita  CHHUN'), [
        student('Nita Chhun', 'WPA-001'),
      ]),
    ).toBe('NAME_NEEDS_REFERENCE');
  });

  it('allows a repeated name that has its own reference', () => {
    expect(
      rosterConflict(student('Nita Chhun', 'WPA-002'), [student('Nita Chhun')]),
    ).toBeNull();
  });
});

describe('checkRosterRows', () => {
  const check = (
    text: string,
    roster: Parameters<typeof checkRosterRows>[1] = [],
  ) => checkRosterRows(csv(text)!, roster);
  const summary = (result: ReturnType<typeof check>) =>
    result.rows.map((row) => row.error ?? row.result);

  it('sorts the UI21 sample file', () => {
    const roster = [
      { id: 'r1', ...student('Bopha Heng', 'WPA-001') },
      { id: 'r2', ...student('Chanthy Mao', 'WPA-002') },
      { id: 'r3', ...student('Rithy Sok', 'WPA-003') },
    ];
    const result = check(
      'name,student_ref\nBopha Heng,WPA-001\nChanthy Mao,WPA-002\nSreymao Kheang,WPA-051\nNita Chhun,WPA-052\nNita Chhun,WPA-052\n,WPA-053\nRangsey Nov,53\nPisey Lach,\nRithy Sok,WPA-003',
      roster,
    );
    expect(summary(result)).toEqual([
      'ALREADY_LISTED',
      'ALREADY_LISTED',
      'NEW',
      'NEW',
      'REPEATED_IN_FILE',
      'NAME_REQUIRED',
      'INVALID_REFERENCE',
      'NEW',
      'ALREADY_LISTED',
    ]);
    expect(result.rows[6]).toMatchObject({ line: 8, name: 'Rangsey Nov' });
    expect([...result.listedIds]).toEqual(['r1', 'r2', 'r3']);
  });

  it('does not let an invalid row block a later valid one', () => {
    expect(summary(check(',WPA-053\nNita Chhun,WPA-053'))).toEqual([
      'NAME_REQUIRED',
      'NEW',
    ]);
  });

  it('refuses names that are too long or hold a line break', () => {
    expect(summary(check(`${'a'.repeat(201)}\n"Nita\nChhun"`))).toEqual([
      'INVALID_NAME',
      'INVALID_NAME',
    ]);
  });

  it('refuses a repeated name with no reference, but not one with its own', () => {
    expect(
      summary(check('Nita Chhun\nNita Chhun\nNita Chhun,WPA-052')),
    ).toEqual(['NEW', 'REPEATED_IN_FILE', 'NEW']);
  });

  it('matches a row with no reference to the listed student who has none first', () => {
    const result = check('Nita Chhun', [
      { id: 'with', ...student('Nita Chhun', 'WPA-052') },
      { id: 'without', ...student('Nita Chhun') },
    ]);
    expect([...result.listedIds]).toEqual(['without']);
  });
});
