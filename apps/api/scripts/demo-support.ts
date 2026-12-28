// Shared by the demo scripts in this folder: a browser per person, a throwaway
// teacher, and the clean-up. Development databases only.

import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';

export type Json = Record<string, unknown>;
export type Result = { status: number; body: unknown };
export type Demo = { userId: string; username: string; password: string };

export const BOLD = '\u001b[1m';
export const DIM = '\u001b[2m';
export const END = '\u001b[0m';

function loadEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch {
    // No .env file: rely on variables already set in the environment.
  }
}

/** One browser: its own cookies, sent back on every request. */
export class Browser {
  private readonly cookies = new Map<string, string>();

  constructor(
    private readonly api: string,
    private readonly origin: string,
  ) {}

  async call(
    method: string,
    path: string,
    body?: Json | FormData,
  ): Promise<Result> {
    const headers: Record<string, string> = { Origin: this.origin };
    if (this.cookies.size) {
      headers.Cookie = [...this.cookies]
        .map(([name, value]) => `${name}=${value}`)
        .join('; ');
    }
    // fetch sets the multipart header of a form itself.
    const form = body instanceof FormData;
    if (body && !form) headers['Content-Type'] = 'application/json';
    const response = await fetch(this.api + path, {
      method,
      headers,
      body: form ? body : body && JSON.stringify(body),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as unknown) : null,
    };
  }
}

export function step(title: string) {
  console.log(`\n${BOLD}== ${title}${END}`);
}

export function show(label: string, result: Result) {
  console.log(`  ${label}`);
  console.log(
    `    ${DIM}HTTP ${result.status}${END} ${JSON.stringify(result.body)}`,
  );
}

export function must<T>(result: Result): T {
  if (result.status >= 400) {
    throw new Error(
      `Unexpected HTTP ${result.status}: ${JSON.stringify(result.body)}`,
    );
  }
  return result.body as T;
}

async function createDemoTeacher(
  prisma: PrismaClient,
  scopeIds: string[],
): Promise<Demo> {
  const username = `demo-teacher-${Date.now()}`;
  const password = randomUUID();
  const role = await prisma.role.upsert({
    where: { code: 'TCH' },
    update: {},
    create: { code: 'TCH', name: 'Teacher', status: 'ACTIVE' },
  });
  const user = await prisma.user.create({
    data: {
      username,
      fullName: 'Sokha Chea (demo)',
      accountStatus: 'ACTIVE',
      passwordHash: await hash(password),
    },
  });
  await prisma.userRole.create({
    data: { userId: user.id, roleId: role.id, assignedBy: user.id },
  });
  for (const [index, id] of scopeIds.entries()) {
    await prisma.enforcementScope.create({
      data: {
        id,
        name: `Demo Kit ${index + 1} ${Date.now()}`,
        adapterType: 'TEST',
        networkSelector: index === 0 ? '192.0.2.0/24' : '198.51.100.0/24',
        status: 'ACTIVE',
      },
    });
    await prisma.userScopeGrant.create({
      data: { userId: user.id, scopeId: id, grantedBy: user.id },
    });
  }
  return { userId: user.id, username, password };
}

/** Deletes the demo teacher, everything their classes created and the scopes. */
async function removeDemoData(
  prisma: PrismaClient,
  userId: string,
  scopeIds: string[],
) {
  const scopes = { in: scopeIds };
  const ofClasses = { classroomSession: { teacherId: userId } };
  await prisma.$transaction(async (tx) => {
    await tx.auditEvent.deleteMany({
      where: {
        OR: [ofClasses, { actorUserId: userId }, { scopeId: scopes }],
      },
    });
    await tx.attendanceRecord.deleteMany({ where: ofClasses });
    await tx.expectedRosterEntry.deleteMany({ where: ofClasses });
    await tx.classOperation.deleteMany({ where: ofClasses });
    await tx.admissionRequest.deleteMany({ where: ofClasses });
    await tx.participantSession.deleteMany({ where: ofClasses });
    await tx.mediaGrant.deleteMany({ where: ofClasses });
    await tx.participant.deleteMany({ where: ofClasses });
    await tx.broadcastSession.deleteMany({ where: ofClasses });
    await tx.policyOperation.deleteMany({
      where: { policyLease: { scopeId: scopes } },
    });
    await tx.policyLease.deleteMany({ where: { scopeId: scopes } });
    await tx.classroomSession.deleteMany({ where: { teacherId: userId } });
    await tx.userScopeGrant.deleteMany({
      where: { OR: [{ userId }, { scopeId: scopes }] },
    });
    await tx.enforcementScope.deleteMany({ where: { id: scopes } });
    await tx.authSessionToken.deleteMany({
      where: { authSession: { userId } },
    });
    await tx.authSession.deleteMany({ where: { userId } });
    await tx.userRole.deleteMany({ where: { userId } });
    await tx.user.deleteMany({ where: { id: userId } });
  });
}

type Walk = (context: {
  prisma: PrismaClient;
  demo: Demo;
  scopeIds: string[];
  /** A new browser with its own cookies. */
  browser: () => Browser;
}) => Promise<void>;

async function main(scopeCount: number, walkThrough: Walk): Promise<void> {
  loadEnv();
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run the demo when NODE_ENV=production.');
  }
  const api =
    process.env.DEMO_API_URL ??
    `http://localhost:${process.env.PORT ?? '4000'}/api`;
  const origin = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
  const keep = process.argv.includes('--keep');

  const health = await fetch(`${api}/health`).catch(() => null);
  if (!health) {
    throw new Error(
      `No API at ${api}. Start it with: pnpm --filter @classroomcast/api dev`,
    );
  }

  const prisma = new PrismaClient();
  const scopeIds = Array.from({ length: scopeCount }, () => randomUUID());
  let demo: Demo | undefined;
  try {
    demo = await createDemoTeacher(prisma, scopeIds);
    const browser = () => new Browser(api, origin);
    await walkThrough({ prisma, demo, scopeIds, browser });
  } finally {
    if (demo && !keep) {
      await removeDemoData(prisma, demo.userId, scopeIds);
      console.log(`\n${DIM}Demo data removed.${END}`);
    } else if (demo) {
      console.log(`\n${DIM}Demo data kept (teacher ${demo.username}).${END}`);
    }
    await prisma.$disconnect();
  }
}

/** Runs a demo against the running API; `--keep` leaves its data behind. */
export function runDemo(scopeCount: number, walkThrough: Walk): void {
  main(scopeCount, walkThrough).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
