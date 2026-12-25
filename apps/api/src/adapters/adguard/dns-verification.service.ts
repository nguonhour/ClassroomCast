import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resolver } from 'node:dns/promises';
import type { DomainProbeResult } from '@classroomcast/shared';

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

const BLOCKED_IP_ANSWERS = new Set(['0.0.0.0', '::', '127.0.0.1']);
const BLOCKED_DNS_ERROR_CODES = new Set([
  'ENOTFOUND',
  'NXDOMAIN',
  'ENODATA',
  'REFUSED',
]);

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

/**
 * T16.83 & T16.84 — Real DNS resolution probe against the scoped AdGuard Home
 * resolver. Never treats DNS transport timeouts/unreachability as proof of
 * selective domain blocking (BR14, F11).
 */
@Injectable()
export class DnsVerificationService {
  private readonly executor: DnsResolverExecutor;
  private readonly maxConvergenceAttempts: number;
  private readonly retryDelayMs: number;

  constructor(
    private readonly config: ConfigService,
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

  async verifyBlockedDomain(domain: string): Promise<DomainProbeResult> {
    return this.probe(domain, 'BLOCKED');
  }

  async verifyAllowedException(domain: string): Promise<DomainProbeResult> {
    return this.probe(domain, 'ALLOWED');
  }

  private async probe(
    rawDomain: string,
    expected: 'BLOCKED' | 'ALLOWED',
  ): Promise<DomainProbeResult> {
    const domain = rawDomain.trim().toLowerCase().replace(/\.+$/, '');
    const checkedAt = new Date().toISOString();
    const serverHost = this.resolveDnsHost();
    const serverPort = this.config.get<number>('ADGUARD_DNS_PORT') ?? 53;
    const timeoutMs = this.config.get<number>('ADGUARD_TIMEOUT_MS') ?? 5000;

    if (!serverHost) {
      return {
        domain,
        expected,
        observed: 'ERROR',
        passed: false,
        answers: [],
        reason:
          'Scoped DNS verification host (ADGUARD_DNS_HOST) is not configured',
        checkedAt,
      };
    }

    let lastResult: DnsQueryResponse = { answers: [] };
    let lastObserved: 'BLOCKED' | 'ALLOWED' | 'ERROR' = 'ERROR';

    for (let attempt = 1; attempt <= this.maxConvergenceAttempts; attempt++) {
      lastResult = await this.executor.resolveA(
        domain,
        serverHost,
        serverPort,
        timeoutMs,
      );
      lastObserved = this.classifyResponse(lastResult);
      if (lastObserved === expected || lastObserved === 'ERROR') {
        break;
      }
      if (attempt < this.maxConvergenceAttempts && this.retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }
    }

    const result = lastResult;
    const observed = lastObserved;
    const passed = observed === expected;

    let reason: string | undefined;
    if (!passed) {
      if (observed === 'ERROR') {
        reason =
          result.errorMessage ??
          `DNS query error (${result.errorCode ?? 'UNKNOWN'})`;
      } else if (expected === 'BLOCKED') {
        reason = `Expected ${domain} to be blocked, but DNS resolved to ${result.answers.join(', ')}`;
      } else {
        reason = `Expected allowed exception ${domain} to resolve, but DNS returned blocked response (${result.errorCode ?? result.answers.join(', ')})`;
      }
    }

    return {
      domain,
      expected,
      observed,
      passed,
      answers: result.answers,
      reason,
      checkedAt,
    };
  }

  private classifyResponse(
    result: DnsQueryResponse,
  ): 'BLOCKED' | 'ALLOWED' | 'ERROR' {
    if (result.answers.length > 0) {
      const allBlockedIps = result.answers.every((ip) =>
        BLOCKED_IP_ANSWERS.has(ip.trim()),
      );
      return allBlockedIps ? 'BLOCKED' : 'ALLOWED';
    }

    if (result.errorCode && BLOCKED_DNS_ERROR_CODES.has(result.errorCode)) {
      return 'BLOCKED';
    }

    return 'ERROR';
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
