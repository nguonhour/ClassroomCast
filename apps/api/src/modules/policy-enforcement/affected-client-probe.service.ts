import { randomInt, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  AffectedClientAdGuardObservation,
  AffectedClientDeviceResult,
  AffectedClientResult,
  AffectedClientResultCounts,
  PolicyProbeChallengeResponse,
  PolicyProbeResultRequest,
  PolicyProbeResultResponse,
  PolicyProbeRoundResponse,
  StartPolicyProbeRoundRequest,
} from '@classroomcast/shared';
import { AdGuardClient } from '../../adapters/adguard/adguard.client';
import {
  blockRuleDomain,
  classifyAffectedClient,
  evaluateClientProbeCorrelation,
} from '../../adapters/adguard/client-probe-correlation';
import { PrismaService } from '../../common/database/prisma.service';
import type { AuthenticatedParticipant } from '../participants/admitted-participant.guard';
import { RealtimeServer } from '../realtime/realtime.server';
import {
  AffectedClientProbeStore,
  type StoredProbeChallenge,
  type StoredProbeRound,
} from './affected-client-probe.store';
import {
  ACTIVE_POLICY_LEASE_STATES,
  PolicyLeaseService,
} from './policy-lease.service';

export interface AffectedClientProbeSettings {
  /** Most devices asked in one round. */
  maxDevices: number;
  /** How long devices may request a challenge after a round starts. */
  roundMs: number;
  /** How long one challenge stays valid (never past the round's end). */
  challengeMs: number;
  /** Browser fetch timeout sent to the device. */
  clientTimeoutMs: number;
  /** How long round evidence is kept in Redis. */
  retentionMs: number;
  /** Query-log reads while the probe entry has not appeared yet. */
  convergenceAttempts: number;
  retryDelayMs: number;
  /** Clock skew allowed between the API and AdGuard log timestamps. */
  skewMs: number;
}

export const DEFAULT_AFFECTED_CLIENT_PROBE_SETTINGS: AffectedClientProbeSettings =
  {
    maxDevices: 10,
    roundMs: 120_000,
    challengeMs: 60_000,
    clientTimeoutMs: 5_000,
    retentionMs: 30 * 60_000,
    convergenceAttempts: 4,
    retryDelayMs: 200,
    skewMs: 5_000,
  };

export const AFFECTED_CLIENT_PROBE_SETTINGS = Symbol(
  'AFFECTED_CLIENT_PROBE_SETTINGS',
);
export const AFFECTED_CLIENT_PROBE_CLOCK = Symbol(
  'AFFECTED_CLIENT_PROBE_CLOCK',
);
export type ProbeClock = () => number;

/** Lease states whose applied rules describe what devices should experience. */
const VERIFIABLE_LEASE_STATES = ['VERIFIED', 'DEGRADED'];
const LABEL_PREFIX = 'ccp-';
const NONCE_LENGTH = 26;
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const MAX_HOSTNAME_LENGTH = 253;
const QUERY_LOG_LIMIT = 20;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RESULTS: readonly (AffectedClientResult | 'PENDING')[] = [
  'CONFIRMED_BLOCKED',
  'OPENED_ON_DEVICE',
  'NOT_USING_CLASSROOM_DNS',
  'NOT_BLOCKED',
  'NOT_ATTRIBUTED',
  'INCONCLUSIVE',
  'PENDING',
];

/** 26 base32 characters: 130 random bits, a valid lowercase DNS label part. */
function probeNonce(): string {
  let nonce = '';
  for (let i = 0; i < NONCE_LENGTH; i++) nonce += BASE32[randomInt(32)];
  return nonce;
}

function probeHostname(domain: string): string {
  return `${LABEL_PREFIX}${probeNonce()}.${domain}`;
}

function fitsProbeHostname(domain: string): boolean {
  return (
    LABEL_PREFIX.length + NONCE_LENGTH + 1 + domain.length <=
    MAX_HOSTNAME_LENGTH
  );
}

/** Applied `||domain^` block rules of the lease, in owned-change order. */
function appliedBlockRules(ownedChanges: unknown): string[] {
  const changes =
    ownedChanges && typeof ownedChanges === 'object'
      ? (ownedChanges as { changes?: unknown }).changes
      : undefined;
  if (!Array.isArray(changes)) return [];
  const rules: string[] = [];
  for (const change of changes as unknown[]) {
    if (!change || typeof change !== 'object') continue;
    const { kind, value, applied } = change as Record<string, unknown>;
    if (
      kind === 'USER_RULE' &&
      applied === true &&
      typeof value === 'string' &&
      blockRuleDomain(value) !== null &&
      !rules.includes(value)
    ) {
      rules.push(value);
    }
  }
  return rules;
}

function shuffled<T>(values: readonly T[]): T[] {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const probeNotFound = () =>
  new NotFoundException({
    code: 'PROBE_NOT_FOUND',
    message: 'This device check is not available',
  });

/**
 * Affected-client probe (T16.82 Phase 2). A teacher asks up to ten connected,
 * admitted devices to open a unique hostname under a domain the active lease
 * blocks. AdGuard's query log for that exact hostname is the deciding evidence;
 * the device's own report is untrusted and can never make a pass. Results are
 * temporary (Redis) and never change lease, operation or audit records.
 */
@Injectable()
export class AffectedClientProbeService {
  private readonly settings: AffectedClientProbeSettings;
  private readonly now: ProbeClock;

  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly adguard: AdGuardClient,
    private readonly realtime: RealtimeServer,
    private readonly store: AffectedClientProbeStore,
    @Optional()
    @Inject(AFFECTED_CLIENT_PROBE_SETTINGS)
    settings?: Partial<AffectedClientProbeSettings>,
    @Optional() @Inject(AFFECTED_CLIENT_PROBE_CLOCK) clock?: ProbeClock,
  ) {
    this.settings = { ...DEFAULT_AFFECTED_CLIENT_PROBE_SETTINGS, ...settings };
    this.now = clock ?? Date.now;
  }

  async startRound(
    teacherUserId: string,
    classroomSessionId: string,
    input: StartPolicyProbeRoundRequest,
  ): Promise<PolicyProbeRoundResponse> {
    const classroom = await this.authorizeTeacher(
      teacherUserId,
      classroomSessionId,
    );
    if (classroom.classroomState !== 'OPEN') {
      throw new ConflictException({
        code: 'CLASSROOM_NOT_OPEN',
        message: 'Device checks need a class that is in progress',
      });
    }

    const lease = await this.db.policyLease.findFirst({
      where: {
        classroomSessionId: classroom.id,
        leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, leaseState: true, ownedChanges: true },
    });
    if (!lease || !VERIFIABLE_LEASE_STATES.includes(lease.leaseState)) {
      throw new ConflictException({
        code: 'POLICY_NOT_VERIFIABLE',
        message: 'Restrictions must be applied before devices can be checked',
      });
    }

    const domains = appliedBlockRules(lease.ownedChanges)
      .map((rule) => blockRuleDomain(rule)!)
      .filter(fitsProbeHostname);
    if (domains.length === 0) {
      throw new ConflictException({
        code: 'NO_PROBE_RULE',
        message: 'The applied restrictions have no blocked website to check',
      });
    }
    const requested = input.domain?.toLowerCase();
    if (requested !== undefined && !domains.includes(requested)) {
      throw new BadRequestException({
        code: 'INVALID_PROBE_DOMAIN',
        message: 'Choose a website blocked by the applied restrictions',
      });
    }
    const domain = requested ?? domains[0];

    const connected = this.realtime
      .connectedAdmittedParticipants(classroom.id)
      .filter((id) => UUID_PATTERN.test(id));
    const admitted =
      connected.length === 0
        ? []
        : await this.db.participant.findMany({
            where: {
              id: { in: connected },
              classroomSessionId: classroom.id,
              admissionState: 'ADMITTED',
            },
            select: { id: true },
          });
    if (admitted.length === 0) {
      throw new ConflictException({
        code: 'NO_CONNECTED_DEVICES',
        message: 'No admitted student devices are connected',
      });
    }
    const participantIds = shuffled(admitted.map((row) => row.id)).slice(
      0,
      this.settings.maxDevices,
    );

    const startedAtMs = this.now();
    const round: StoredProbeRound = {
      roundId: randomUUID(),
      classroomSessionId: classroom.id,
      scopeId: classroom.scopeId,
      policyLeaseId: lease.id,
      domain,
      startedAtMs,
      expiresAtMs: startedAtMs + this.settings.roundMs,
      participantIds,
    };
    await this.claimRoundLock(round);
    await this.store.saveRound(round, this.settings.retentionMs);
    this.realtime.requestPolicyProbe(participantIds, {
      classroomSessionId: classroom.id,
      roundId: round.roundId,
      expiresAt: new Date(round.expiresAtMs).toISOString(),
    });
    return this.summarize(round);
  }

  async latestRound(
    teacherUserId: string,
    classroomSessionId: string,
  ): Promise<PolicyProbeRoundResponse> {
    const classroom = await this.authorizeTeacher(
      teacherUserId,
      classroomSessionId,
    );
    const roundId = await this.store.getLatestRoundId(classroom.id);
    const round = roundId ? await this.store.getRound(roundId) : null;
    if (!round) {
      throw new NotFoundException({
        code: 'NO_PROBE_ROUND',
        message: 'No device check has run for this class recently',
      });
    }
    return this.summarize(round);
  }

  async issueChallenge(
    participant: AuthenticatedParticipant,
    classroomSessionId: string,
    roundId: string,
  ): Promise<PolicyProbeChallengeResponse> {
    const round = await this.store.getRound(roundId);
    const now = this.now();
    if (
      !round ||
      round.classroomSessionId !== participant.classroomSessionId ||
      round.classroomSessionId !== classroomSessionId.toLowerCase() ||
      now >= round.expiresAtMs ||
      !round.participantIds.includes(participant.participantId)
    ) {
      throw probeNotFound();
    }

    const ownedRules = await this.currentOwnedRules(
      round.policyLeaseId,
      round.classroomSessionId,
      round.domain,
    );
    if (!ownedRules) {
      throw new ConflictException({
        code: 'POLICY_CHANGED',
        message: 'The restrictions changed; this device check has ended',
      });
    }

    const probeId = randomUUID();
    const claimed = await this.store.claimChallenge(
      round.roundId,
      participant.participantId,
      probeId,
      this.settings.retentionMs,
    );
    if (!claimed) {
      throw new ConflictException({
        code: 'PROBE_ALREADY_ISSUED',
        message: 'This device already has a check for this round',
      });
    }

    const challenge: StoredProbeChallenge = {
      probeId,
      roundId: round.roundId,
      participantId: participant.participantId,
      classroomSessionId: round.classroomSessionId,
      policyLeaseId: round.policyLeaseId,
      domain: round.domain,
      hostname: probeHostname(round.domain),
      issuedAtMs: now,
      expiresAtMs: Math.min(now + this.settings.challengeMs, round.expiresAtMs),
    };
    await this.store.saveChallenge(challenge, this.settings.retentionMs);
    return {
      probeId,
      probeUrl: `https://${challenge.hostname}/`,
      expiresAt: new Date(challenge.expiresAtMs).toISOString(),
      timeoutMs: this.settings.clientTimeoutMs,
    };
  }

  async recordResult(
    participant: AuthenticatedParticipant,
    classroomSessionId: string,
    probeId: string,
    report: PolicyProbeResultRequest,
  ): Promise<PolicyProbeResultResponse> {
    const challenge = await this.store.getChallenge(probeId);
    if (
      !challenge ||
      challenge.participantId !== participant.participantId ||
      challenge.classroomSessionId !== participant.classroomSessionId ||
      challenge.classroomSessionId !== classroomSessionId.toLowerCase() ||
      this.now() >= challenge.expiresAtMs
    ) {
      throw probeNotFound();
    }
    const claimed = await this.store.claimReport(
      challenge.probeId,
      this.settings.retentionMs,
    );
    if (!claimed) {
      throw new ConflictException({
        code: 'PROBE_ALREADY_REPORTED',
        message: 'This device check was already reported',
      });
    }

    const ownedRules = await this.currentOwnedRules(
      challenge.policyLeaseId,
      challenge.classroomSessionId,
      challenge.domain,
    );
    const adguardObserved: AffectedClientAdGuardObservation = ownedRules
      ? await this.observe(challenge, ownedRules)
      : 'NOT_CHECKED';
    const result = classifyAffectedClient({
      leaseChanged: ownedRules === null,
      adguardObserved,
      clientReported: report.clientOutcome,
    });
    await this.store.saveResult(
      challenge.roundId,
      challenge.participantId,
      {
        result,
        adguardObserved,
        clientReported: report.clientOutcome,
        checkedAtMs: this.now(),
      },
      this.settings.retentionMs,
    );
    return { recorded: true };
  }

  private async authorizeTeacher(
    teacherUserId: string,
    classroomSessionId: string,
  ) {
    const classroom = await this.db.classroomSession.findUnique({
      where: { id: classroomSessionId },
      select: {
        id: true,
        teacherId: true,
        scopeId: true,
        classroomState: true,
      },
    });
    if (!classroom) {
      throw new NotFoundException({
        code: 'CLASSROOM_NOT_FOUND',
        message: 'Classroom session not found',
      });
    }
    if (classroom.teacherId !== teacherUserId) {
      throw new ForbiddenException({
        code: 'CLASSROOM_ACCESS_DENIED',
        message: 'Only the class teacher can check student devices',
      });
    }
    await this.leases.authorizeScopeRead(teacherUserId, classroom.scopeId);
    return classroom;
  }

  /** Takes the one-round lock, replacing a lock whose round has ended. */
  private async claimRoundLock(round: StoredProbeRound): Promise<void> {
    const { classroomSessionId, roundId } = round;
    const ttl = this.settings.roundMs;
    if (await this.store.claimActiveRound(classroomSessionId, roundId, ttl)) {
      return;
    }
    const activeId = await this.store.getActiveRoundId(classroomSessionId);
    const active = activeId ? await this.store.getRound(activeId) : null;
    if (activeId && (!active || this.now() >= active.expiresAtMs)) {
      await this.store.releaseActiveRound(classroomSessionId, activeId);
      if (await this.store.claimActiveRound(classroomSessionId, roundId, ttl)) {
        return;
      }
    }
    throw new ConflictException({
      code: 'PROBE_ROUND_ACTIVE',
      message: 'A device check is already running for this class',
    });
  }

  /**
   * The lease's applied block rules, or null when the lease is no longer the
   * classroom's verifiable lease or no longer applies the probed domain's rule.
   */
  private async currentOwnedRules(
    policyLeaseId: string,
    classroomSessionId: string,
    domain: string,
  ): Promise<Set<string> | null> {
    const lease = await this.db.policyLease.findFirst({
      where: {
        id: policyLeaseId,
        classroomSessionId,
        leaseState: { in: VERIFIABLE_LEASE_STATES },
      },
      select: { ownedChanges: true },
    });
    if (!lease) return null;
    const rules = new Set(appliedBlockRules(lease.ownedChanges));
    return rules.has(`||${domain}^`) ? rules : null;
  }

  /** Reads the minimized query log for the probe hostname only. */
  private async observe(
    challenge: StoredProbeChallenge,
    ownedBlockRules: ReadonlySet<string>,
  ): Promise<AffectedClientAdGuardObservation> {
    const { convergenceAttempts, retryDelayMs, skewMs } = this.settings;
    let observed: AffectedClientAdGuardObservation = 'NOT_OBSERVED';
    for (let attempt = 1; attempt <= convergenceAttempts; attempt++) {
      try {
        const page = await this.adguard.queryLog({
          search: challenge.hostname,
          limit: QUERY_LOG_LIMIT,
        });
        observed = evaluateClientProbeCorrelation(page.entries, {
          hostname: challenge.hostname,
          ownedBlockRules,
          windowStartMs: challenge.issuedAtMs - skewMs,
          windowEndMs: this.now() + skewMs,
        });
      } catch {
        return 'UNAVAILABLE';
      }
      if (observed !== 'NOT_OBSERVED') return observed;
      if (attempt < convergenceAttempts && retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
    return observed;
  }

  private async summarize(
    round: StoredProbeRound,
  ): Promise<PolicyProbeRoundResponse> {
    const ended = this.now() >= round.expiresAtMs;
    const devices: AffectedClientDeviceResult[] = [];
    for (const [index, participantId] of round.participantIds.entries()) {
      const stored = await this.store.getResult(round.roundId, participantId);
      devices.push(
        stored
          ? {
              device: index + 1,
              result: stored.result,
              adguardObserved: stored.adguardObserved,
              clientReported: stored.clientReported,
              checkedAt: new Date(stored.checkedAtMs).toISOString(),
            }
          : {
              device: index + 1,
              result: ended ? 'INCONCLUSIVE' : 'PENDING',
              adguardObserved: 'NOT_CHECKED',
              clientReported: 'NO_REPORT',
              checkedAt: null,
            },
      );
    }
    const counts = Object.fromEntries(
      RESULTS.map((result) => [result, 0]),
    ) as AffectedClientResultCounts;
    for (const device of devices) counts[device.result] += 1;
    return {
      roundId: round.roundId,
      classroomSessionId: round.classroomSessionId,
      policyLeaseId: round.policyLeaseId,
      probedDomain: round.domain,
      status: counts.PENDING > 0 ? 'RUNNING' : 'COMPLETE',
      startedAt: new Date(round.startedAtMs).toISOString(),
      expiresAt: new Date(round.expiresAtMs).toISOString(),
      selectedDevices: round.participantIds.length,
      devices,
      counts,
      source: 'AFFECTED_CLIENT',
    };
  }
}
