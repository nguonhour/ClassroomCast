import { dropSchemasWithPrefix } from '../fixtures/isolated-policy-schema';

/** Drop every schema this run created, and nothing else. */
export default async function globalTeardown(): Promise<void> {
  const baseUrl = process.env.E2E_BASE_DATABASE_URL;
  const prefix = process.env.E2E_SCHEMA_PREFIX;
  if (baseUrl && prefix) await dropSchemasWithPrefix(baseUrl, prefix);
}
