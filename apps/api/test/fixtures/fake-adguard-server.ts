import {
  AdGuardUnavailableError,
  type AdGuardClient,
} from '../../src/adapters/adguard/adguard.client';
import type { DnsResolverExecutor } from '../../src/adapters/adguard/dns-verification.service';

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
      updateBlockedServices: (
        ids: string[],
        schedule: Record<string, unknown>,
      ) => {
        if (this.unreachable) {
          return Promise.reject(
            new AdGuardUnavailableError('AdGuard unreachable'),
          );
        }
        this.blockedServices = {
          ids: [...ids],
          schedule: { ...schedule },
        };
        return Promise.resolve();
      },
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
        if (!this.protectionEnabled || !this.filteringEnabled) {
          return Promise.resolve({ answers: ['93.184.216.34'] });
        }
        const allowRule = `@@||${domain}^`;
        const blockRule = `||${domain}^`;
        // AdGuard v1.0.2: allow rule beats block rule.
        if (this.userRules.includes(allowRule)) {
          return Promise.resolve({ answers: ['192.168.50.25'] });
        }
        if (this.userRules.includes(blockRule)) {
          return Promise.resolve({ answers: ['0.0.0.0'] });
        }
        return Promise.resolve({ answers: ['93.184.216.34'] });
      },
    };
  }
}
