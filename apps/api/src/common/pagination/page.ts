import Joi from 'joi';

export type PageQuery = { limit: number; cursor?: string };
export type SearchQuery = PageQuery & { q?: string };

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
const MAX_SEARCH_LENGTH = 200;

/** The query string of a searchable list, plus the list's own `filters`. */
export const pageQuery = <Filters extends object = object>(
  filters: Joi.PartialSchemaMap<Filters> = {},
) =>
  Joi.object<SearchQuery & Filters>({
    limit: Joi.number()
      .integer()
      .min(1)
      .max(MAX_PAGE_SIZE)
      .default(DEFAULT_PAGE_SIZE),
    cursor: Joi.string().guid(),
    q: Joi.string()
      .trim()
      .allow('')
      .max(MAX_SEARCH_LENGTH)
      // PostgreSQL text cannot hold NUL.
      .pattern(/^\P{Cc}*$/u),
    ...filters,
  });

/**
 * Prisma arguments for one page (T21.03). The order must end in `id`, so that
 * rows with the same time keep their place. The page starts at the cursor row
 * and has one spare row, which shows whether another page follows.
 */
export const pageArgs = ({ limit, cursor }: PageQuery) => ({
  take: limit + 2,
  ...(cursor && { cursor: { id: cursor } }),
});

/**
 * Cuts the rows of `pageArgs` to one page. The cursor row was on the page
 * before. It is dropped by ID and not with `skip`: when it no longer matches
 * the filter it is not in `rows`, and `skip` would lose the row after it.
 */
export function toPage<Row extends { id: string }>(
  rows: Row[],
  { limit, cursor }: PageQuery,
): { rows: Row[]; nextCursor: string | null } {
  const rest = cursor && rows[0]?.id === cursor ? rows.slice(1) : rows;
  const page = rest.slice(0, limit);
  return {
    rows: page,
    nextCursor: rest.length > limit ? page[page.length - 1].id : null,
  };
}

/**
 * Text containing `q`, in any letter case; `undefined` for a blank search.
 * Prisma passes LIKE wildcards on, so they are escaped here.
 */
export const containsText = (q: string | undefined) =>
  q
    ? {
        contains: q.replace(/[\\%_]/g, '\\$&'),
        mode: 'insensitive' as const,
      }
    : undefined;

/** OpenAPI query parameters that every such list takes. */
export const PAGE_API_QUERIES = [
  {
    name: 'limit',
    required: false,
    schema: {
      type: 'integer' as const,
      minimum: 1,
      maximum: MAX_PAGE_SIZE,
      default: DEFAULT_PAGE_SIZE,
    },
  },
  {
    name: 'cursor',
    required: false,
    description: '`nextCursor` of the page before.',
    schema: { type: 'string' as const, format: 'uuid' },
  },
];
