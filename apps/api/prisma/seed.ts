// Development seed: the three staff roles and one staff user per role, and a classroom scope for the teacher.
//
// Usage: pnpm db:seed (after pnpm db:migrate:deploy)
// The password for every seeded user comes from SEED_USER_PASSWORD in
// apps/api/.env. Refuses to run when NODE_ENV=production.
//
// Safe to re-run: existing roles and users are left unchanged (passwords are
// not reset), and a role is assigned only when the user has no active
// (unrevoked) assignment of it.

import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';

// TODO(D01): the predefined role catalog is unresolved. SYS/TCH/NET follow
// docs/requirements/roles-and-permissions.md; whether STU exists is open.
const SEED_ROLES = [
  { code: 'SYS', name: 'System Administrator' },
  { code: 'TCH', name: 'Teacher' },
  { code: 'NET', name: 'IT / Network Administrator' },
] as const;

type RoleCode = (typeof SEED_ROLES)[number]['code'];

interface SeedUser {
  username: string;
  fullName: string;
  role: RoleCode;
}

// The SYS user is seeded first and assigns the other roles.
const BOOTSTRAP_USERNAME = 'sysadmin';
const SEED_USERS: SeedUser[] = [
  {
    username: BOOTSTRAP_USERNAME,
    fullName: 'Dev System Administrator',
    role: 'SYS',
  },
  { username: 'teacher', fullName: 'Dev Teacher', role: 'TCH' },
  { username: 'netadmin', fullName: 'Dev Network Administrator', role: 'NET' },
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

async function seedRoles(prisma: PrismaClient): Promise<Map<RoleCode, string>> {
  const roleIds = new Map<RoleCode, string>();
  for (const { code, name } of SEED_ROLES) {
    const role = await prisma.role.upsert({
      where: { code },
      update: {},
      create: { code, name, status: 'ACTIVE' },
    });
    roleIds.set(code, role.id);
  }
  return roleIds;
}

async function seed(prisma: PrismaClient, password: string): Promise<void> {
  const roleIds = await seedRoles(prisma);
  let assignedBy: string | undefined;

  for (const { username, fullName, role } of SEED_USERS) {
    const user = await prisma.user.upsert({
      where: { username },
      update: {},
      create: {
        username,
        fullName,
        passwordHash: await hash(password),
        accountStatus: 'ACTIVE',
      },
    });

    // TODO(D14): how the first SYS account is created is unresolved.
    // assignedBy is required, so the bootstrap SYS user assigns its own role.
    assignedBy ??= user.id;

    const roleId = roleIds.get(role);
    if (!roleId) {
      throw new Error(`Role ${role} was not seeded.`);
    }

    const activeAssignment = await prisma.userRole.findFirst({
      where: { userId: user.id, roleId, revokedAt: null },
    });
    if (activeAssignment) {
      console.log(`exists   ${username} (${role})`);
      continue;
    }

    await prisma.userRole.create({
      data: { userId: user.id, roleId, assignedBy },
    });
    console.log(`seeded   ${username} (${role})`);
  }
}

async function seedClassroomScope(prisma: PrismaClient): Promise<void> {
  const scopeId = 'f9c19484-8bd8-4506-b97e-4709776c201f';
  await prisma.$transaction(async (tx) => {
    const teacher = await tx.user.findUniqueOrThrow({
      where: { username: 'teacher' },
    });
    const admin = await tx.user.findUniqueOrThrow({
      where: { username: 'netadmin' },
    });
    await tx.enforcementScope.upsert({
      where: { id: scopeId },
      update: {},
      create: {
        id: scopeId,
        name: 'Development classroom network',
        adapterType: 'TEST',
        networkSelector: '192.0.2.0/24',
        status: 'ACTIVE',
      },
    });
    const grant = { userId: teacher.id, scopeId };
    // Preserve a deliberate revocation when development data is seeded again.
    if (!(await tx.userScopeGrant.findFirst({ where: grant }))) {
      await tx.userScopeGrant.createMany({
        data: [{ ...grant, grantedBy: admin.id }],
        skipDuplicates: true,
      });
    }
  });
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
    await seedClassroomScope(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
