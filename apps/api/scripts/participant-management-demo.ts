// Participant management demo (T16.01–T16.05), driven over HTTP against a
// running API, the way the teacher's and students' browsers would use it.
//
//   1. Start the services and the API:
//        docker compose --env-file infrastructure/docker/.env \
//          -f infrastructure/docker/docker-compose.yml up -d
//        pnpm --filter @classroomcast/api dev
//   2. In another terminal:
//        pnpm --filter @classroomcast/api demo:participants
//      Add `-- --keep` to leave the demo data in the database afterwards.
//
// The script makes a throwaway teacher (random password, never printed), two
// test network scopes and their grants, and removes all of it, with the
// classes it created, when it finishes. Development databases only.

import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';
import type {
  ClassroomRecord,
  JoinResponse,
  ParticipantListResponse,
  ParticipantSummary,
} from '@classroomcast/shared';

type Json = Record<string, unknown>;
type Result = { status: number; body: unknown };
type Demo = { userId: string; username: string; password: string };

const BOLD = '\u001b[1m';
const DIM = '\u001b[2m';
const END = '\u001b[0m';

function loadEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch {
    // No .env file: rely on variables already set in the environment.
  }
}

/** One browser: its own cookies, sent back on every request. */
class Browser {
  private readonly cookies = new Map<string, string>();

  constructor(
    private readonly api: string,
    private readonly origin: string,
  ) {}

  async call(method: string, path: string, body?: Json): Promise<Result> {
    const headers: Record<string, string> = { Origin: this.origin };
    if (this.cookies.size) {
      headers.Cookie = [...this.cookies]
        .map(([name, value]) => `${name}=${value}`)
        .join('; ');
    }
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(this.api + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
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

function step(title: string) {
  console.log(`\n${BOLD}== ${title}${END}`);
}

function show(label: string, result: Result) {
  console.log(`  ${label}`);
  console.log(
    `    ${DIM}HTTP ${result.status}${END} ${JSON.stringify(result.body)}`,
  );
}

function must<T>(result: Result): T {
  if (result.status >= 400) {
    throw new Error(
      `Unexpected HTTP ${result.status}: ${JSON.stringify(result.body)}`,
    );
  }
  return result.body as T;
}

function table(rows: ParticipantSummary[]) {
  const time = (value: string | null) => (value ? value.slice(11, 19) : '—');
  const line = (cells: string[], widths: number[]) =>
    '  ' + cells.map((cell, i) => cell.padEnd(widths[i])).join('');
  const widths = [10, 11, 14, 11, 10, 10, 12];
  console.log(
    line(
      [
        'Name',
        'Admission',
        'Connection',
        'Requested',
        'Removed',
        'Blocked',
        'Video access',
      ],
      widths,
    ),
  );
  for (const row of rows) {
    console.log(
      line(
        [
          row.displayName ?? '—',
          row.admissionState,
          row.connectionState,
          time(row.requestedAt),
          time(row.removedAt),
          time(row.blockedAt),
          row.mediaAccess ?? '—',
        ],
        widths,
      ),
    );
  }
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

async function walkThrough(
  prisma: PrismaClient,
  demo: Demo,
  scopeIds: string[],
  api: string,
  origin: string,
) {
  const browser = () => new Browser(api, origin);
  const teacher = browser();

  step('1. Teacher signs in');
  const me = must<{ fullName: string }>(
    await teacher.call('POST', '/auth/login', {
      username: demo.username,
      password: demo.password,
    }),
  );
  console.log(`  signed in as ${me.fullName}`);

  const newClass = async (title: string, scopeId: string) => {
    const created = must<ClassroomRecord>(
      await teacher.call('POST', '/sessions', {
        title,
        capacity: 60,
        scopeId,
        policyProfileId: null,
        admissionMode: 'MANUAL',
      }),
    );
    const opened = must<ClassroomRecord>(
      await teacher.call('POST', `/sessions/${created.id}/start`),
    );
    return {
      id: created.id,
      code: created.joinCode,
      state: opened.classroomState,
    };
  };

  step("2. Teacher creates and starts 'Web Programming Group A'");
  const group = await newClass('Web Programming Group A', scopeIds[0]);
  console.log(`  class is ${group.state}, join code ${group.code}`);

  step('3. Four students join from their own browsers');
  const names = ['Bopha', 'Chanthy', 'Mony', 'Dara'] as const;
  type Name = (typeof names)[number];
  const students = {} as Record<Name, Browser>;
  const ids = {} as Record<Name, string>;
  for (const name of names) {
    students[name] = browser();
    const joined = must<JoinResponse>(
      await students[name].call('POST', '/sessions/join', {
        code: group.code,
        displayName: name,
      }),
    );
    ids[name] = joined.participantId;
    console.log(`  ${name.padEnd(8)} -> ${joined.admissionState}`);
  }

  const act = (name: Name, body: Json) =>
    teacher.call(
      'POST',
      `/sessions/${group.id}/participants/${ids[name]}/actions`,
      body,
    );
  const list = async () =>
    must<ParticipantListResponse>(
      await teacher.call('GET', `/sessions/${group.id}/participants`),
    ).participants;

  step('4. Teacher lets in Bopha, Chanthy and Mony, and declines Dara');
  for (const name of ['Bopha', 'Chanthy', 'Mony'] as const) {
    const decided = must<Json>(await act(name, { action: 'APPROVE' }));
    console.log(`  ${name.padEnd(8)} -> ${String(decided.admissionState)}`);
  }
  const declined = must<Json>(await act('Dara', { action: 'REJECT' }));
  console.log(`  ${'Dara'.padEnd(8)} -> ${String(declined.admissionState)}`);
  must(
    await students.Mony.call(
      'POST',
      `/sessions/${group.id}/participant-session`,
    ),
  );
  console.log(
    '  Mony opens the lesson: her browser now holds a student session',
  );

  step('5. GET /sessions/:id/participants (T16.01)');
  table(await list());
  show(
    'someone who is not signed in asks for the list:',
    await browser().call('GET', `/sessions/${group.id}/participants`),
  );

  step('6. GET /sessions/:id/participants/:pid (T16.02)');
  show(
    'Mony:',
    await teacher.call('GET', `/sessions/${group.id}/participants/${ids.Mony}`),
  );

  step('7. REMOVE Chanthy (T16.03): LiveKit is asked to disconnect her');
  const remove = { action: 'REMOVE', operationId: 'demo-remove-chanthy' };
  show(
    'REMOVE with operationId "demo-remove-chanthy":',
    await act('Chanthy', remove),
  );
  show(
    'the screen retries the same request: same answer, no second disconnect',
    await act('Chanthy', remove),
  );
  show(
    'teacher clicks Remove again (a new request):',
    await act('Chanthy', { action: 'REMOVE' }),
  );

  step('8. BLOCK (T16.04)');
  show(
    'BLOCK Mony while she is in class:',
    await act('Mony', { action: 'BLOCK' }),
  );
  show(
    'BLOCK Dara, who was declined and never had video:',
    await act('Dara', { action: 'BLOCK' }),
  );
  show(
    'REMOVE Dara (she was never let in):',
    await act('Dara', { action: 'REMOVE' }),
  );

  step("9. The block holds (T16.05): Mony's browser tries to get back in");
  show(
    'asks to join again with the code:',
    await students.Mony.call('POST', '/sessions/join', {
      code: group.code,
      displayName: 'Mony again',
    }),
  );
  show(
    'her old lesson session asks for a video token:',
    await students.Mony.call(
      'POST',
      `/sessions/${group.id}/media-token/subscribe`,
    ),
  );
  show(
    'tries to reopen the lesson session:',
    await students.Mony.call(
      'POST',
      `/sessions/${group.id}/participant-session`,
    ),
  );

  step('10. Removed is not blocked: Chanthy can ask again');
  show(
    'Chanthy asks to join again:',
    await students.Chanthy.call('POST', '/sessions/join', {
      code: group.code,
      displayName: 'Chanthy',
    }),
  );

  step(
    "11. The block is for this class only: Mony's browser joins another class",
  );
  const other = await newClass('Databases Group B', scopeIds[1]);
  show(
    'Mony joins Databases Group B:',
    await students.Mony.call('POST', '/sessions/join', {
      code: other.code,
      displayName: 'Mony',
    }),
  );

  step('12. Final participant list for Web Programming Group A');
  table(await list());

  step('13. What the API recorded (class operations and audit events)');
  const operations = await prisma.classOperation.findMany({
    where: { classroomSessionId: group.id },
    orderBy: { startedAt: 'asc' },
    include: { participant: { select: { displayName: true } } },
  });
  for (const operation of operations) {
    console.log(
      `  ${operation.action.padEnd(19)} ${(operation.participant?.displayName ?? '').padEnd(8)} ` +
        `${operation.progressState.padEnd(10)} ${operation.resultState.padEnd(10)} ` +
        (operation.externalOperationReference ?? ''),
    );
  }
  const audit = await prisma.auditEvent.findMany({
    where: { classroomSessionId: group.id },
    orderBy: { occurredAt: 'asc' },
  });
  for (const event of audit) {
    console.log(`  audit ${event.action.padEnd(19)} ${event.outcome}`);
  }
}

async function main(): Promise<void> {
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
  const scopeIds = [randomUUID(), randomUUID()];
  let demo: Demo | undefined;
  try {
    demo = await createDemoTeacher(prisma, scopeIds);
    await walkThrough(prisma, demo, scopeIds, api, origin);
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

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
