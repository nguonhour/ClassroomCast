// Midterm policy demo (T18.04), driven over HTTP against a running API and
// live AdGuard Home enforcement target.
//
//   1. Start the local services, AdGuard Home, and the API:
//        docker compose --env-file infrastructure/docker/.env \
//          -f infrastructure/docker/docker-compose.yml up -d
//        pnpm adguard:dev
//        pnpm --filter @classroomcast/api dev
//   2. In another terminal:
//        pnpm --filter @classroomcast/api demo:policy
//      Optional flags:
//        --blocked <domain>   Domain to block (default: example.com)
//        --allowed <domain>   Exception domain to keep reachable (default: wikipedia.org)
//        --keep               Leave the demo accounts, profile, scope, and class in the DB
//
// Creates throwaway SYS, NET, and TCH accounts, a test scope, a restriction
// profile, and a classroom, walks through profile selection -> verified
// restriction -> verified restoration at class end, and removes its fixture
// data when finished (development databases only).

import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';
import type {
  ClassroomRecord,
  EnforcementHealthResponse,
  PolicyOperationStatusResponse,
  PolicyProfileRecord,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { BOLD, Browser, DIM, END, must, show, step } from './demo-support';

function readFlag(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : fallback;
}

function loadEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch {
    // Rely on variables already present in the environment.
  }
}

interface StaffFixture {
  id: string;
  username: string;
  password: string;
  role: 'SYS' | 'NET' | 'TCH';
}

async function createStaffAccount(
  prisma: PrismaClient,
  roleCode: 'SYS' | 'NET' | 'TCH',
  fullName: string,
  suffix: string,
): Promise<StaffFixture> {
  const username = `demo-policy-${roleCode.toLowerCase()}-${suffix}`;
  const password = randomUUID();
  const role = await prisma.role.upsert({
    where: { code: roleCode },
    update: {},
    create: { code: roleCode, name: roleCode, status: 'ACTIVE' },
  });
  const user = await prisma.user.create({
    data: {
      username,
      fullName,
      accountStatus: 'ACTIVE',
      passwordHash: await hash(password),
    },
  });
  await prisma.userRole.create({
    data: { userId: user.id, roleId: role.id, assignedBy: user.id },
  });
  return { id: user.id, username, password, role: roleCode };
}

function printVerification(
  label: string,
  verification: PolicyOperationStatusResponse['verification'],
) {
  console.log(`  ${BOLD}${label}${END}`);
  console.log(
    `    Read-back:        ${verification.readBack ? (verification.readBack.passed ? 'MATCHED' : 'MISMATCH') : 'not run'}`,
  );
  if (verification.blockedDomainCheck) {
    const check = verification.blockedDomainCheck;
    console.log(
      `    Blocked check:    ${check.domain} -> ${check.observed} (${check.passed ? 'PASS' : 'FAIL'})`,
    );
  }
  if (verification.allowedExceptionCheck) {
    const check = verification.allowedExceptionCheck;
    console.log(
      `    Exception check:  ${check.domain} -> ${check.observed} (${check.passed ? 'PASS' : 'FAIL'})`,
    );
  }
  if (typeof verification.restoreBaselineMatched === 'boolean') {
    console.log(
      `    Baseline match:   ${verification.restoreBaselineMatched ? 'MATCHED' : 'UNCONFIRMED'}`,
    );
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
  const blockedDomain = readFlag('--blocked', 'example.com');
  const allowedDomain = readFlag('--allowed', 'wikipedia.org');

  const apiHealth = await fetch(`${api}/health`).catch(() => null);
  if (!apiHealth) {
    throw new Error(
      `No API at ${api}. Start it with: pnpm --filter @classroomcast/api dev`,
    );
  }

  const prisma = new PrismaClient();
  const suffix = String(Date.now());
  const scopeId = randomUUID();
  const staffIds: string[] = [];
  const profileIds: string[] = [];
  const classroomIds: string[] = [];

  try {
    const sys = await createStaffAccount(
      prisma,
      'SYS',
      'Demo System Admin',
      suffix,
    );
    const net = await createStaffAccount(
      prisma,
      'NET',
      'Demo Network Admin',
      suffix,
    );
    const tch = await createStaffAccount(
      prisma,
      'TCH',
      'Sokha Chea (Teacher)',
      suffix,
    );
    staffIds.push(sys.id, net.id, tch.id);

    await prisma.enforcementScope.create({
      data: {
        id: scopeId,
        name: `Midterm Demo Kit (${suffix.slice(-4)})`,
        adapterType: 'ADGUARD_HOME',
        networkSelector: '192.0.2.0/24',
        status: 'ACTIVE',
      },
    });
    await prisma.userScopeGrant.createMany({
      data: [sys.id, net.id, tch.id].map((userId) => ({
        userId,
        scopeId,
        grantedBy: sys.id,
      })),
    });

    const sysBrowser = new Browser(api, origin);
    const netBrowser = new Browser(api, origin);
    const tchBrowser = new Browser(api, origin);

    step('1. Staff sign-in and AdGuard Home enforcement health check');
    must(
      await sysBrowser.call('POST', '/auth/login', {
        username: sys.username,
        password: sys.password,
      }),
    );
    must(
      await netBrowser.call('POST', '/auth/login', {
        username: net.username,
        password: net.password,
      }),
    );
    must(
      await tchBrowser.call('POST', '/auth/login', {
        username: tch.username,
        password: tch.password,
      }),
    );
    const healthRes = await netBrowser.call('GET', '/enforcement/health');
    show('GET /enforcement/health', healthRes);
    const health = healthRes.body as EnforcementHealthResponse;
    if (healthRes.status !== 200 || health.status !== 'up') {
      throw new Error(
        'Enforcement target is not healthy. Start AdGuard Home first with: pnpm adguard:dev',
      );
    }

    step('2. Profile creation (SYS) and scope approval (NET)');
    const profile = must<PolicyProfileRecord>(
      await sysBrowser.call('POST', '/policy-profiles', {
        scopeIds: [scopeId],
        name: `Midterm Exam Policy (${suffix.slice(-4)})`,
        description: `Block ${blockedDomain}; keep ${allowedDomain} reachable`,
        blockedDomains: [blockedDomain],
        allowedDomains: [allowedDomain],
      }),
    );
    profileIds.push(profile.id);
    console.log(
      `  Created profile "${profile.name}" (v${profile.versionNumber})`,
    );
    console.log(`    Blocked:   ${blockedDomain}`);
    console.log(`    Exception: ${allowedDomain}`);

    must(
      await netBrowser.call(
        'POST',
        `/policy-profiles/${profile.id}/scopes/${scopeId}/versions/${profile.latestVersion.id}/approve`,
      ),
    );
    console.log(`  Approved v${profile.versionNumber} on scope ${scopeId}`);

    step('3. Teacher selects the approved profile for a new class');
    const classroom = must<ClassroomRecord>(
      await tchBrowser.call('POST', '/sessions', {
        title: 'Midterm Demo — Networked Lab',
        capacity: 50,
        admissionMode: 'MANUAL',
        scopeId,
        policyProfileId: profile.id,
      }),
    );
    classroomIds.push(classroom.id);
    console.log(
      `  Created class "${classroom.title}" (state: ${classroom.classroomState}, network: ${classroom.networkState})`,
    );

    const startBeforeVerify = await tchBrowser.call(
      'POST',
      `/sessions/${classroom.id}/start`,
    );
    show(
      'POST /sessions/:id/start BEFORE verification (expected 409 guard)',
      startBeforeVerify,
    );

    step('4. NET applies policy -> read-back -> DNS verification');
    const applied = must<PolicyOperationStatusResponse>(
      await netBrowser.call('POST', `/scopes/${scopeId}/policy-operations`, {
        classroomSessionId: classroom.id,
      }),
    );
    console.log(
      `  Policy status: ${applied.uiStatus} (lease: ${applied.lease.leaseState}, op: ${applied.operation.operationId})`,
    );
    printVerification('Apply verification evidence', applied.verification);

    const opened = must<ClassroomRecord>(
      await tchBrowser.call('POST', `/sessions/${classroom.id}/start`),
    );
    console.log(
      `  Class opened: classroomState=${opened.classroomState}, networkState=${opened.networkState}`,
    );

    step('5. Teacher ends class -> verified network restoration');
    const ended = must<ClassroomRecord>(
      await tchBrowser.call('POST', `/sessions/${classroom.id}/end`),
    );
    console.log(
      `  Class ended: classroomState=${ended.classroomState}, mediaClosureUnresolved=${String(ended.mediaClosureUnresolved)}, networkState=${ended.networkState}`,
    );

    const finalScope = must<ScopePolicyStatusResponse>(
      await netBrowser.call('GET', `/scopes/${scopeId}/status`),
    );
    console.log(`  Final scope status: ${finalScope.uiStatus}`);
    printVerification('Restore verification evidence', finalScope.verification);
  } finally {
    if (!keep) {
      await prisma.$transaction(async (tx) => {
        await tx.auditEvent.deleteMany({
          where: {
            OR: [
              { actorUserId: { in: staffIds } },
              { scopeId },
              { classroomSessionId: { in: classroomIds } },
            ],
          },
        });
        await tx.policyOperation.deleteMany({
          where: { policyLease: { scopeId } },
        });
        await tx.policyLease.deleteMany({ where: { scopeId } });
        await tx.classOperation.deleteMany({
          where: { classroomSessionId: { in: classroomIds } },
        });
        await tx.mediaGrant.deleteMany({
          where: { classroomSessionId: { in: classroomIds } },
        });
        await tx.broadcastSession.deleteMany({
          where: { classroomSessionId: { in: classroomIds } },
        });
        await tx.classroomSession.deleteMany({
          where: { id: { in: classroomIds } },
        });
        await tx.policyVersionApproval.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await tx.policyProfileScope.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await tx.policyVersion.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await tx.policyProfile.deleteMany({
          where: { id: { in: profileIds } },
        });
        await tx.userScopeGrant.deleteMany({ where: { scopeId } });
        await tx.enforcementScope.deleteMany({ where: { id: scopeId } });
        await tx.authSessionToken.deleteMany({
          where: { authSession: { userId: { in: staffIds } } },
        });
        await tx.authSession.deleteMany({
          where: { userId: { in: staffIds } },
        });
        await tx.userRole.deleteMany({ where: { userId: { in: staffIds } } });
        await tx.user.deleteMany({ where: { id: { in: staffIds } } });
      });
      console.log(`\n${DIM}Policy demo data removed.${END}`);
    } else {
      console.log(`\n${DIM}Policy demo data kept (scope ${scopeId}).${END}`);
    }
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
