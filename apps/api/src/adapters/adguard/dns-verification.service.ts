import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isIP } from 'node:net';
import { Resolver } from 'node:dns/promises';
import type {
  DomainProbeOutcome,
  DomainProbeResult,
  DomainProbeRuleCorrelation,
  OwnedChanges,
} from '@classroomcast/shared';
import {
  AdGuardApiError,
  AdGuardClient,
  AdGuardUnavailableError,
  type AdGuardQueryLogEntrySummary,
  type AdGuardRewritePayload,
} from './adguard.client';

export interface DnsQueryResponse {
  answers: string[];
  errorCode?: string;
  errorMessage?: string;
}

export interface DnsResolverExecutor {
  resolveA(
    domain: string,
    serverHost: string,
    serverPort: number,
    timeoutMs: number,
  ): Promise<DnsQueryResponse>;
}

export const DNS_RESOLVER_EXECUTOR = Symbol('DNS_RESOLVER_EXECUTOR');

/** AdGuard configuration read once per verification check (T16.82). */
export interface DnsClassificationContext {
  /** AdGuard `blocking_mode`: default, refused, nxdomain, null_ip, custom_ip. */
  blockingMode: string;
  blockingIpv4: string;
  rewrites: AdGuardRewritePayload[];
}

export interface DnsClassification {
  observed: DomainProbeOutcome;
  /** Why the response was classified this way; never contains raw AdGuard data. */
  detail?: string;
}

/**
 * The active lease's owned changes. Only USER_RULE entries confirmed applied
 * (`applied === true`) can attribute a block to the policy.
 */
export interface LeaseRuleOwnership {
  ownedChanges: OwnedChanges;
}

/** Query-log reason AdGuard reports for a query blocked by a filtering rule. */
const FILTERED_BY_RULE_REASON = 'FilteredBlackList';

/** Rewrite answers that mean "keep the upstream answer", not an address. */
const UPSTREAM_PASSTHROUGH_ANSWERS = new Set(['A', 'AAAA']);
/** Allowed clock skew between this host and AdGuard for query-log matching. */
const QUERY_LOG_SKEW_MS = 5000;
const QUERY_LOG_CORRELATION_LIMIT = 20;

function normalizeDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.+$/, '');
}

/** Exact match, or `*.parent` matching a subdomain of `parent` but not `parent`. */
export function rewriteMatchesDomain(
  rewriteDomain: string,
  domain: string,
): boolean {
  const pattern = normalizeDomain(rewriteDomain);
  if (pattern.startsWith('*.')) {
    const parent = pattern.slice(2);
    return parent.length > 0 && domain.endsWith(`.${parent}`);
  }
  return pattern === domain;
}

function blockingAnswerFor(
  context: DnsClassificationContext,
): { ok: true; answer: string | null } | { ok: false; detail: string } {
  switch (context.blockingMode) {
    case 'default':
    case 'null_ip':
      return { ok: true, answer: '0.0.0.0' };
    case 'custom_ip':
      return context.blockingIpv4
        ? { ok: true, answer: context.blockingIpv4 }
        : {
            ok: false,
            detail: 'AdGuard custom_ip blocking mode has no blocking_ipv4',
          };
    case 'nxdomain':
    case 'refused':
      // These modes never answer a blocked query with an address.
      return { ok: true, answer: null };
    default:
      return {
        ok: false,
        detail: `Unsupported AdGuard blocking mode "${context.blockingMode || 'unknown'}"`,
      };
  }
}

/**
 * Classifies one A-record response against the configured AdGuard blocking
 * mode and enabled rewrites. Rules, in order:
 * 1. Transport failures and unclassifiable errors are `ERROR`.
 * 2. An enabled rewrite whose IP answer is in the response is `REWRITTEN`,
 *    even when that IP is 0.0.0.0 or 127.0.0.1. A matching hostname (CNAME)
 *    rewrite cannot be compared by IP and yields `ERROR`.
 * 3. A response equal to the configured blocking answer is `BLOCKED`
 *    (default/null_ip: 0.0.0.0, custom_ip: blocking_ipv4, nxdomain: NXDOMAIN).
 *    `refused` mode is never `BLOCKED`: REFUSED is indistinguishable from a
 *    resolver refusing service.
 * 4. Any other answer with A records is `ALLOWED`.
 */
export function classifyDnsResponse(
  rawDomain: string,
  response: DnsQueryResponse,
  context: DnsClassificationContext,
): DnsClassification {
  const domain = normalizeDomain(rawDomain);
  const answers = response.answers.map((answer) => answer.trim());

  if (answers.length === 0) {
    switch (response.errorCode) {
      case 'ENOTFOUND':
        return context.blockingMode === 'nxdomain'
          ? {
              observed: 'BLOCKED',
              detail:
                'NXDOMAIN matches the configured nxdomain blocking mode; it does not by itself prove a ClassroomCast rule caused it',
            }
          : {
              observed: 'ERROR',
              detail:
                'NXDOMAIN: the domain has no record. This is not the configured blocking response',
            };
      case 'EREFUSED':
        return {
          observed: 'ERROR',
          detail:
            context.blockingMode === 'refused'
              ? 'REFUSED matches the refused blocking mode but cannot be told apart from a resolver refusing service'
              : 'DNS server refused the query',
        };
      case 'ENODATA':
        return {
          observed: 'ERROR',
          detail:
            'DNS response had no A records; missing records are not treated as blocking',
        };
      default:
        return {
          observed: 'ERROR',
          detail:
            response.errorMessage ??
            `DNS query error (${response.errorCode ?? 'UNKNOWN'})`,
        };
    }
  }

  const matchingRewrites = context.rewrites.filter(
    (rewrite) =>
      rewrite.enabled &&
      !UPSTREAM_PASSTHROUGH_ANSWERS.has(rewrite.answer.trim().toUpperCase()) &&
      rewriteMatchesDomain(rewrite.domain, domain),
  );
  if (
    matchingRewrites.some(
      (rewrite) =>
        isIP(rewrite.answer.trim()) !== 0 &&
        answers.includes(rewrite.answer.trim()),
    )
  ) {
    return {
      observed: 'REWRITTEN',
      detail: 'An enabled AdGuard DNS rewrite answered the query',
    };
  }
  if (matchingRewrites.some((rewrite) => isIP(rewrite.answer.trim()) === 0)) {
    return {
      observed: 'ERROR',
      detail:
        'A hostname (CNAME) rewrite matches this domain; it cannot be verified by comparing addresses',
    };
  }

  const blocking = blockingAnswerFor(context);
  if (!blocking.ok) {
    return { observed: 'ERROR', detail: blocking.detail };
  }
  if (blocking.answer !== null) {
    const blockedCount = answers.filter(
      (answer) => answer === blocking.answer,
    ).length;
    if (blockedCount === answers.length) {
      return { observed: 'BLOCKED' };
    }
    if (blockedCount > 0) {
      return {
        observed: 'ERROR',
        detail: 'DNS response mixes the blocking address with other addresses',
      };
    }
  }
  return { observed: 'ALLOWED' };
}

export interface RuleCorrelationCriteria {
  domain: string;
  /** Applied USER_RULE values owned by the active lease. */
  ownedRules: ReadonlySet<string>;
  /** Accepted observation window, in epoch milliseconds. */
  windowStartMs: number;
  windowEndMs: number;
}

type EntryAttribution = 'OWNED' | 'NOT_OWNED' | 'AMBIGUOUS';

function attributeEntry(
  entry: AdGuardQueryLogEntrySummary,
  ownedRules: ReadonlySet<string>,
): EntryAttribution {
  if (entry.ruleTexts.length !== 1) {
    // Several matched rules cannot be attributed to one owner.
    return entry.ruleTexts.length > 1 ? 'AMBIGUOUS' : 'NOT_OWNED';
  }
  const [rule] = entry.ruleTexts;
  const owned =
    entry.reason === FILTERED_BY_RULE_REASON &&
    entry.customRuleTexts.length === 1 &&
    entry.customRuleTexts[0] === rule &&
    ownedRules.has(rule);
  return owned ? 'OWNED' : 'NOT_OWNED';
}

/**
 * Decides whether recent query-log entries attribute a block of `domain` to a
 * rule owned by the active lease. Only A-record entries for the exact domain
 * inside the observation window count. Every such entry must report filtering
 * by exactly one custom rule that the lease owns; anything else is not proof.
 */
export function evaluateRuleCorrelation(
  entries: readonly AdGuardQueryLogEntrySummary[],
  criteria: RuleCorrelationCriteria,
): Exclude<DomainProbeRuleCorrelation, 'UNAVAILABLE' | 'NOT_CHECKED'> {
  const candidates = entries.filter((entry) => {
    const time = entry.time ? Date.parse(entry.time) : NaN;
    return (
      entry.questionName === criteria.domain &&
      entry.questionType === 'A' &&
      Number.isFinite(time) &&
      time >= criteria.windowStartMs &&
      time <= criteria.windowEndMs
    );
  });
  if (candidates.length === 0) {
    return 'NOT_FOUND';
  }
  const attributions = new Set(
    candidates.map((entry) => attributeEntry(entry, criteria.ownedRules)),
  );
  if (attributions.has('AMBIGUOUS') || attributions.size > 1) {
    return 'AMBIGUOUS';
  }
  return attributions.has('OWNED') ? 'RULE_MATCHED' : 'NOT_OWNED';
}

const CORRELATION_FAILURE_REASONS: Record<
  Exclude<DomainProbeRuleCorrelation, 'RULE_MATCHED'>,
  string
> = {
  NOT_CHECKED:
    'no lease ownership was supplied, and a DNS answer alone does not verify ClassroomCast enforcement',
  NOT_FOUND:
    'the AdGuard query log has no recent filtered entry for this domain',
  NOT_OWNED: 'the domain was filtered by a rule the active lease does not own',
  AMBIGUOUS:
    'query-log evidence is ambiguous (several matched rules or conflicting entries)',
  UNAVAILABLE: 'the AdGuard query log could not be read',
};

export class NodeDnsResolverExecutor implements DnsResolverExecutor {
  async resolveA(
    domain: string,
    serverHost: string,
    serverPort: number,
    timeoutMs: number,
  ): Promise<DnsQueryResponse> {
    const resolver = new Resolver({ timeout: timeoutMs, tries: 1 });
    const target =
      serverPort === 53
        ? serverHost
        : serverHost.includes(':')
          ? `[${serverHost}]:${serverPort}`
          : `${serverHost}:${serverPort}`;
    resolver.setServers([target]);

    try {
      const addresses = await resolver.resolve4(domain);
      return { answers: addresses };
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : undefined;
      const message = error instanceof Error ? error.message : String(error);
      return { answers: [], errorCode: code, errorMessage: message };
    }
  }
}

function describeConfigurationError(error: unknown): string {
  if (error instanceof AdGuardApiError) {
    return `AdGuard DNS configuration could not be read (HTTP ${error.statusCode})`;
  }
  if (error instanceof AdGuardUnavailableError) {
    return error.code === 'ADGUARD_NOT_CONFIGURED'
      ? 'AdGuard DNS configuration could not be read (management URL not configured)'
      : 'AdGuard DNS configuration could not be read (AdGuard unreachable)';
  }
  return 'AdGuard DNS configuration could not be read';
}

/**
 * T16.83, T16.84 and T16.82 Phase 1: real DNS resolution probe against the
 * scoped AdGuard Home resolver, classified with AdGuard's configured blocking
 * mode and enabled rewrites. DNS transport failures are never proof of
 * selective blocking (BR14, F11), and a blocking-shaped answer counts as
 * verified enforcement only when the query log ties it to a rule the active
 * lease owns.
 */
@Injectable()
export class DnsVerificationService {
  private readonly executor: DnsResolverExecutor;
  private readonly maxConvergenceAttempts: number;
  private readonly retryDelayMs: number;

  constructor(
    private readonly config: ConfigService,
    private readonly adguard: AdGuardClient,
    @Optional()
    @Inject(DNS_RESOLVER_EXECUTOR)
    executor?: DnsResolverExecutor,
  ) {
    this.executor = executor ?? new NodeDnsResolverExecutor();
    // Live AdGuard Home v1.0.2 reloads custom filtering rules asynchronously
    // (~50-200ms after POST /control/filtering/set_rules). Retry briefly for
    // live NodeDnsResolverExecutor probes; keep test doubles single-shot.
    const isLiveResolver = this.executor instanceof NodeDnsResolverExecutor;
    this.maxConvergenceAttempts = isLiveResolver ? 4 : 1;
    this.retryDelayMs = isLiveResolver ? 200 : 0;
  }

  /**
   * A blocked check passes only when the query log attributes the block to an
   * applied USER_RULE owned by `ownership`'s lease (T16.82).
   */
  async verifyBlockedDomain(
    domain: string,
    ownership: LeaseRuleOwnership | null,
  ): Promise<DomainProbeResult> {
    return this.probe(domain, 'BLOCKED', ownership);
  }

  async verifyAllowedException(domain: string): Promise<DomainProbeResult> {
    return this.probe(domain, 'ALLOWED');
  }

  private async probe(
    rawDomain: string,
    expected: 'BLOCKED' | 'ALLOWED',
    ownership: LeaseRuleOwnership | null = null,
  ): Promise<DomainProbeResult> {
    const domain = normalizeDomain(rawDomain);
    const startedMs = Date.now();
    const checkedAt = new Date(startedMs).toISOString();
    const serverHost = this.resolveDnsHost();
    const serverPort = this.config.get<number>('ADGUARD_DNS_PORT') ?? 53;
    const timeoutMs = this.config.get<number>('ADGUARD_TIMEOUT_MS') ?? 5000;
    const failure = (reason: string, blockingMode?: string) => ({
      domain,
      expected,
      observed: 'ERROR' as const,
      passed: false,
      answers: [],
      reason,
      checkedAt,
      ...(blockingMode !== undefined ? { blockingMode } : {}),
    });

    if (!serverHost) {
      return failure(
        'Scoped DNS verification host (ADGUARD_DNS_HOST) is not configured',
      );
    }

    // Read once per check, not once per retry. No fallback classification.
    let context: DnsClassificationContext;
    try {
      const [dnsInfo, rewrites] = await Promise.all([
        this.adguard.getDnsInfo(),
        this.adguard.getRewrites(),
      ]);
      context = {
        blockingMode: dnsInfo.blockingMode,
        blockingIpv4: dnsInfo.blockingIpv4,
        rewrites,
      };
    } catch (error) {
      return failure(describeConfigurationError(error));
    }

    let response: DnsQueryResponse = { answers: [] };
    let classification: DnsClassification = { observed: 'ERROR' };
    const opposite = expected === 'BLOCKED' ? 'ALLOWED' : 'BLOCKED';
    for (let attempt = 1; attempt <= this.maxConvergenceAttempts; attempt++) {
      response = await this.executor.resolveA(
        domain,
        serverHost,
        serverPort,
        timeoutMs,
      );
      classification = classifyDnsResponse(domain, response, context);
      // Retry only while AdGuard may still be converging toward `expected`;
      // REWRITTEN and ERROR are final.
      if (classification.observed !== opposite) {
        break;
      }
      if (attempt < this.maxConvergenceAttempts && this.retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }
    }

    const observed = classification.observed;
    let ruleCorrelation: DomainProbeRuleCorrelation | undefined;
    if (observed === 'BLOCKED') {
      ruleCorrelation =
        expected === 'BLOCKED' && ownership
          ? await this.correlateOwnedRule(domain, startedMs, ownership)
          : 'NOT_CHECKED';
    }

    // A blocking-shaped answer never verifies enforcement on its own.
    const passed =
      observed === expected &&
      (observed !== 'BLOCKED' || ruleCorrelation === 'RULE_MATCHED');

    let reason: string | undefined;
    if (!passed) {
      if (observed === 'ERROR' || observed === 'REWRITTEN') {
        reason = classification.detail;
      } else if (observed === expected) {
        const why =
          CORRELATION_FAILURE_REASONS[
            ruleCorrelation === undefined || ruleCorrelation === 'RULE_MATCHED'
              ? 'NOT_CHECKED'
              : ruleCorrelation
          ];
        reason = `${domain} returned a blocking response, but ClassroomCast enforcement is unverified: ${why}`;
      } else if (expected === 'BLOCKED') {
        reason = `Expected ${domain} to be blocked, but DNS resolved to ${response.answers.join(', ')}`;
      } else {
        reason = `Expected allowed exception ${domain} to resolve, but DNS returned blocked response (${response.errorCode ?? response.answers.join(', ')})`;
      }
    }

    return {
      domain,
      expected,
      observed,
      passed,
      answers: response.answers,
      reason,
      checkedAt,
      blockingMode: context.blockingMode,
      ...(ruleCorrelation ? { ruleCorrelation } : {}),
    };
  }

  /**
   * Reads recent blocked query-log entries for `domain` and attributes them
   * with {@link evaluateRuleCorrelation}. AdGuard may append the entry just
   * after answering, so a missing entry is re-read briefly for live probes.
   * Only the minimized query-log view is used and nothing from it is returned.
   */
  private async correlateOwnedRule(
    domain: string,
    startedMs: number,
    ownership: LeaseRuleOwnership,
  ): Promise<DomainProbeRuleCorrelation> {
    const ownedRules = new Set(
      ownership.ownedChanges.changes
        .filter((change) => change.kind === 'USER_RULE' && change.applied)
        .map((change) => change.value),
    );
    let result: DomainProbeRuleCorrelation = 'NOT_FOUND';
    for (let attempt = 1; attempt <= this.maxConvergenceAttempts; attempt++) {
      try {
        const page = await this.adguard.queryLog({
          search: domain,
          limit: QUERY_LOG_CORRELATION_LIMIT,
          responseStatus: 'blocked',
        });
        result = evaluateRuleCorrelation(page.entries, {
          domain,
          ownedRules,
          windowStartMs: startedMs - QUERY_LOG_SKEW_MS,
          windowEndMs: Date.now() + QUERY_LOG_SKEW_MS,
        });
      } catch {
        return 'UNAVAILABLE';
      }
      if (result !== 'NOT_FOUND') {
        return result;
      }
      if (attempt < this.maxConvergenceAttempts && this.retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }
    }
    return result;
  }

  private resolveDnsHost(): string | null {
    const explicitHost = this.config.get<string>('ADGUARD_DNS_HOST')?.trim();
    if (explicitHost) {
      return explicitHost;
    }
    const baseUrl = this.config.get<string>('ADGUARD_BASE_URL')?.trim();
    if (!baseUrl) {
      return null;
    }
    try {
      return new URL(baseUrl).hostname;
    } catch {
      return null;
    }
  }
}
