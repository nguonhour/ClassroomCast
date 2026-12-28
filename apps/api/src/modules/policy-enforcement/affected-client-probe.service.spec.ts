import { randomUUID } from 'node:crypto';
import type {
  AdGuardQueryLogEntrySummary,
  AdGuardQueryLogRequest,
} from '../../adapters/adguard/adguard.client';
import type { AuthenticatedParticipant } from '../participants/admitted-participant.guard';
import { AffectedClientProbeService } from './affected-client-probe.service';
import { AffectedClientProbeStore } from './affected-client-probe.store';

const NOW = Date.parse('2026-12-28T10:00:00.000Z');
const OWNED = '||example.com^';
const PROBE_URL = /^https:\/\/(ccp-[a-z2-7]{26}\.example\.com)\/$/;

/** In-memory stand-in for the Redis JSON helpers (expiry is not simulated). */
class FakeRedis {
  readonly values = new Map<string, string>();
  failing = false;

  private check() {
    if (this.failing) throw new Error('Redis unavailable');
  }
  getJson<T>(key: string): Promise<T | null> {
    this.check();
    const raw = this.values.get(key);
    return Promise.resolve(raw === undefined ? null : (JSON.parse(raw) as T));
  }
  setJson(key: string, value: unknown): Promise<void> {
    this.check();
    this.values.set(key, JSON.stringify(value));
    return Promise.resolve();
  }
  setJsonIfAbsent(key: string, value: unknown): Promise<boolean> {
    this.check();
    if (this.values.has(key)) return Promise.resolve(false);
    this.values.set(key, JSON.stringify(value));
    return Promise.resolve(true);
  }
  deleteJsonIfEquals(key: string, expected: unknown): Promise<boolean> {
    this.check();
    if (this.values.get(key) !== JSON.stringify(expected)) {
      return Promise.resolve(false);
    }
    this.values.delete(key);
    return Promise.resolve(true);
  }
}

type Lease = { id: string; leaseState: string; ownedChanges: unknown };

describe('AffectedClientProbeService (T16.82 Phase 2)', () => {
  const teacherId = randomUUID();
  const classroomId = randomUUID();
  const scopeId = randomUUID();
  const leaseId = randomUUID();
  let now: number;
  let redis: FakeRedis;
  let classroom: {
    id: string;
    teacherId: string;
    scopeId: string;
    classroomState: string;
  } | null;
  let lease: Lease | null;
  let admittedIds: string[];
  let connectedIds: string[];
  let logEntries: AdGuardQueryLogEntrySummary[];
  let queryLog: jest.Mock<
    Promise<{ entries: AdGuardQueryLogEntrySummary[]; oldest: null }>,
    [AdGuardQueryLogRequest]
  >;
  let authorizeScopeRead: jest.Mock;
  let requestPolicyProbe: jest.Mock;
  let db: Record<string, Record<string, jest.Mock>>;
  let service: AffectedClientProbeService;

  function ownedChanges(
    changes: { kind?: string; value: string; applied: boolean | null }[],
  ) {
    return {
      schemaVersion: 1,
      changes: changes.map((change) => ({ kind: 'USER_RULE', ...change })),
    };
  }

  function participant(id: string): AuthenticatedParticipant {
    return {
      participantId: id,
      classroomSessionId: classroomId,
      displayName: null,
    };
  }

  function owned(
    hostname: string,
    overrides = {},
  ): AdGuardQueryLogEntrySummary {
    return {
      time: new Date(now).toISOString(),
      questionName: hostname,
      questionType: 'A',
      reason: 'FilteredBlackList',
      status: 'NOERROR',
      ruleTexts: [OWNED],
      customRuleTexts: [OWNED],
      clientMatched: null,
      ...overrides,
    };
  }

  beforeEach(() => {
    now = NOW;
    redis = new FakeRedis();
    classroom = { id: classroomId, teacherId, scopeId, classroomState: 'OPEN' };
    lease = {
      id: leaseId,
      leaseState: 'VERIFIED',
      ownedChanges: ownedChanges([
        { value: '@@||docs.example.com^', applied: true },
        { value: OWNED, applied: true },
        { value: '||second.test^', applied: true },
        { kind: 'BLOCKED_SERVICE', value: 'youtube', applied: true },
      ]),
    };
    admittedIds = [randomUUID(), randomUUID()];
    connectedIds = [...admittedIds];
    logEntries = [];
    queryLog = jest.fn((request: AdGuardQueryLogRequest) =>
      Promise.resolve({
        entries: logEntries.filter((entry) =>
          entry.questionName?.includes(request.search ?? ''),
        ),
        oldest: null,
      }),
    );
    authorizeScopeRead = jest.fn().mockResolvedValue({ id: scopeId });
    requestPolicyProbe = jest.fn();
    // Read methods only: any write would throw and fail the test.
    db = {
      classroomSession: {
        findUnique: jest.fn(() => Promise.resolve(classroom)),
      },
      policyLease: {
        findFirst: jest.fn(
          ({
            where,
          }: {
            where: { id?: string; leaseState: { in: string[] } };
          }) =>
            Promise.resolve(
              lease &&
                (!where.id || where.id === lease.id) &&
                where.leaseState.in.includes(lease.leaseState)
                ? lease
                : null,
            ),
        ),
      },
      participant: {
        findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            admittedIds
              .filter((id) => where.id.in.includes(id))
              .map((id) => ({ id })),
          ),
        ),
      },
    };
    service = new AffectedClientProbeService(
      db as never,
      { authorizeScopeRead } as never,
      { queryLog } as never,
      {
        connectedAdmittedParticipants: jest.fn(() => connectedIds),
        requestPolicyProbe,
      } as never,
      new AffectedClientProbeStore(redis as never),
      { retryDelayMs: 0 },
      () => now,
    );
  });

  async function startRound(domain?: string) {
    return service.startRound(teacherId, classroomId, domain ? { domain } : {});
  }

  async function challengeFor(roundId: string, participantId: string) {
    const challenge = await service.issueChallenge(
      participant(participantId),
      classroomId,
      roundId,
    );
    const hostname = PROBE_URL.exec(challenge.probeUrl)?.[1];
    if (!hostname) throw new Error('unexpected probe URL');
    return { ...challenge, hostname };
  }

  describe('starting a round', () => {
    it('asks connected admitted devices and returns a pending summary', async () => {
      const round = await startRound();
      expect(round).toMatchObject({
        classroomSessionId: classroomId,
        policyLeaseId: leaseId,
        probedDomain: 'example.com',
        status: 'RUNNING',
        selectedDevices: 2,
        source: 'AFFECTED_CLIENT',
        startedAt: new Date(NOW).toISOString(),
        expiresAt: new Date(NOW + 120_000).toISOString(),
      });
      expect(round.devices).toEqual([
        {
          device: 1,
          result: 'PENDING',
          adguardObserved: 'NOT_CHECKED',
          clientReported: 'NO_REPORT',
          checkedAt: null,
        },
        {
          device: 2,
          result: 'PENDING',
          adguardObserved: 'NOT_CHECKED',
          clientReported: 'NO_REPORT',
          checkedAt: null,
        },
      ]);
      expect(round.counts.PENDING).toBe(2);
      expect(authorizeScopeRead).toHaveBeenCalledWith(teacherId, scopeId);
      expect(requestPolicyProbe).toHaveBeenCalledTimes(1);
      const [ids, notice] = requestPolicyProbe.mock.calls[0] as [
        string[],
        object,
      ];
      expect([...ids].sort()).toEqual([...admittedIds].sort());
      // The notice carries no domain or hostname.
      expect(notice).toEqual({
        classroomSessionId: classroomId,
        roundId: round.roundId,
        expiresAt: round.expiresAt,
      });
    });

    it('never names devices or participants in the summary', async () => {
      const round = await startRound();
      const text = JSON.stringify(round);
      for (const id of admittedIds) expect(text).not.toContain(id);
    });

    it('asks at most ten devices, chosen from the admitted ones', async () => {
      admittedIds = Array.from({ length: 12 }, () => randomUUID());
      connectedIds = [...admittedIds, randomUUID()];
      const round = await startRound();
      expect(round.selectedDevices).toBe(10);
      const [ids] = requestPolicyProbe.mock.calls[0] as [string[]];
      expect(new Set(ids).size).toBe(10);
      for (const id of ids) expect(admittedIds).toContain(id);
    });

    it('skips connected guests that are no longer admitted', async () => {
      connectedIds = [...admittedIds, randomUUID()];
      const round = await startRound();
      expect(round.selectedDevices).toBe(2);
    });

    it('accepts a domain the lease blocks and rejects any other', async () => {
      await expect(startRound('second.test')).resolves.toMatchObject({
        probedDomain: 'second.test',
      });
      now += 120_000;
      for (const domain of ['docs.example.com', 'other.test', 'youtube']) {
        await expect(startRound(domain)).rejects.toMatchObject({
          status: 400,
          response: { code: 'INVALID_PROBE_DOMAIN' },
        });
      }
    });

    it.each([
      [
        'the class is missing',
        () => (classroom = null),
        404,
        'CLASSROOM_NOT_FOUND',
      ],
      [
        'another teacher owns the class',
        () => (classroom!.teacherId = randomUUID()),
        403,
        'CLASSROOM_ACCESS_DENIED',
      ],
      [
        'the class is not open',
        () => (classroom!.classroomState = 'CREATED'),
        409,
        'CLASSROOM_NOT_OPEN',
      ],
      [
        'no lease is active',
        () => (lease = null),
        409,
        'POLICY_NOT_VERIFIABLE',
      ],
      [
        'the lease is still applying',
        () => (lease!.leaseState = 'APPLYING'),
        409,
        'POLICY_NOT_VERIFIABLE',
      ],
      [
        'the lease is restoring',
        () => (lease!.leaseState = 'RESTORING'),
        409,
        'POLICY_NOT_VERIFIABLE',
      ],
      [
        'no block rule is applied',
        () =>
          (lease!.ownedChanges = ownedChanges([
            { value: '@@||docs.example.com^', applied: true },
            { value: OWNED, applied: null },
            { value: '||second.test^', applied: false },
          ])),
        409,
        'NO_PROBE_RULE',
      ],
      [
        'no device is connected',
        () => (connectedIds = []),
        409,
        'NO_CONNECTED_DEVICES',
      ],
      [
        'connected guests are not admitted',
        () => (admittedIds = []),
        409,
        'NO_CONNECTED_DEVICES',
      ],
    ])('refuses when %s', async (_label, arrange, status, code) => {
      arrange();
      await expect(startRound()).rejects.toMatchObject({
        status,
        response: { code },
      });
      expect(requestPolicyProbe).not.toHaveBeenCalled();
    });

    it('passes on a refused scope grant', async () => {
      authorizeScopeRead.mockRejectedValue(
        Object.assign(new Error('denied'), { status: 403 }),
      );
      await expect(startRound()).rejects.toMatchObject({ status: 403 });
      expect(requestPolicyProbe).not.toHaveBeenCalled();
    });

    it('runs one round at a time per class, and allows a new one after it ends', async () => {
      await startRound();
      await expect(startRound()).rejects.toMatchObject({
        status: 409,
        response: { code: 'PROBE_ROUND_ACTIVE' },
      });
      now += 120_000;
      await expect(startRound()).resolves.toMatchObject({ status: 'RUNNING' });
    });

    it('reports Redis loss as unavailable', async () => {
      redis.failing = true;
      await expect(startRound()).rejects.toMatchObject({
        status: 503,
        response: { code: 'PROBE_UNAVAILABLE' },
      });
    });
  });

  describe('issuing a challenge', () => {
    it('gives a selected device a unique hostname under the probed domain', async () => {
      const round = await startRound();
      const first = await challengeFor(round.roundId, admittedIds[0]);
      const second = await challengeFor(round.roundId, admittedIds[1]);
      expect(first.hostname).not.toBe(second.hostname);
      expect(first).toMatchObject({
        timeoutMs: 5000,
        expiresAt: new Date(NOW + 60_000).toISOString(),
      });
    });

    it('never lets a challenge outlive its round', async () => {
      const round = await startRound();
      now += 100_000;
      const challenge = await challengeFor(round.roundId, admittedIds[0]);
      expect(challenge.expiresAt).toBe(round.expiresAt);
    });

    it.each([
      [
        'an unselected participant',
        (_round: string) => [randomUUID(), _round, classroomId],
      ],
      ['an unknown round', () => [undefined, randomUUID(), classroomId]],
      ['another class', (round: string) => [undefined, round, randomUUID()]],
    ])('answers 404 for %s', async (_label, build) => {
      const round = await startRound();
      const [participantId, roundId, classId] = build(round.roundId) as [
        string | undefined,
        string,
        string,
      ];
      await expect(
        service.issueChallenge(
          participant(participantId ?? admittedIds[0]),
          classId,
          roundId,
        ),
      ).rejects.toMatchObject({
        status: 404,
        response: { code: 'PROBE_NOT_FOUND' },
      });
    });

    it('answers 404 once the round has ended', async () => {
      const round = await startRound();
      now += 120_000;
      await expect(
        service.issueChallenge(
          participant(admittedIds[0]),
          classroomId,
          round.roundId,
        ),
      ).rejects.toMatchObject({
        status: 404,
        response: { code: 'PROBE_NOT_FOUND' },
      });
    });

    it('issues one challenge per device per round', async () => {
      const round = await startRound();
      await challengeFor(round.roundId, admittedIds[0]);
      await expect(
        service.issueChallenge(
          participant(admittedIds[0]),
          classroomId,
          round.roundId,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'PROBE_ALREADY_ISSUED' },
      });
    });

    it.each([
      ['the lease was restored', () => (lease!.leaseState = 'RESTORED')],
      [
        'the probed rule is no longer applied',
        () =>
          (lease!.ownedChanges = ownedChanges([
            { value: OWNED, applied: false },
          ])),
      ],
    ])('refuses when %s', async (_label, change) => {
      const round = await startRound();
      change();
      await expect(
        service.issueChallenge(
          participant(admittedIds[0]),
          classroomId,
          round.roundId,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'POLICY_CHANGED' },
      });
    });
  });

  describe('recording a result', () => {
    async function probeAndReport(
      outcome: 'UNREACHABLE' | 'TIMED_OUT' | 'REACHABLE' | 'NOT_RUN',
      arrangeLog: (hostname: string) => void = () => undefined,
    ) {
      const round = await startRound();
      const challenge = await challengeFor(round.roundId, admittedIds[0]);
      arrangeLog(challenge.hostname);
      const response = await service.recordResult(
        participant(admittedIds[0]),
        classroomId,
        challenge.probeId,
        { clientOutcome: outcome, elapsedMs: 40 },
      );
      expect(response).toEqual({ recorded: true });
      const summary = await service.latestRound(teacherId, classroomId);
      return {
        challenge,
        summary,
        device: summary.devices.find((device) => device.result !== 'PENDING'),
      };
    }

    it('confirms a block only from AdGuard evidence of the owned rule', async () => {
      const { challenge, device, summary } = await probeAndReport(
        'UNREACHABLE',
        (hostname) =>
          logEntries.push(
            owned(hostname),
            owned(hostname, { questionType: 'HTTPS' }),
          ),
      );
      expect(device).toMatchObject({
        result: 'CONFIRMED_BLOCKED',
        adguardObserved: 'OWNED_RULE_FILTERED',
        clientReported: 'UNREACHABLE',
        checkedAt: new Date(NOW).toISOString(),
      });
      expect(summary.counts.CONFIRMED_BLOCKED).toBe(1);
      // The log is searched for the probe hostname only, never by client.
      expect(queryLog).toHaveBeenCalledWith({
        search: challenge.hostname,
        limit: 20,
      });
      for (const [request] of queryLog.mock.calls) {
        expect(request).not.toHaveProperty('client');
      }
      expect(JSON.stringify(summary)).not.toContain(challenge.hostname);
    });

    it('re-reads a missing entry, then reports the device off the classroom DNS', async () => {
      const { device } = await probeAndReport('UNREACHABLE');
      expect(device).toMatchObject({
        result: 'NOT_USING_CLASSROOM_DNS',
        adguardObserved: 'NOT_OBSERVED',
      });
      expect(queryLog).toHaveBeenCalledTimes(4);
    });

    it('reports a site that opened on the device, whatever AdGuard shows', async () => {
      const { device } = await probeAndReport('REACHABLE', (hostname) =>
        logEntries.push(owned(hostname)),
      );
      expect(device).toMatchObject({
        result: 'OPENED_ON_DEVICE',
        adguardObserved: 'OWNED_RULE_FILTERED',
        clientReported: 'REACHABLE',
      });
    });

    it('does not attribute a filter-list block to the lease', async () => {
      const { device } = await probeAndReport('UNREACHABLE', (hostname) =>
        logEntries.push(owned(hostname, { customRuleTexts: [] })),
      );
      expect(device).toMatchObject({
        result: 'NOT_ATTRIBUTED',
        adguardObserved: 'FILTERED_NOT_OWNED',
      });
    });

    it('is inconclusive when the query log cannot be read', async () => {
      queryLog.mockRejectedValue(new Error('timed out'));
      const { device } = await probeAndReport('UNREACHABLE');
      expect(device).toMatchObject({
        result: 'INCONCLUSIVE',
        adguardObserved: 'UNAVAILABLE',
      });
    });

    it('does not judge a probe once the lease changed', async () => {
      const round = await startRound();
      const challenge = await challengeFor(round.roundId, admittedIds[0]);
      logEntries.push(owned(challenge.hostname));
      lease!.leaseState = 'RESTORED';
      await service.recordResult(
        participant(admittedIds[0]),
        classroomId,
        challenge.probeId,
        {
          clientOutcome: 'REACHABLE',
          elapsedMs: 10,
        },
      );
      const summary = await service.latestRound(teacherId, classroomId);
      expect(
        summary.devices.find((device) => device.result !== 'PENDING'),
      ).toMatchObject({
        result: 'INCONCLUSIVE',
        adguardObserved: 'NOT_CHECKED',
        clientReported: 'REACHABLE',
      });
      expect(queryLog).not.toHaveBeenCalled();
    });

    it('accepts one report per challenge, only from its own device and in time', async () => {
      const round = await startRound();
      const challenge = await challengeFor(round.roundId, admittedIds[0]);
      const report = { clientOutcome: 'UNREACHABLE' as const, elapsedMs: 5 };
      await expect(
        service.recordResult(
          participant(admittedIds[1]),
          classroomId,
          challenge.probeId,
          report,
        ),
      ).rejects.toMatchObject({
        status: 404,
        response: { code: 'PROBE_NOT_FOUND' },
      });
      await expect(
        service.recordResult(
          participant(admittedIds[0]),
          randomUUID(),
          challenge.probeId,
          report,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.recordResult(
          participant(admittedIds[0]),
          classroomId,
          randomUUID(),
          report,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await service.recordResult(
        participant(admittedIds[0]),
        classroomId,
        challenge.probeId,
        report,
      );
      await expect(
        service.recordResult(
          participant(admittedIds[0]),
          classroomId,
          challenge.probeId,
          report,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'PROBE_ALREADY_REPORTED' },
      });
    });

    it('refuses a report after the challenge expired', async () => {
      const round = await startRound();
      const challenge = await challengeFor(round.roundId, admittedIds[0]);
      now += 60_000;
      await expect(
        service.recordResult(
          participant(admittedIds[0]),
          classroomId,
          challenge.probeId,
          {
            clientOutcome: 'UNREACHABLE',
            elapsedMs: 5,
          },
        ),
      ).rejects.toMatchObject({
        status: 404,
        response: { code: 'PROBE_NOT_FOUND' },
      });
    });

    it('marks devices that never reported as inconclusive once the round ends', async () => {
      await startRound();
      now += 120_000;
      const summary = await service.latestRound(teacherId, classroomId);
      expect(summary.status).toBe('COMPLETE');
      expect(summary.devices.map((device) => device.result)).toEqual([
        'INCONCLUSIVE',
        'INCONCLUSIVE',
      ]);
      expect(summary.counts).toMatchObject({ INCONCLUSIVE: 2, PENDING: 0 });
    });
  });

  describe('reading the latest round', () => {
    it('answers 404 before any round', async () => {
      await expect(
        service.latestRound(teacherId, classroomId),
      ).rejects.toMatchObject({
        status: 404,
        response: { code: 'NO_PROBE_ROUND' },
      });
    });

    it('is limited to the class teacher', async () => {
      await startRound();
      await expect(
        service.latestRound(randomUUID(), classroomId),
      ).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  it('never writes to the database', () => {
    for (const model of Object.values(db)) {
      for (const method of Object.keys(model)) {
        expect(method).toMatch(/^find/);
      }
    }
  });
});
