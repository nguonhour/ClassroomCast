import { randomBytes } from 'node:crypto';
import { createMigratedSchemaSync } from '../fixtures/isolated-policy-schema';

// Runs before each test file is loaded, so every Prisma client and Nest app
// the file creates (and every child process it spawns) uses this file's own
// migrated schema. Refuse to run rather than fall back to the shared schema.
const baseUrl = process.env.E2E_BASE_DATABASE_URL;
const prefix = process.env.E2E_SCHEMA_PREFIX;
if (!baseUrl || !prefix) {
  throw new Error(
    'PostgreSQL e2e tests must run through test/jest-e2e.json (global setup missing)',
  );
}
process.env.DATABASE_URL = createMigratedSchemaSync(
  baseUrl,
  `${prefix}_${randomBytes(6).toString('hex')}`,
);
