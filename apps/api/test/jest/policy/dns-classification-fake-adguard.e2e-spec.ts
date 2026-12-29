import { ConfigService } from '@nestjs/config';
import {
  DnsVerificationService,
  type LeaseRuleOwnership,
} from '../../../src/adapters/adguard/dns-verification.service';
import {
  FAKE_API_HOST_CLIENT,
  FakeAdGuardServer,
} from '../../fixtures/fake-adguard-server';

/**
 * T16.82 Phase 1: the real DnsVerificationService against the fake AdGuard
 * Home server in each blocking mode. No database or network is used.
 */
describe('DNS classification against the fake AdGuard server (T16.82)', () => {
  const fake = new FakeAdGuardServer();
  const config = new ConfigService({
    ADGUARD_DNS_HOST: '192.168.50.10',
    ADGUARD_DNS_PORT: 53,
    ADGUARD_TIMEOUT_MS: 2000,
  });
  const verifier = () =>
    new DnsVerificationService(config, fake.asClient(), fake.asDnsExecutor());

  /** The active lease owns, and has applied, exactly these two rules. */
  const LEASE: LeaseRuleOwnership = {
    ownedChanges: {
      schemaVersion: 1,
      changes: [
        { kind: 'USER_RULE', value: '||blocked.test^', applied: true },
        { kind: 'USER_RULE', value: '@@||allowed.test^', applied: true },
      ],
    },
  };

  beforeEach(() => {
    fake.reset();
    fake.userRules = ['||blocked.test^', '@@||allowed.test^'];
  });

  it('defaults to default mode with no rewrites, preserving existing answers', async () => {
    expect(fake.blockingMode).toBe('default');
    expect(fake.rewrites).toEqual([]);
    const v = verifier();
    expect(await v.verifyBlockedDomain('blocked.test', LEASE)).toMatchObject({
      observed: 'BLOCKED',
      passed: true,
      answers: ['0.0.0.0'],
      ruleCorrelation: 'RULE_MATCHED',
    });
    expect(await v.verifyAllowedException('allowed.test')).toMatchObject({
      observed: 'ALLOWED',
      passed: true,
    });
  });

  it.each([
    ['default', '', 'BLOCKED', true],
    ['null_ip', '', 'BLOCKED', true],
    ['custom_ip', '10.0.0.53', 'BLOCKED', true],
    ['nxdomain', '', 'BLOCKED', true],
    ['refused', '', 'ERROR', false],
  ])(
    '%s mode: blocked domain is %s (passed=%s)',
    async (mode, ipv4, observed, passed) => {
      fake.blockingMode = mode;
      fake.blockingIpv4 = ipv4;
      const result = await verifier().verifyBlockedDomain(
        'blocked.test',
        LEASE,
      );
      expect(result).toMatchObject({ observed, passed, blockingMode: mode });
    },
  );

  it('custom_ip mode: a non-matching blocking address is not BLOCKED', async () => {
    fake.blockingMode = 'custom_ip';
    fake.blockingIpv4 = '10.0.0.53';
    // The resolver answers with a different address than dns_info reports.
    const executor = fake.asDnsExecutor();
    const v = new DnsVerificationService(config, fake.asClient(), {
      resolveA: async (...args) => {
        await executor.resolveA(...args);
        return { answers: ['10.0.0.99'] };
      },
    });
    expect(await v.verifyBlockedDomain('blocked.test', LEASE)).toMatchObject({
      observed: 'ALLOWED',
      passed: false,
    });
  });

  it('nxdomain mode: passes through query-log correlation of the owned rule', async () => {
    fake.blockingMode = 'nxdomain';
    const result = await verifier().verifyBlockedDomain('blocked.test', LEASE);
    expect(result).toMatchObject({
      observed: 'BLOCKED',
      passed: true,
      ruleCorrelation: 'RULE_MATCHED',
    });
    expect(fake.queryLogCalls).toEqual([
      { search: 'blocked.test', limit: 20, responseStatus: 'blocked' },
    ]);
    // The recorded client address never leaves the fake's minimized view.
    expect(JSON.stringify(result)).not.toContain(FAKE_API_HOST_CLIENT);
  });

  it('nxdomain mode: a nonexistent domain without a rule match is not confirmed', async () => {
    fake.blockingMode = 'nxdomain';
    const v = new DnsVerificationService(config, fake.asClient(), {
      resolveA: () => Promise.resolve({ answers: [], errorCode: 'ENOTFOUND' }),
    });
    expect(
      await v.verifyBlockedDomain('typo-domain.test', LEASE),
    ).toMatchObject({
      observed: 'BLOCKED',
      passed: false,
      ruleCorrelation: 'NOT_FOUND',
    });
  });

  it('nxdomain mode: query-log authentication failure leaves enforcement unconfirmed', async () => {
    fake.blockingMode = 'nxdomain';
    fake.queryLogFailureStatus = 401;
    expect(
      await verifier().verifyBlockedDomain('blocked.test', LEASE),
    ).toMatchObject({
      observed: 'BLOCKED',
      passed: false,
      ruleCorrelation: 'UNAVAILABLE',
    });
  });

  it('default mode: NXDOMAIN for a missing domain is ERROR, not BLOCKED', async () => {
    const v = new DnsVerificationService(config, fake.asClient(), {
      resolveA: () => Promise.resolve({ answers: [], errorCode: 'ENOTFOUND' }),
    });
    expect(
      await v.verifyBlockedDomain('typo-domain.test', LEASE),
    ).toMatchObject({
      observed: 'ERROR',
      passed: false,
    });
  });

  it('rewrites are REWRITTEN, including a rewrite to 0.0.0.0', async () => {
    fake.rewrites = [
      { domain: 'classroomcast.test', answer: '192.168.1.9', enabled: true },
      { domain: 'blocked.test', answer: '0.0.0.0', enabled: true },
      { domain: '*.lab.test', answer: '10.0.0.7', enabled: true },
    ];
    const v = verifier();
    expect(await v.verifyAllowedException('classroomcast.test')).toMatchObject({
      observed: 'REWRITTEN',
      passed: false,
    });
    expect(await v.verifyBlockedDomain('blocked.test', LEASE)).toMatchObject({
      observed: 'REWRITTEN',
      passed: false,
    });
    expect(await v.verifyAllowedException('pc1.lab.test')).toMatchObject({
      observed: 'REWRITTEN',
    });
  });

  it('a disabled rewrite does not affect classification', async () => {
    fake.rewrites = [
      { domain: 'blocked.test', answer: '10.0.0.7', enabled: false },
    ];
    expect(
      await verifier().verifyBlockedDomain('blocked.test', LEASE),
    ).toMatchObject({
      observed: 'BLOCKED',
      passed: true,
    });
  });

  it.each([
    ['dnsInfoFailureStatus', 401, 'HTTP 401'],
    ['rewritesFailureStatus', 500, 'HTTP 500'],
  ] as const)(
    '%s=%s yields ERROR before any DNS query',
    async (field, status, text) => {
      fake[field] = status;
      const result = await verifier().verifyBlockedDomain(
        'blocked.test',
        LEASE,
      );
      expect(result).toMatchObject({ observed: 'ERROR', passed: false });
      expect(result.reason).toContain(text);
      expect(fake.queryLogRecords).toEqual([]);
    },
  );

  it('an unreachable AdGuard yields ERROR', async () => {
    fake.unreachable = true;
    expect(
      await verifier().verifyBlockedDomain('blocked.test', LEASE),
    ).toMatchObject({
      observed: 'ERROR',
      passed: false,
    });
  });

  describe('lease-owned rule attribution (T16.82)', () => {
    it('a pre-existing identical rule is not attributed to the lease', async () => {
      // Present before the lease was applied, so planOwnedChanges never
      // records it as owned, even though the text is identical.
      fake.userRules.push('||preexisting-malware.test^');
      const result = await verifier().verifyBlockedDomain(
        'preexisting-malware.test',
        LEASE,
      );
      expect(result).toMatchObject({
        observed: 'BLOCKED',
        passed: false,
        ruleCorrelation: 'NOT_OWNED',
      });
    });

    it('a block served by a subscribed filter list is not attributed to the lease', async () => {
      fake.filterListRules = ['||tracker.test^'];
      const lease: LeaseRuleOwnership = {
        ownedChanges: {
          schemaVersion: 1,
          changes: [
            { kind: 'USER_RULE', value: '||tracker.test^', applied: true },
          ],
        },
      };
      expect(
        await verifier().verifyBlockedDomain('tracker.test', lease),
      ).toMatchObject({
        observed: 'BLOCKED',
        passed: false,
        ruleCorrelation: 'NOT_OWNED',
      });
    });

    it("another lease's owned changes do not verify this block", async () => {
      const otherLease: LeaseRuleOwnership = {
        ownedChanges: {
          schemaVersion: 1,
          changes: [
            { kind: 'USER_RULE', value: '||other.test^', applied: true },
          ],
        },
      };
      expect(
        await verifier().verifyBlockedDomain('blocked.test', otherLease),
      ).toMatchObject({ passed: false, ruleCorrelation: 'NOT_OWNED' });
    });

    it('with query logging off, a 0.0.0.0 answer is not verified', async () => {
      fake.queryLogEnabled = false;
      expect(
        await verifier().verifyBlockedDomain('blocked.test', LEASE),
      ).toMatchObject({
        observed: 'BLOCKED',
        passed: false,
        ruleCorrelation: 'NOT_FOUND',
      });
    });

    it('query-log authentication failure in default mode is not verified', async () => {
      fake.queryLogFailureStatus = 401;
      expect(
        await verifier().verifyBlockedDomain('blocked.test', LEASE),
      ).toMatchObject({ passed: false, ruleCorrelation: 'UNAVAILABLE' });
    });
  });

  it('the fake query log is minimized and respects the 100-entry cap', async () => {
    for (let i = 0; i < 150; i++) {
      await fake.asDnsExecutor().resolveA('blocked.test', 'h', 53, 1000);
    }
    const page = await fake
      .asClient()
      .queryLog({ search: 'blocked.test', limit: 1000, client: 'nobody' });
    expect(page.entries).toHaveLength(100);
    expect(Object.keys(page.entries[0]).sort()).toEqual([
      'clientMatched',
      'customRuleTexts',
      'questionName',
      'questionType',
      'reason',
      'ruleTexts',
      'status',
      'time',
    ]);
    expect(page.entries.every((e) => e.clientMatched === false)).toBe(true);
    expect(JSON.stringify(page)).not.toContain(FAKE_API_HOST_CLIENT);
  });
});
