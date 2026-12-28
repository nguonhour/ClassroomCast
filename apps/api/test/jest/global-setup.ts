import { randomBytes } from 'node:crypto';
import {
  assertLocalDatabase,
  resolveBaseDatabaseUrl,
} from '../fixtures/isolated-policy-schema';

/**
 * Choose a unique schema prefix for this Jest run. Each test file then gets
 * its own migrated schema under that prefix (see isolated-database.ts), so no
 * suite writes to the configured `public` schema and concurrent runs never
 * share tables. Worker processes inherit these variables.
 */
export default function globalSetup(): void {
  const baseUrl = resolveBaseDatabaseUrl();
  assertLocalDatabase(baseUrl);
  process.env.E2E_BASE_DATABASE_URL = baseUrl;
  process.env.E2E_SCHEMA_PREFIX = `cc_e2e_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}
