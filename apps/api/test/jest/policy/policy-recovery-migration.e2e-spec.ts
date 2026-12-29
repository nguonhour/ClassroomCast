import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

describe('Policy recovery migration preservation', () => {
  it('preserves pre-existing unresolved ownership and audit records', async () => {
    const originalUrl = process.env.DATABASE_URL;
    if (!originalUrl || process.env.POLICY_E2E_ALLOW_SCHEMA_DDL !== '1')
      throw new Error('Authorized isolated-schema test database required');
    const url = new URL(originalUrl);
    if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname))
      throw new Error('Only local test databases are permitted');
    const name = `cc_recovery_test_${randomUUID().replaceAll('-', '')}`;
    const temp = mkdtempSync(join(tmpdir(), 'cc-recovery-migrations-'));
    const admin = new PrismaClient({
      datasources: { db: { url: originalUrl } },
    });
    url.searchParams.set('schema', name);
    const isolatedUrl = url.toString();
    const isolated = new PrismaClient({
      datasources: { db: { url: isolatedUrl } },
    });
    const migrations = resolve('prisma/migrations');
    const prisma = resolve('node_modules/prisma/build/index.js');
    try {
      await admin.$executeRawUnsafe(`CREATE SCHEMA "${name}"`);
      cpSync(resolve('prisma/schema.prisma'), join(temp, 'schema.prisma'));
      cpSync(migrations, join(temp, 'migrations'), {
        recursive: true,
        filter: (source) =>
          !source.includes('20261227010000_add_policy_recovery_persistence') &&
          !source.includes('20261227020000_add_recovery_preflight_evidence'),
      });
      expect(readdirSync(join(temp, 'migrations'))).not.toContain(
        '20261227010000_add_policy_recovery_persistence',
      );
      const env = { ...process.env, DATABASE_URL: isolatedUrl };
      execFileSync(
        process.execPath,
        [prisma, 'migrate', 'deploy', '--schema', join(temp, 'schema.prisma')],
        { env, stdio: 'pipe' },
      );
      const target = 'legacy-recovery-preservation';
      const auditId = randomUUID();
      await isolated.$executeRaw`INSERT INTO policy_target_ownership (target_key, owner_token, state) VALUES (${target}, 'legacy-migration', 'UNRESOLVED')`;
      await isolated.$executeRaw`INSERT INTO audit_events (id, actor_kind, actor_reference, action, outcome) VALUES (${auditId}::uuid, 'SERVICE', 'test-service', 'LEGACY_TEST', 'CONFIRMED')`;
      const beforeOwnership =
        await isolated.$queryRaw`SELECT target_key, owner_token, state, created_at, updated_at FROM policy_target_ownership WHERE target_key = ${target}`;
      const beforeAudit =
        await isolated.$queryRaw`SELECT id, actor_kind, actor_reference, action, outcome, occurred_at FROM audit_events WHERE id = ${auditId}::uuid`;
      execFileSync(
        process.execPath,
        [
          prisma,
          'migrate',
          'deploy',
          '--schema',
          resolve('prisma/schema.prisma'),
        ],
        { env, stdio: 'pipe' },
      );
      const afterOwnership =
        await isolated.$queryRaw`SELECT target_key, owner_token, state, created_at, updated_at FROM policy_target_ownership WHERE target_key = ${target}`;
      const afterAudit =
        await isolated.$queryRaw`SELECT id, actor_kind, actor_reference, action, outcome, occurred_at FROM audit_events WHERE id = ${auditId}::uuid`;
      expect(afterOwnership).toEqual(beforeOwnership);
      expect(afterAudit).toEqual(beforeAudit);
      const newColumns = await isolated.$queryRaw<
        { recovery_attempt_id: string | null }[]
      >`SELECT recovery_attempt_id FROM policy_target_ownership WHERE target_key = ${target}`;
      expect(newColumns[0].recovery_attempt_id).toBeNull();
    } finally {
      await isolated.$disconnect();
      await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
      await admin.$disconnect();
      rmSync(temp, { recursive: true, force: true });
    }
  }, 60000);
});
