import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type {
  AffectedClientAdGuardObservation,
  AffectedClientProbeOutcome,
  AffectedClientResult,
} from '@classroomcast/shared';
import { RedisService } from '../../common/database/redis.service';

/** A probe round: which lease and domain, and which devices were asked. */
export interface StoredProbeRound {
  roundId: string;
  classroomSessionId: string;
  scopeId: string;
  policyLeaseId: string;
  domain: string;
  startedAtMs: number;
  expiresAtMs: number;
  /** Selected participants; index + 1 is the device number. */
  participantIds: string[];
}

/** A single-use challenge bound to one participant, lease and domain. */
export interface StoredProbeChallenge {
  probeId: string;
  roundId: string;
  participantId: string;
  classroomSessionId: string;
  policyLeaseId: string;
  domain: string;
  hostname: string;
  issuedAtMs: number;
  expiresAtMs: number;
}

/** Classified evidence for one device. No raw log data or client address. */
export interface StoredDeviceResult {
  result: AffectedClientResult;
  adguardObserved: AffectedClientAdGuardObservation;
  clientReported: AffectedClientProbeOutcome;
  checkedAtMs: number;
}

const PREFIX = 'classroomcast:policy-probe';
const id = (value: string) => value.toLowerCase();

/**
 * Temporary affected-client probe evidence in Redis (T16.82 Phase 2). Every
 * key expires; nothing here is written to PostgreSQL. Redis failures surface
 * as `503 PROBE_UNAVAILABLE`.
 */
@Injectable()
export class AffectedClientProbeStore {
  constructor(private readonly redis: RedisService) {}

  /** Takes the classroom's one-round-at-a-time lock. */
  claimActiveRound(classroomId: string, roundId: string, ttlMs: number) {
    return this.run(() =>
      this.redis.setJsonIfAbsent(this.activeKey(classroomId), roundId, ttlMs),
    );
  }

  getActiveRoundId(classroomId: string) {
    return this.run(() =>
      this.redis.getJson<string>(this.activeKey(classroomId)),
    );
  }

  /** Releases the lock only if it still names `roundId`. */
  releaseActiveRound(classroomId: string, roundId: string) {
    return this.run(() =>
      this.redis.deleteJsonIfEquals(this.activeKey(classroomId), roundId),
    );
  }

  async saveRound(round: StoredProbeRound, ttlMs: number): Promise<void> {
    await this.run(async () => {
      await this.redis.setJson(this.roundKey(round.roundId), round, ttlMs);
      await this.redis.setJson(
        this.latestKey(round.classroomSessionId),
        round.roundId,
        ttlMs,
      );
    });
  }

  getRound(roundId: string) {
    return this.run(() =>
      this.redis.getJson<StoredProbeRound>(this.roundKey(roundId)),
    );
  }

  getLatestRoundId(classroomId: string) {
    return this.run(() =>
      this.redis.getJson<string>(this.latestKey(classroomId)),
    );
  }

  /** One challenge per participant per round; true when this call won. */
  claimChallenge(
    roundId: string,
    participantId: string,
    probeId: string,
    ttlMs: number,
  ) {
    return this.run(() =>
      this.redis.setJsonIfAbsent(
        `${PREFIX}:claim:${id(roundId)}:${id(participantId)}`,
        probeId,
        ttlMs,
      ),
    );
  }

  saveChallenge(challenge: StoredProbeChallenge, ttlMs: number) {
    return this.run(() =>
      this.redis.setJson(
        `${PREFIX}:probe:${id(challenge.probeId)}`,
        challenge,
        ttlMs,
      ),
    );
  }

  getChallenge(probeId: string) {
    return this.run(() =>
      this.redis.getJson<StoredProbeChallenge>(
        `${PREFIX}:probe:${id(probeId)}`,
      ),
    );
  }

  /** One report per challenge; true when this call won. */
  claimReport(probeId: string, ttlMs: number) {
    return this.run(() =>
      this.redis.setJsonIfAbsent(
        `${PREFIX}:reported:${id(probeId)}`,
        true,
        ttlMs,
      ),
    );
  }

  saveResult(
    roundId: string,
    participantId: string,
    result: StoredDeviceResult,
    ttlMs: number,
  ) {
    return this.run(() =>
      this.redis.setJson(this.resultKey(roundId, participantId), result, ttlMs),
    );
  }

  getResult(roundId: string, participantId: string) {
    return this.run(() =>
      this.redis.getJson<StoredDeviceResult>(
        this.resultKey(roundId, participantId),
      ),
    );
  }

  private activeKey(classroomId: string) {
    return `${PREFIX}:active:${id(classroomId)}`;
  }

  private latestKey(classroomId: string) {
    return `${PREFIX}:latest:${id(classroomId)}`;
  }

  private roundKey(roundId: string) {
    return `${PREFIX}:round:${id(roundId)}`;
  }

  private resultKey(roundId: string, participantId: string) {
    return `${PREFIX}:result:${id(roundId)}:${id(participantId)}`;
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw new ServiceUnavailableException({
        code: 'PROBE_UNAVAILABLE',
        message: 'Device checks are unavailable right now',
      });
    }
  }
}
