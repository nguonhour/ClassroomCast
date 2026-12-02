// Development seed: one staff user per application role (SYS, TCH, NET).
//
// Usage: pnpm --filter @classroomcast/api db:seed
// The password for all seeded users comes from SEED_USER_PASSWORD in
// apps/api/.env. Never run this against a production database.
//
// Safe to re-run: existing users keep their password, and a role is assigned
// only when the user does not already hold it as ACTIVE.

import { hash } from '@node-rs/argon2';
import { PrismaClient, RoleCode } from '@prisma/client';

interface SeedUser {
  username: string;
  role: RoleCode;
}

// The SYS user is seeded first and grants the other roles. Its own SYS role
// has no granter: how the first SYS account is created is unresolved (D14).
const SEED_USERS: SeedUser[] = [
  { username: 'sysadmin', role: RoleCode.SYS },
  { username: 'teacher', role: RoleCode.TCH },
  { username: 'netadmin', role: RoleCode.NET },
];

const MIN_PASSWORD_LENGTH = 12;

function loadEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch {
    // No .env file: rely on variables already set in the environment.
  }
}

function readSeedPassword(): string {
  const password = process.env.SEED_USER_PASSWORD;
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Set SEED_USER_PASSWORD in apps/api/.env (at least ${MIN_PASSWORD_LENGTH} characters).`,
    );
  }
  return password;
}

async function seed(prisma: PrismaClient, password: string): Promise<void> {
  const passwordHash = await hash(password);
  let grantedById: string | null = null;

  for (const { username, role } of SEED_USERS) {
    const user = await prisma.user.upsert({
      where: { username },
      update: {},
      create: { username, passwordHash },
    });
    const roleRow = await prisma.role.findUniqueOrThrow({
      where: { code: role },
    });
    const activeRole = await prisma.userRole.findFirst({
      where: { userId: user.id, roleId: roleRow.id, grantState: 'ACTIVE' },
    });

    if (activeRole) {
      console.log(`exists   ${username} (${role})`);
    } else {
      await prisma.userRole.create({
        data: { userId: user.id, roleId: roleRow.id, grantedById },
      });
      console.log(`seeded   ${username} (${role})`);
    }

    grantedById ??= user.id;
  }
}

async function main(): Promise<void> {
  loadEnv();
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Refusing to seed development users when NODE_ENV=production.',
    );
  }

  const password = readSeedPassword();
  const prisma = new PrismaClient();
  try {
    await seed(prisma, password);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
