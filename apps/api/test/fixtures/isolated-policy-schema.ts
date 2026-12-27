import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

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
    const url = new URL(this.originalUrl);
    if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
      throw new Error(
        'Policy test schemas are restricted to a local PostgreSQL server',
      );
    }
    this.admin = new PrismaClient({
      datasources: { db: { url: this.originalUrl } },
    });
    await this.admin.$executeRawUnsafe(`CREATE SCHEMA "${this.name}"`);
    url.searchParams.set('schema', this.name);
    process.env.DATABASE_URL = url.toString();
    try {
      execFileSync(
        process.execPath,
        [
          resolve('node_modules/prisma/build/index.js'),
          'migrate',
          'deploy',
          '--schema',
          'prisma/schema.prisma',
        ],
        {
          env: process.env,
          stdio: 'pipe',
        },
      );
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
