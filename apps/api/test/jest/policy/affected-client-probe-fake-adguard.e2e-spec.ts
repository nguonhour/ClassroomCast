import { Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type {
  JoinResponse,
  OwnedChange,
  PolicyOperationStatusResponse,
  PolicyProbeChallengeResponse,
  PolicyProbeRequestNotice,
  PolicyProbeRoundResponse,
} from '@classroomcast/shared';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomManagementService } from '../../../src/modules/classroom/classroom-management.service';
import {
  AFFECTED_CLIENT_PROBE_CLOCK,
  AFFECTED_CLIENT_PROBE_SETTINGS,
  DEFAULT_AFFECTED_CLIENT_PROBE_SETTINGS,
} from '../../../src/modules/policy-enforcement/affected-client-probe.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';

const OWNED_RULE = '||example.com^';
const PROBE_URL = /^https:\/\/(ccp-[a-z2-7]{26}\.example\.com)\/$/;

type Guest = {
  participantId: string;
  cookie: string;
  socket: Socket;
  notices: PolicyProbeRequestNotice[];
};

describe('Affected-client probe (T16.82 Phase 2, PostgreSQL, fake AdGuard)', () => {
  const fake = new FakeAdGuardServer();
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let url: string;
  let origin: string;
  let clockOffsetMs = 0;
  const clients: Socket[] = [];

  const http = () => request(app.getHttpServer());

  function cookieFrom(response: request.Response, name: string) {
    const cookie = response
      .get('Set-Cookie')
      ?.find((value) => value.startsWith(name + '='));
    if (!cookie) throw new Error('Missing cookie ' + name);
    return cookie.split(';')[0];
  }

  /** A distinct documentation address per join keeps the shared join limit untouched. */
  function forwardedFor() {
    return `2001:db8::${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
  }

  async function signInStaff(code: 'TCH' | 'NET') {
    const id = await fixtures.createTeacher();
    const password = randomUUID();
    const user = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    const role = await db.role.upsert({
      where: { code },
      update: {},
      create: {
        code,
        name: code === 'TCH' ? 'Teacher' : 'Network administrator',
        status: 'ACTIVE',
      },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const response = await http()
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ username: user.username, password })
      .expect(200);
    return { id, cookie: cookieFrom(response, 'staff_access') };
  }

  const signInTeacher = () => signInStaff('TCH');

  /** A NET operator with a grant for the scope, who may APPLY and RESTORE. */
  async function signInNetOperator(scopeId: string) {
    const operator = await signInStaff('NET');
    await db.userScopeGrant.create({
      data: { userId: operator.id, scopeId, grantedBy: operator.id },
    });
    return operator;
  }

  async function createClass(
    teacher: { id: string },
    options: {
      blockedDomains?: string[];
      lease?: OwnedChange[];
      state?: 'CREATED' | 'OPEN';
    } = {},
  ) {
    const scopeId = await fixtures.createScope();
    await db.userScopeGrant.create({
      data: { userId: teacher.id, scopeId, grantedBy: teacher.id },
    });
    const profile = await db.policyProfile.create({
      data: {
        name: `e2e-probe-${randomUUID()}`,
        description: 'Affected-client probe profile',
        status: 'ACTIVE',
      },
    });
    const version = await db.policyVersion.create({
      data: {
        profileId: profile.id,
        versionNumber: 1,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: options.blockedDomains ?? ['example.com'],
          allowedDomains: [],
          blockedServices: [],
        },
      },
    });
    // A scope grant alone does not authorize a profile: the profile must be
    // assigned to the scope and this version approved for it.
    await db.policyProfileScope.create({
      data: {
        profileId: profile.id,
        scopeId,
        approvals: { create: { version: { connect: { id: version.id } } } },
      },
    });
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      scopeId,
      issuedAt: new Date(),
      state: options.state ?? 'OPEN',
    });
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { policyProfileId: profile.id },
    });
    let leaseId: string | null = null;
    if (options.lease) {
      // A verified lease written directly, so these tests do not contend for
      // the single AdGuard target that a real APPLY owns.
      const lease = await db.policyLease.create({
        data: {
          classroomSessionId: classroom.id,
          scopeId,
          policyVersionId: version.id,
          leaseState: 'VERIFIED',
          ownedChanges: {
            schemaVersion: 1,
            changes: options.lease,
          } as unknown as Prisma.InputJsonObject,
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      leaseId = lease.id;
    }
    return { classroom, scopeId, leaseId };
  }

  function connectGuest(classroomId: string, cookie: string) {
    const socket = io(url, {
      path: '/api/sessions/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { kind: 'guest', classroomId },
      extraHeaders: { Origin: origin, Cookie: cookie },
    });
    clients.push(socket);
    const notices: PolicyProbeRequestNotice[] = [];
    socket.on('policy:probe-requested', (notice: PolicyProbeRequestNotice) =>
      notices.push(notice),
    );
    return new Promise<{ socket: Socket; notices: PolicyProbeRequestNotice[] }>(
      (resolve, reject) => {
        socket.once('session:ready', () => resolve({ socket, notices }));
        socket.once('connect_error', reject);
      },
    );
  }

  async function joinGuest(classroom: { id: string; code: string }) {
    const joined = await http()
      .post('/api/sessions/join')
      .set('Origin', origin)
      .set('X-Forwarded-For', forwardedFor())
      .send({
        code: classroom.code,
        displayName: `Guest ${randomBytes(2).toString('hex')}`,
        requestKey: randomUUID(),
      })
      .expect(200);
    return {
      participantId: (joined.body as JoinResponse).participantId,
      pendingCookie: cookieFrom(joined, 'student_pending'),
    };
  }

  async function admitGuest(
    classroom: { id: string; code: string },
    teacher: { cookie: string },
  ): Promise<Guest> {
    const { participantId, pendingCookie } = await joinGuest(classroom);
    await http()
      .post(
        `/api/sessions/${classroom.id}/participants/${participantId}/actions`,
      )
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({ action: 'APPROVE' })
      .expect(200);
    const session = await http()
      .post(`/api/sessions/${classroom.id}/participant-session`)
      .set('Origin', origin)
      .set('Cookie', pendingCookie)
      .expect(200);
    const cookie = cookieFrom(session, 'student_session');
    const { socket, notices } = await connectGuest(classroom.id, cookie);
    return { participantId, cookie, socket, notices };
  }

  function startRound(classroomId: string, cookie: string, body: object = {}) {
    return http()
      .post(`/api/sessions/${classroomId}/policy-probe-rounds`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(body);
  }

  async function latest(classroomId: string, cookie: string) {
    const response = await http()
      .get(`/api/sessions/${classroomId}/policy-probe-rounds/latest`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .expect(200);
    return response.body as PolicyProbeRoundResponse;
  }

  function requestProbe(classroomId: string, cookie: string, roundId: string) {
    return http()
      .post(`/api/sessions/${classroomId}/policy-probes`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ roundId });
  }

  async function challenge(classroomId: string, guest: Guest, roundId: string) {
    const response = await requestProbe(
      classroomId,
      guest.cookie,
      roundId,
    ).expect(201);
    const body = response.body as PolicyProbeChallengeResponse;
    const hostname = PROBE_URL.exec(body.probeUrl)?.[1];
    if (!hostname) throw new Error('unexpected probe URL ' + body.probeUrl);
    return { ...body, hostname };
  }

  function report(
    classroomId: string,
    cookie: string,
    probeId: string,
    clientOutcome: string,
  ) {
    return http()
      .post(`/api/sessions/${classroomId}/policy-probes/${probeId}/result`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ clientOutcome, elapsedMs: 35 });
  }

  async function waitForNotices(guests: Guest[], count: number) {
    const deadline = Date.now() + 3000;
    const total = () => guests.reduce((sum, g) => sum + g.notices.length, 0);
    while (total() < count && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    // Allow any unexpected extra notice to arrive before counting.
    await new Promise((resolve) => setTimeout(resolve, 100));
    return total();
  }

  function deviceFor(round: PolicyProbeRoundResponse) {
    const done = round.devices.filter((device) => device.result !== 'PENDING');
    expect(done).toHaveLength(1);
    return done[0];
  }

  async function policyFingerprint() {
    const [leases, operations, audits, owners] = await Promise.all([
      db.policyLease.findMany({ orderBy: { id: 'asc' } }),
      db.policyOperation.findMany({ orderBy: { id: 'asc' } }),
      db.auditEvent.findMany({ orderBy: { id: 'asc' } }),
      db.policyTargetOwnership.findMany(),
    ]);
    return JSON.stringify(
      { leases, operations, audits, owners },
      (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value,
    );
  }

  const ownedLease: OwnedChange[] = [
    { kind: 'USER_RULE', value: OWNED_RULE, applied: true },
  ];

  beforeAll(async () => {
    process.env.ADGUARD_DNS_HOST = '127.0.0.1';
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AdGuardClient)
      .useValue(fake.asClient())
      .overrideProvider(DNS_RESOLVER_EXECUTOR)
      .useValue(fake.asDnsExecutor())
      .overrideProvider(AFFECTED_CLIENT_PROBE_SETTINGS)
      .useValue({ ...DEFAULT_AFFECTED_CLIENT_PROBE_SETTINGS, retryDelayMs: 20 })
      .overrideProvider(AFFECTED_CLIENT_PROBE_CLOCK)
      .useValue(() => Date.now() + clockOffsetMs)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    // Stand in for the trusted local proxy, as the admission suite does.
    (
      app.getHttpAdapter().getInstance() as {
        set(name: string, value: unknown): void;
      }
    ).set('trust proxy', 'loopback');
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    origin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    db = app.get(PrismaService);
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
  }, 60_000);

  beforeEach(() => {
    fake.reset();
    clockOffsetMs = 0;
  });

  afterEach(() => {
    for (const client of clients.splice(0)) client.disconnect();
  });

  afterAll(async () => {
    await app?.close();
  }, 30_000);

  it('an operator applies restrictions, a device probes, AdGuard records it and the system confirms the block', async () => {
    const teacher = await signInTeacher();
    const { classroom, scopeId } = await createClass(teacher);
    const operator = await signInNetOperator(scopeId);

    // A NET operator applies the approved version through the ordinary APPLY
    // path (policy operations are limited to SYS/NET); the class teacher runs
    // the probe.
    const applied = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', origin)
      .set('Cookie', operator.cookie)
      .send({
        classroomSessionId: classroom.id,
        operationId: `op-${randomUUID()}`,
      })
      .expect(200);
    const operation = applied.body as PolicyOperationStatusResponse;
    expect(operation.uiStatus).toBe('VERIFIED');
    expect(fake.userRules).toContain(OWNED_RULE);

    const guest = await admitGuest(classroom, teacher);
    const before = await policyFingerprint();

    const started = await startRound(classroom.id, teacher.cookie).expect(201);
    const round = started.body as PolicyProbeRoundResponse;
    expect(round).toMatchObject({
      classroomSessionId: classroom.id,
      policyLeaseId: operation.lease.id,
      probedDomain: 'example.com',
      status: 'RUNNING',
      selectedDevices: 1,
      source: 'AFFECTED_CLIENT',
    });
    expect(await waitForNotices([guest], 1)).toBe(1);
    expect(guest.notices[0]).toEqual({
      classroomSessionId: classroom.id,
      roundId: round.roundId,
      expiresAt: round.expiresAt,
    });

    // The device opens its unique hostname through the classroom DNS.
    const probe = await challenge(classroom.id, guest, round.roundId);
    expect(probe.timeoutMs).toBe(5000);
    fake.simulateDeviceQuery(probe.hostname);
    const reported = await report(
      classroom.id,
      guest.cookie,
      probe.probeId,
      'UNREACHABLE',
    ).expect(202);
    expect(reported.body).toEqual({ recorded: true });

    const summary = await latest(classroom.id, teacher.cookie);
    expect(summary.status).toBe('COMPLETE');
    expect(summary.devices).toEqual([
      {
        device: 1,
        result: 'CONFIRMED_BLOCKED',
        adguardObserved: 'OWNED_RULE_FILTERED',
        clientReported: 'UNREACHABLE',
        checkedAt: expect.any(String) as string,
      },
    ]);
    expect(summary.counts.CONFIRMED_BLOCKED).toBe(1);
    // Device evidence is never exposed as raw data or names.
    const text = JSON.stringify(summary);
    expect(text).not.toContain(guest.participantId);
    expect(text).not.toContain(probe.hostname);
    expect(text).not.toMatch(/192\.0\.2\./);
    // The query log was read for the probe hostname, never by client.
    expect(fake.queryLogCalls).toContainEqual({
      search: probe.hostname,
      limit: 20,
    });
    for (const call of fake.queryLogCalls)
      expect(call).not.toHaveProperty('client');

    // No lease, operation, ownership or audit record changed.
    expect(await policyFingerprint()).toBe(before);

    // Cleanup: a manual restore is refused while the class is OPEN (D04).
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { classroomState: 'ENDING' },
    });
    await http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', origin)
      .set('Cookie', operator.cookie)
      .send({ leaseId: operation.lease.id })
      .expect(200);
  }, 60_000);

  it('33. a class opened through teacher Start runs a probe round; the round changes no policy record; End restores', async () => {
    // The previous test leaves its class ENDING with its lease restored; the
    // interim one-class rule (D06/D07) would refuse this Start.
    await db.classroomSession.updateMany({
      where: {
        classroomState: { in: ['OPEN', 'ENDING'] },
        policyLeases: {
          none: {
            leaseState: {
              in: [
                'APPLYING',
                'VERIFIED',
                'DEGRADED',
                'RESTORING',
                'UNRESOLVED',
              ],
            },
          },
        },
      },
      data: { classroomState: 'ENDED', endedAt: new Date() },
    });
    const teacher = await signInTeacher();
    const { classroom } = await createClass(teacher, { state: 'CREATED' });

    // D04 Start: teacher APPLY, verification, then the opening gate. The
    // probe is not a prerequisite (D04 item 10); it runs after opening.
    const opened = await app
      .get(ClassroomManagementService)
      .startRestricted(teacher.id, classroom.id);
    expect(opened).toMatchObject({
      classroomState: 'OPEN',
      restrictionStatus: 'VERIFIED',
    });
    expect(fake.userRules).toContain(OWNED_RULE);

    const guest = await admitGuest(classroom, teacher);
    const before = await policyFingerprint();
    const round = (await startRound(classroom.id, teacher.cookie).expect(201))
      .body as PolicyProbeRoundResponse;
    expect(round).toMatchObject({ status: 'RUNNING', selectedDevices: 1 });
    expect(await waitForNotices([guest], 1)).toBe(1);
    const probe = await challenge(classroom.id, guest, round.roundId);
    fake.simulateDeviceQuery(probe.hostname);
    await report(
      classroom.id,
      guest.cookie,
      probe.probeId,
      'UNREACHABLE',
    ).expect(202);
    const summary = await latest(classroom.id, teacher.cookie);
    expect(summary.status).toBe('COMPLETE');
    expect(summary.counts.CONFIRMED_BLOCKED).toBe(1);
    expect(await policyFingerprint()).toBe(before);

    const ended = await http()
      .post(`/api/sessions/${classroom.id}/end`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .expect(200);
    expect(ended.body).toMatchObject({
      classroomState: 'ENDED',
      restrictionStatus: 'RESTORED',
    });
    expect(fake.userRules).not.toContain(OWNED_RULE);
  }, 60_000);

  it.each([
    [
      'a device that does not use the classroom DNS',
      'UNREACHABLE',
      () => undefined,
      { result: 'NOT_USING_CLASSROOM_DNS', adguardObserved: 'NOT_OBSERVED' },
    ],
    [
      'a site that opened on the device',
      'REACHABLE',
      (hostname: string) => fake.simulateDeviceQuery(hostname),
      { result: 'OPENED_ON_DEVICE', adguardObserved: 'OWNED_RULE_FILTERED' },
    ],
    [
      'a query AdGuard did not block',
      'TIMED_OUT',
      (hostname: string) => {
        fake.userRules = [];
        fake.simulateDeviceQuery(hostname);
      },
      { result: 'NOT_BLOCKED', adguardObserved: 'NOT_FILTERED' },
    ],
    [
      'a block by a filter list',
      'UNREACHABLE',
      (hostname: string) => {
        fake.userRules = [];
        fake.filterListRules = [OWNED_RULE];
        fake.simulateDeviceQuery(hostname);
      },
      { result: 'NOT_ATTRIBUTED', adguardObserved: 'FILTERED_NOT_OWNED' },
    ],
    [
      'an entry that names several rules',
      'UNREACHABLE',
      (hostname: string) =>
        fake.queryLogRecords.push({
          time: new Date().toISOString(),
          client: '192.0.2.50',
          questionName: hostname,
          questionType: 'A',
          reason: 'FilteredBlackList',
          status: 'NOERROR',
          ruleTexts: [OWNED_RULE, '||other.test^'],
          customRuleTexts: [OWNED_RULE, '||other.test^'],
        }),
      { result: 'NOT_ATTRIBUTED', adguardObserved: 'AMBIGUOUS' },
    ],
    [
      'an unreadable query log',
      'UNREACHABLE',
      () => {
        fake.queryLogFailureStatus = 500;
      },
      { result: 'INCONCLUSIVE', adguardObserved: 'UNAVAILABLE' },
    ],
  ])(
    'reports %s',
    async (_label, outcome, arrange, expected) => {
      fake.userRules = [...fake.userRules, OWNED_RULE];
      const teacher = await signInTeacher();
      const { classroom } = await createClass(teacher, { lease: ownedLease });
      const guest = await admitGuest(classroom, teacher);
      const round = (await startRound(classroom.id, teacher.cookie).expect(201))
        .body as PolicyProbeRoundResponse;
      const probe = await challenge(classroom.id, guest, round.roundId);
      arrange(probe.hostname);
      await report(classroom.id, guest.cookie, probe.probeId, outcome).expect(
        202,
      );
      expect(
        deviceFor(await latest(classroom.id, teacher.cookie)),
      ).toMatchObject({
        ...expected,
        clientReported: outcome,
      });
    },
    30_000,
  );

  it('lets only selected, admitted devices take part', async () => {
    fake.userRules = [...fake.userRules, OWNED_RULE];
    const teacher = await signInTeacher();
    const { classroom } = await createClass(teacher, { lease: ownedLease });
    const selected = await admitGuest(classroom, teacher);
    const round = (await startRound(classroom.id, teacher.cookie).expect(201))
      .body as PolicyProbeRoundResponse;

    // A device admitted after the round started was not selected.
    const late = await admitGuest(classroom, teacher);
    const lateResponse = await requestProbe(
      classroom.id,
      late.cookie,
      round.roundId,
    ).expect(404);
    expect(lateResponse.body).toMatchObject({ code: 'PROBE_NOT_FOUND' });
    expect(late.notices).toHaveLength(0);

    // A pending guest has no student session.
    const pending = await joinGuest(classroom);
    await requestProbe(
      classroom.id,
      pending.pendingCookie,
      round.roundId,
    ).expect(401);

    // A student cannot use the teacher routes.
    await startRound(classroom.id, selected.cookie).expect(401);
    await http()
      .get(`/api/sessions/${classroom.id}/policy-probe-rounds/latest`)
      .set('Origin', origin)
      .set('Cookie', selected.cookie)
      .expect(401);

    // A removed participant is refused even though it was selected.
    await http()
      .post(
        `/api/sessions/${classroom.id}/participants/${selected.participantId}/actions`,
      )
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({ action: 'REMOVE' })
      .expect(200);
    await requestProbe(classroom.id, selected.cookie, round.roundId).expect(
      403,
    );
  }, 30_000);

  it('ends a probe when the restrictions change', async () => {
    fake.userRules = [...fake.userRules, OWNED_RULE];
    const teacher = await signInTeacher();
    const { classroom, leaseId } = await createClass(teacher, {
      lease: ownedLease,
    });
    const first = await admitGuest(classroom, teacher);
    const second = await admitGuest(classroom, teacher);
    const round = (await startRound(classroom.id, teacher.cookie).expect(201))
      .body as PolicyProbeRoundResponse;
    const probe = await challenge(classroom.id, first, round.roundId);
    fake.simulateDeviceQuery(probe.hostname);

    await db.policyLease.update({
      where: { id: leaseId! },
      data: { leaseState: 'RESTORED' },
    });

    await report(classroom.id, first.cookie, probe.probeId, 'REACHABLE').expect(
      202,
    );
    expect(deviceFor(await latest(classroom.id, teacher.cookie))).toMatchObject(
      {
        result: 'INCONCLUSIVE',
        adguardObserved: 'NOT_CHECKED',
        clientReported: 'REACHABLE',
      },
    );
    const refused = await requestProbe(
      classroom.id,
      second.cookie,
      round.roundId,
    ).expect(409);
    expect(refused.body).toMatchObject({ code: 'POLICY_CHANGED' });
  }, 30_000);

  it('accepts one report per challenge and refuses expired ones', async () => {
    fake.userRules = [...fake.userRules, OWNED_RULE];
    const teacher = await signInTeacher();
    const { classroom } = await createClass(teacher, { lease: ownedLease });
    const first = await admitGuest(classroom, teacher);
    const second = await admitGuest(classroom, teacher);
    const round = (await startRound(classroom.id, teacher.cookie).expect(201))
      .body as PolicyProbeRoundResponse;

    const probe = await challenge(classroom.id, first, round.roundId);
    fake.simulateDeviceQuery(probe.hostname);
    await report(
      classroom.id,
      first.cookie,
      probe.probeId,
      'UNREACHABLE',
    ).expect(202);
    const again = await report(
      classroom.id,
      first.cookie,
      probe.probeId,
      'UNREACHABLE',
    ).expect(409);
    expect(again.body).toMatchObject({ code: 'PROBE_ALREADY_REPORTED' });
    await requestProbe(classroom.id, first.cookie, round.roundId).expect(409);
    // Another device cannot report on this challenge.
    await report(
      classroom.id,
      second.cookie,
      probe.probeId,
      'REACHABLE',
    ).expect(404);

    const late = await challenge(classroom.id, second, round.roundId);
    clockOffsetMs = 61_000;
    await report(
      classroom.id,
      second.cookie,
      late.probeId,
      'UNREACHABLE',
    ).expect(404);

    clockOffsetMs = 121_000;
    const summary = await latest(classroom.id, teacher.cookie);
    expect(summary.status).toBe('COMPLETE');
    expect(summary.counts).toMatchObject({
      CONFIRMED_BLOCKED: 1,
      INCONCLUSIVE: 1,
      PENDING: 0,
    });
  }, 30_000);

  it('runs one round at a time and asks at most ten of eleven connected devices', async () => {
    fake.userRules = [...fake.userRules, OWNED_RULE];
    const teacher = await signInTeacher();
    const { classroom } = await createClass(teacher, { lease: ownedLease });
    const guests: Guest[] = [];
    for (let i = 0; i < 11; i++)
      guests.push(await admitGuest(classroom, teacher));

    const round = (await startRound(classroom.id, teacher.cookie).expect(201))
      .body as PolicyProbeRoundResponse;
    expect(round.selectedDevices).toBe(10);
    expect(await waitForNotices(guests, 10)).toBe(10);
    expect(guests.filter((guest) => guest.notices.length > 1)).toHaveLength(0);

    const second = await startRound(classroom.id, teacher.cookie).expect(409);
    expect(second.body).toMatchObject({ code: 'PROBE_ROUND_ACTIVE' });

    clockOffsetMs = 121_000;
    await startRound(classroom.id, teacher.cookie).expect(201);
  }, 60_000);

  it('refuses other teachers and malformed requests', async () => {
    fake.userRules = [...fake.userRules, OWNED_RULE];
    const teacher = await signInTeacher();
    const { classroom, scopeId } = await createClass(teacher, {
      lease: ownedLease,
    });
    const guest = await admitGuest(classroom, teacher);

    const other = await signInTeacher();
    await db.userScopeGrant.create({
      data: { userId: other.id, scopeId, grantedBy: other.id },
    });
    const denied = await startRound(classroom.id, other.cookie).expect(403);
    expect(denied.body).toMatchObject({ code: 'CLASSROOM_ACCESS_DENIED' });

    await startRound(classroom.id, teacher.cookie, {
      domain: 'other.test',
    }).expect(400);
    await startRound(classroom.id, teacher.cookie, { extra: true }).expect(400);

    const round = (await startRound(classroom.id, teacher.cookie).expect(201))
      .body as PolicyProbeRoundResponse;
    await http()
      .post(`/api/sessions/${classroom.id}/policy-probes`)
      .set('Origin', origin)
      .set('Cookie', guest.cookie)
      .send({ roundId: round.roundId, domain: 'evil.test' })
      .expect(400);
    const probe = await challenge(classroom.id, guest, round.roundId);
    await report(classroom.id, guest.cookie, probe.probeId, 'BLOCKED').expect(
      400,
    );
    await http()
      .post(
        `/api/sessions/${classroom.id}/policy-probes/${probe.probeId}/result`,
      )
      .set('Origin', origin)
      .set('Cookie', guest.cookie)
      .send({
        clientOutcome: 'UNREACHABLE',
        elapsedMs: 10,
        adguardObserved: 'OWNED_RULE_FILTERED',
      })
      .expect(400);
  }, 30_000);
});
