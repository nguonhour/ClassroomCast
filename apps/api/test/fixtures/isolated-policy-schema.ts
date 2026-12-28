import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { PrismaClient } from '@prisma/client';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];
const SCHEMA_NAME = /^[a-z][a-z0-9_]{0,62}$/;
const PRISMA_CLI = resolve(
  __dirname,
  '../../node_modules/prisma/build/index.js',
);
const PRISMA_SCHEMA = resolve(__dirname, '../../prisma/schema.prisma');

/** The configured API database: the process environment first, then apps/api/.env. */
export function resolveBaseDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const parsed = parseEnv(
      readFileSync(resolve(__dirname, '../../.env'), 'utf8'),
    ) as Record<string, string | undefined>;
    if (parsed.DATABASE_URL) return parsed.DATABASE_URL;
  } catch {
    // Fall through to the error below.
  }
  throw new Error('DATABASE_URL is required for PostgreSQL tests');
}

/** Schema DDL is only ever issued against a PostgreSQL server on this machine. */
export function assertLocalDatabase(databaseUrl: string): URL {
  const url = new URL(databaseUrl);
  if (!LOCAL_HOSTS.includes(url.hostname)) {
    throw new Error(
      'PostgreSQL test schemas are restricted to a local PostgreSQL server',
    );
  }
  return url;
}

export function schemaUrl(databaseUrl: string, schema: string): string {
  if (!SCHEMA_NAME.test(schema)) throw new Error('Invalid test schema name');
  const url = assertLocalDatabase(databaseUrl);
  url.searchParams.set('schema', schema);
  return url.toString();
}

/** Prisma receives the URL through the environment, never on the command line. */
function prisma(args: string[], databaseUrl: string, input?: string): void {
  execFileSync(process.execPath, [PRISMA_CLI, ...args], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    input,
    stdio: 'pipe',
  });
}

/**
 * Create a new schema and apply the repository migrations to it with the
 * repository's Prisma CLI. Returns the connection URL for that schema.
 */
export function createMigratedSchemaSync(
  baseUrl: string,
  schema: string,
): string {
  const url = schemaUrl(baseUrl, schema);
  prisma(
    ['db', 'execute', '--stdin', '--schema', PRISMA_SCHEMA],
    baseUrl,
    `CREATE SCHEMA "${schema}";`,
  );
  try {
    prisma(['migrate', 'deploy', '--schema', PRISMA_SCHEMA], url);
  } catch (error) {
    prisma(
      ['db', 'execute', '--stdin', '--schema', PRISMA_SCHEMA],
      baseUrl,
      `DROP SCHEMA IF EXISTS "${schema}" CASCADE;`,
    );
    throw error;
  }
  return url;
}

/**
 * Drop every schema whose name starts with `${prefix}_`. Each schema is dropped
 * in its own transaction: dropping many migrated schemas at once exceeds
 * PostgreSQL's per-transaction lock table ("out of shared memory").
 */
export async function dropSchemasWithPrefix(
  baseUrl: string,
  prefix: string,
): Promise<string[]> {
  if (!SCHEMA_NAME.test(prefix)) throw new Error('Invalid test schema prefix');
  assertLocalDatabase(baseUrl);
  const admin = new PrismaClient({ datasources: { db: { url: baseUrl } } });
  try {
    const rows = await admin.$queryRaw<{ name: string }[]>`
      SELECT schema_name AS name FROM information_schema.schemata
      WHERE starts_with(schema_name, ${`${prefix}_`})`;
    for (const { name } of rows) {
      if (!SCHEMA_NAME.test(name)) continue;
      await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
    }
    return rows.map(({ name }) => name);
  } finally {
    await admin.$disconnect();
  }
}

/** A fresh, disposable schema per policy scenario; never cleans shared tables. */
export class IsolatedPolicySchema {
  private readonly originalUrl = process.env.DATABASE_URL;
  private readonly name = `cc_policy_test_${randomUUID().replaceAll('-', '')}`;
  private admin?: PrismaClient;

  async create(): Promise<void> {
    if (process.env.POLICY_E2E_ALLOW_SCHEMA_DDL !== '1' || !this.originalUrl) {
      throw new Error(
        'Set POLICY_E2E_ALLOW_SCHEMA_DDL=1 and DATABASE_URL for an authorized test database',
      );
    }
    const url = schemaUrl(this.originalUrl, this.name);
    this.admin = new PrismaClient({
      datasources: { db: { url: this.originalUrl } },
    });
    await this.admin.$executeRawUnsafe(`CREATE SCHEMA "${this.name}"`);
    process.env.DATABASE_URL = url;
    try {
      prisma(['migrate', 'deploy', '--schema', PRISMA_SCHEMA], url);
    } catch {
      await this.dispose();
      throw new Error('Failed to migrate the isolated policy test schema');
    }
  }

  async dispose(): Promise<void> {
    try {
      if (this.admin) {
        await this.admin.$executeRawUnsafe(
          `DROP SCHEMA IF EXISTS "${this.name}" CASCADE`,
        );
      }
    } finally {
      await this.admin?.$disconnect();
      if (this.originalUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = this.originalUrl;
    }
  }
}
