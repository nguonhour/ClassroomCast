import { containsText, pageArgs, pageQuery, toPage } from './page';

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

describe('toPage (T21.03)', () => {
  it('points at the last row while more remain, and at nothing on the last page', () => {
    expect(toPage(rows('a', 'b', 'c'), { limit: 2 })).toEqual({
      rows: rows('a', 'b'),
      nextCursor: 'b',
    });
    expect(toPage(rows('a', 'b'), { limit: 2 })).toEqual({
      rows: rows('a', 'b'),
      nextCursor: null,
    });
    expect(toPage([], { limit: 2 })).toEqual({ rows: [], nextCursor: null });
  });

  it('leaves out the cursor row, but only if it is still in the results', () => {
    const query = { limit: 2, cursor: 'b' };
    expect(pageArgs(query)).toEqual({ take: 4, cursor: { id: 'b' } });
    expect(toPage(rows('b', 'c', 'd'), query)).toEqual({
      rows: rows('c', 'd'),
      nextCursor: null,
    });
    // `b` stopped matching the filter after the first page.
    expect(toPage(rows('c', 'd', 'e'), query)).toEqual({
      rows: rows('c', 'd'),
      nextCursor: 'd',
    });
  });
});

describe('pageQuery (T21.03)', () => {
  const read = (query: object) => pageQuery().validate(query);

  it('has a page size even when none is asked for', () => {
    expect(read({}).value).toEqual({ limit: 50 });
    expect(read({ limit: '20', q: '  sok ' }).value).toEqual({
      limit: 20,
      q: 'sok',
    });
  });

  it.each([
    { limit: '0' },
    { limit: '101' },
    { limit: '1.5' },
    { cursor: 'nope' },
    { q: 'a'.repeat(201) },
    { q: 'a\0b' },
    { q: ['a', 'b'] },
    { unknown: '1' },
  ])('refuses %j', (query) => {
    expect(read(query).error).toBeDefined();
  });
});

describe('containsText', () => {
  it('takes wildcard characters literally, and blank as no search', () => {
    expect(containsText('50%_a\\b')).toEqual({
      contains: '50\\%\\_a\\\\b',
      mode: 'insensitive',
    });
    expect(containsText('')).toBeUndefined();
    expect(containsText(undefined)).toBeUndefined();
  });
});
