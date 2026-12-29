import {
  AdGuardApiError,
  AdGuardUnavailableError,
  QUERY_LOG_MAX_LIMIT,
  type AdGuardClient,
  type AdGuardQueryLogPage,
  type AdGuardQueryLogRequest,
  type AdGuardRewritePayload,
} from '../../src/adapters/adguard/adguard.client';
import {
  rewriteMatchesDomain,
  type DnsQueryResponse,
  type DnsResolverExecutor,
} from '../../src/adapters/adguard/dns-verification.service';

export type FakeBlockingMode =
  'default' | 'null_ip' | 'custom_ip' | 'nxdomain' | 'refused';

/** Raw-ish query-log record kept by the fake; the client view is minimized. */
export interface FakeQueryLogRecord {
  time: string;
  client: string;
  questionName: string;
  questionType: string;
  reason: string;
  status: string;
  ruleTexts: string[];
  /** Subset of `ruleTexts` attributed to custom user rules (filter_list_id 0). */
  customRuleTexts: string[];
}

/** Client address the fake records for probes issued by the API host. */
export const FAKE_API_HOST_CLIENT = '192.0.2.10';

/** Client address the fake records for simulated student devices. */
export const FAKE_DEVICE_CLIENT = '192.0.2.50';

/**
 * Faithful in-memory AdGuard Home v1.0.2 simulator supporting failure injection
 * (transient/persistent write failure, protection toggle, external IT rules,
 * allow-overrides-block DNS semantics) for PostgreSQL E2E verification.
 */
export class FakeAdGuardServer {
  version = 'v1.0.2';
  protectionEnabled = true;
  filteringEnabled = true;
  userRules: string[] = ['@@||school.local^', '||preexisting-malware.test^'];
  blockedServices: { ids: string[]; schedule: Record<string, unknown> } = {
    ids: ['tiktok'],
    schedule: { time_zone: 'Asia/Phnom_Penh' },
  };
  failNextSetRulesCount = 0;
  unreachable = false;
  setRulesCalls = 0;
  /** Runs once, just before the next rule write lands. */
  beforeNextSetRules: (() => Promise<void>) | null = null;
  /** Runs once, just after the next rule write lands. */
  afterNextSetRules: (() => Promise<void>) | null = null;
  /** Runs once, after the next rule read is captured but before it returns. */
  duringNextRulesRead: (() => Promise<void>) | null = null;
  updateServicesCalls = 0;
  /**
   * When set, the next rule write is accepted but the caller times out at
   * once; AdGuard applies the captured list only when this promise resolves,
   * modelling a request processed after the client stopped waiting.
   */
  deferNextSetRules: Promise<void> | null = null;
  /** Settles once a deferred rule write has been applied. */
  deferredRulesApplied: Promise<void> | null = null;
  /** Runs once, just before the next blocked-service write lands. */
  beforeNextServicesUpdate: (() => Promise<void>) | null = null;
  /** Runs once, just after the next blocked-service write lands. */
  afterNextServicesUpdate: (() => Promise<void>) | null = null;
  /** T16.82: blocking configuration returned by `getDnsInfo`. */
  /** A string outside {@link FakeBlockingMode} simulates an unknown mode. */
  blockingMode: string = 'default' satisfies FakeBlockingMode;
  blockingIpv4 = '';
  blockingIpv6 = '';
  rewrites: AdGuardRewritePayload[] = [];
  /** Rules served by a subscribed filter list rather than custom user rules. */
  filterListRules: string[] = [];
  /** When false, DNS answers are not written to the query log. */
  queryLogEnabled = true;
  queryLogRecords: FakeQueryLogRecord[] = [];
  /** When set, the matching read fails with this HTTP status (e.g. 401). */
  dnsInfoFailureStatus: number | null = null;
  rewritesFailureStatus: number | null = null;
  queryLogFailureStatus: number | null = null;
  queryLogCalls: AdGuardQueryLogRequest[] = [];

  reset(): void {
    this.version = 'v1.0.2';
    this.protectionEnabled = true;
    this.filteringEnabled = true;
    this.userRules = ['@@||school.local^', '||preexisting-malware.test^'];
    this.blockedServices = {
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    };
    this.failNextSetRulesCount = 0;
    this.unreachable = false;
    this.setRulesCalls = 0;
    this.beforeNextSetRules = null;
    this.afterNextSetRules = null;
    this.duringNextRulesRead = null;
    this.updateServicesCalls = 0;
    this.deferNextSetRules = null;
    this.deferredRulesApplied = null;
    this.beforeNextServicesUpdate = null;
    this.afterNextServicesUpdate = null;
    this.blockingMode = 'default';
    this.blockingIpv4 = '';
    this.blockingIpv6 = '';
    this.rewrites = [];
    this.filterListRules = [];
    this.queryLogEnabled = true;
    this.queryLogRecords = [];
    this.dnsInfoFailureStatus = null;
    this.rewritesFailureStatus = null;
    this.queryLogFailureStatus = null;
    this.queryLogCalls = [];
  }

  private failRead(status: number | null, endpoint: string): void {
    if (this.unreachable) {
      throw new AdGuardUnavailableError('AdGuard unreachable');
    }
    if (status !== null) {
      throw new AdGuardApiError(
        `AdGuard Home rejected GET ${endpoint} (HTTP ${status})`,
        status,
        endpoint,
      );
    }
  }

  /**
   * Simulates a student device that resolves `hostname` through AdGuard, as a
   * browser does: one log entry per record type. Rules match the name and its
   * parent domains (`||domain^`), allow rules beat block rules, and custom user
   * rules are distinguished from filter-list rules (T16.82 Phase 2).
   */
  simulateDeviceQuery(
    hostname: string,
    questionTypes: readonly string[] = ['A', 'AAAA', 'HTTPS'],
  ): void {
    if (!this.queryLogEnabled) return;
    const labels = hostname.toLowerCase().split('.');
    const domains = labels.map((_, index) => labels.slice(index).join('.'));
    const userAllow = domains
      .map((domain) => `@@||${domain}^`)
      .find((rule) => this.userRules.includes(rule));
    const userBlock = domains
      .map((domain) => `||${domain}^`)
      .find((rule) => this.userRules.includes(rule));
    const listBlock = domains
      .map((domain) => `||${domain}^`)
      .find((rule) => this.filterListRules.includes(rule));
    const filtering = this.protectionEnabled && this.filteringEnabled;
    let reason = 'NotFilteredNotFound';
    let ruleTexts: string[] = [];
    let customRuleTexts: string[] = [];
    if (filtering && userAllow) {
      reason = 'NotFilteredWhiteList';
      ruleTexts = [userAllow];
      customRuleTexts = [userAllow];
    } else if (filtering && userBlock) {
      reason = 'FilteredBlackList';
      ruleTexts = [userBlock];
      customRuleTexts = [userBlock];
    } else if (filtering && listBlock) {
      reason = 'FilteredBlackList';
      ruleTexts = [listBlock];
    }
    for (const questionType of questionTypes) {
      this.queryLogRecords.push({
        time: new Date().toISOString(),
        client: FAKE_DEVICE_CLIENT,
        questionName: hostname.toLowerCase(),
        questionType,
        reason,
        status: 'NOERROR',
        ruleTexts: [...ruleTexts],
        customRuleTexts: [...customRuleTexts],
      });
    }
  }

  /** Minimized view, mirroring `AdGuardClient.queryLog`. */
  private readQueryLog(request: AdGuardQueryLogRequest): AdGuardQueryLogPage {
    this.queryLogCalls.push({ ...request });
    this.failRead(this.queryLogFailureStatus, '/control/querylog');
    const limit = Math.min(
      QUERY_LOG_MAX_LIMIT,
      Math.max(1, request.limit ?? 20),
    );
    const search = request.search?.toLowerCase();
    const records = [...this.queryLogRecords]
      .reverse()
      .filter(
        (record) =>
          (!search ||
            record.questionName.includes(search) ||
            record.client.includes(search)) &&
          (request.responseStatus !== 'blocked' ||
            record.reason.startsWith('Filtered')),
      )
      .slice(0, limit);
    return {
      entries: records.map((record) => ({
        time: record.time,
        questionName: record.questionName,
        questionType: record.questionType,
        reason: record.reason,
        status: record.status,
        ruleTexts: [...record.ruleTexts],
        customRuleTexts: [...record.customRuleTexts],
        clientMatched:
          request.client === undefined
            ? null
            : record.client === request.client,
      })),
      oldest: records.length ? records[records.length - 1].time : null,
    };
  }

  private recordQuery(
    domain: string,
    reason: string,
    ruleTexts: string[],
    customRuleTexts: string[] = ruleTexts,
  ): void {
    if (!this.queryLogEnabled) return;
    this.queryLogRecords.push({
      time: new Date().toISOString(),
      client: FAKE_API_HOST_CLIENT,
      questionName: domain,
      questionType: 'A',
      reason,
      status: 'NOERROR',
      ruleTexts,
      customRuleTexts,
    });
  }

  /**
   * Answer AdGuard gives a query blocked by `rule` in the current mode.
   * `custom` is false for a rule served by a subscribed filter list.
   */
  private blockedResponse(
    domain: string,
    rule: string,
    custom = true,
  ): DnsQueryResponse {
    this.recordQuery(domain, 'FilteredBlackList', [rule], custom ? [rule] : []);
    switch (this.blockingMode) {
      case 'custom_ip':
        return { answers: [this.blockingIpv4] };
      case 'nxdomain':
        return {
          answers: [],
          errorCode: 'ENOTFOUND',
          errorMessage: `queryA ENOTFOUND ${domain}`,
        };
      case 'refused':
        return {
          answers: [],
          errorCode: 'EREFUSED',
          errorMessage: `queryA EREFUSED ${domain}`,
        };
      default:
        return { answers: ['0.0.0.0'] };
    }
  }

  asClient(): AdGuardClient {
    return {
      getStatus: () => {
        if (this.unreachable) {
          return Promise.reject(
            new AdGuardUnavailableError('AdGuard unreachable'),
          );
        }
        return Promise.resolve({
          version: this.version,
          protectionEnabled: this.protectionEnabled,
          running: true,
        });
      },
      getFilteringStatus: async () => {
        if (this.unreachable) {
          throw new AdGuardUnavailableError('AdGuard unreachable');
        }
        const captured = {
          enabled: this.filteringEnabled,
          userRules: [...this.userRules],
        };
        const hook = this.duringNextRulesRead;
        this.duringNextRulesRead = null;
        await hook?.();
        return captured;
      },
      setFilteringRules: async (rules: string[]) => {
        this.setRulesCalls += 1;
        const deferred = this.deferNextSetRules;
        if (deferred) {
          this.deferNextSetRules = null;
          const captured = [...rules];
          this.deferredRulesApplied = deferred.then(() => {
            this.userRules = captured;
          });
          throw new AdGuardUnavailableError('Request timed out');
        }
        const before = this.beforeNextSetRules;
        this.beforeNextSetRules = null;
        await before?.();
        if (this.unreachable) {
          throw new AdGuardUnavailableError('AdGuard unreachable');
        }
        if (this.failNextSetRulesCount > 0) {
          this.failNextSetRulesCount -= 1;
          throw new AdGuardUnavailableError('Simulated mid-operation failure');
        }
        this.userRules = [...rules];
        const after = this.afterNextSetRules;
        this.afterNextSetRules = null;
        await after?.();
      },
      getBlockedServices: () => {
        if (this.unreachable) {
          return Promise.reject(
            new AdGuardUnavailableError('AdGuard unreachable'),
          );
        }
        return Promise.resolve({
          ids: [...this.blockedServices.ids],
          schedule: { ...this.blockedServices.schedule },
        });
      },
      updateBlockedServices: async (
        ids: string[],
        schedule: Record<string, unknown>,
      ) => {
        this.updateServicesCalls += 1;
        const before = this.beforeNextServicesUpdate;
        this.beforeNextServicesUpdate = null;
        await before?.();
        if (this.unreachable) {
          throw new AdGuardUnavailableError('AdGuard unreachable');
        }
        this.blockedServices = {
          ids: [...ids],
          schedule: { ...schedule },
        };
        const after = this.afterNextServicesUpdate;
        this.afterNextServicesUpdate = null;
        await after?.();
      },
      // Failures surface as rejections, like the real client.
      getDnsInfo: () =>
        Promise.resolve().then(() => {
          this.failRead(this.dnsInfoFailureStatus, '/control/dns_info');
          return {
            blockingMode: this.blockingMode,
            blockingIpv4: this.blockingIpv4,
            blockingIpv6: this.blockingIpv6,
            protectionEnabled: this.protectionEnabled,
          };
        }),
      getRewrites: () =>
        Promise.resolve().then(() => {
          this.failRead(this.rewritesFailureStatus, '/control/rewrite/list');
          return this.rewrites.map((rewrite) => ({ ...rewrite }));
        }),
      queryLog: (request: AdGuardQueryLogRequest = {}) =>
        Promise.resolve().then(() => this.readQueryLog(request)),
    } as unknown as AdGuardClient;
  }

  asDnsExecutor(): DnsResolverExecutor {
    return {
      resolveA: (domain: string) => {
        if (this.unreachable) {
          return Promise.resolve({
            answers: [],
            errorCode: 'ETIMEOUT',
            errorMessage: 'DNS server unreachable',
          });
        }
        // Enabled IP rewrites answer first, as AdGuard does for local names.
        const rewrite = this.rewrites.find(
          (entry) =>
            entry.enabled &&
            !['A', 'AAAA'].includes(entry.answer.toUpperCase()) &&
            rewriteMatchesDomain(entry.domain, domain),
        );
        if (rewrite) {
          this.recordQuery(domain, 'Rewrite', []);
          return Promise.resolve({ answers: [rewrite.answer] });
        }
        if (!this.protectionEnabled || !this.filteringEnabled) {
          return Promise.resolve({ answers: ['93.184.216.34'] });
        }
        const allowRule = `@@||${domain}^`;
        const blockRule = `||${domain}^`;
        // AdGuard v1.0.2: allow rule beats block rule.
        if (this.userRules.includes(allowRule)) {
          this.recordQuery(domain, 'NotFilteredWhiteList', [allowRule]);
          return Promise.resolve({ answers: ['192.168.50.25'] });
        }
        if (this.userRules.includes(blockRule)) {
          return Promise.resolve(this.blockedResponse(domain, blockRule));
        }
        if (this.filterListRules.includes(blockRule)) {
          return Promise.resolve(
            this.blockedResponse(domain, blockRule, false),
          );
        }
        this.recordQuery(domain, 'NotFilteredNotFound', []);
        return Promise.resolve({ answers: ['93.184.216.34'] });
      },
    };
  }
}
