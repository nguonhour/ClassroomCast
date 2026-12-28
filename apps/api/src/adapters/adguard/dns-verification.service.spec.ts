import { ConfigService } from '@nestjs/config';
import type { OwnedChanges } from '@classroomcast/shared';
import {
  AdGuardApiError,
  AdGuardUnavailableError,
  type AdGuardClient,
  type AdGuardDnsInfoPayload,
  type AdGuardQueryLogEntrySummary,
  type AdGuardRewritePayload,
} from './adguard.client';
import {
  DnsVerificationService,
  classifyDnsResponse,
  evaluateRuleCorrelation,
  rewriteMatchesDomain,
  type DnsClassificationContext,
  type LeaseRuleOwnership,
  type DnsQueryResponse,
  type DnsResolverExecutor,
} from './dns-verification.service';

const config = new ConfigService({
  ADGUARD_DNS_HOST: '192.168.50.10',
  ADGUARD_DNS_PORT: 53,
  ADGUARD_TIMEOUT_MS: 2000,
});

function context(
  overrides: Partial<DnsClassificationContext> = {},
): DnsClassificationContext {
  return {
    blockingMode: 'default',
    blockingIpv4: '',
    rewrites: [],
    ...overrides,
  };
}

function rewrite(
  domain: string,
  answer: string,
  enabled = true,
): AdGuardRewritePayload {
  return { domain, answer, enabled };
}

const ok = (...answers: string[]): DnsQueryResponse => ({ answers });
const fail = (errorCode: string): DnsQueryResponse => ({
  answers: [],
  errorCode,
  errorMessage: `queryA ${errorCode} example.test`,
});

describe('classifyDnsResponse (T16.82)', () => {
  describe('blocking modes', () => {
    it.each([
      ['default', ok('0.0.0.0'), 'BLOCKED'],
      ['null_ip', ok('0.0.0.0'), 'BLOCKED'],
      ['default', ok('93.184.216.34'), 'ALLOWED'],
      ['nxdomain', ok('93.184.216.34'), 'ALLOWED'],
      ['refused', ok('93.184.216.34'), 'ALLOWED'],
    ])('%s mode with %j is %s', (blockingMode, response, observed) => {
      expect(
        classifyDnsResponse('example.test', response, context({ blockingMode }))
          .observed,
      ).toBe(observed);
    });

    it('custom_ip: only the configured blocking_ipv4 is BLOCKED', () => {
      const custom = context({
        blockingMode: 'custom_ip',
        blockingIpv4: '10.0.0.53',
      });
      expect(
        classifyDnsResponse('example.test', ok('10.0.0.53'), custom).observed,
      ).toBe('BLOCKED');
      expect(
        classifyDnsResponse('example.test', ok('0.0.0.0'), custom).observed,
      ).toBe('ALLOWED');
      expect(
        classifyDnsResponse('example.test', ok('93.184.216.34'), custom)
          .observed,
      ).toBe('ALLOWED');
    });

    it('custom_ip without blocking_ipv4 cannot classify and is ERROR', () => {
      expect(
        classifyDnsResponse(
          'example.test',
          ok('93.184.216.34'),
          context({ blockingMode: 'custom_ip' }),
        ).observed,
      ).toBe('ERROR');
    });

    it('nxdomain mode: ENOTFOUND is BLOCKED but flagged as not proving a policy', () => {
      const result = classifyDnsResponse(
        'example.test',
        fail('ENOTFOUND'),
        context({ blockingMode: 'nxdomain' }),
      );
      expect(result.observed).toBe('BLOCKED');
      expect(result.detail).toContain('does not by itself prove');
    });

    it('refused mode: EREFUSED is ERROR, never BLOCKED', () => {
      const result = classifyDnsResponse(
        'example.test',
        fail('EREFUSED'),
        context({ blockingMode: 'refused' }),
      );
      expect(result.observed).toBe('ERROR');
      expect(result.detail).toContain('cannot be told apart');
    });

    it('does not hard-code 127.0.0.1 or :: as blocking answers', () => {
      for (const blockingMode of ['default', 'null_ip', 'nxdomain']) {
        expect(
          classifyDnsResponse(
            'example.test',
            ok('127.0.0.1'),
            context({ blockingMode }),
          ).observed,
        ).toBe('ALLOWED');
      }
    });

    it('an unknown blocking mode is ERROR rather than a guess', () => {
      expect(
        classifyDnsResponse(
          'example.test',
          ok('0.0.0.0'),
          context({ blockingMode: 'surprise' }),
        ).observed,
      ).toBe('ERROR');
    });

    it('a response mixing the blocking address with real addresses is ERROR', () => {
      expect(
        classifyDnsResponse(
          'example.test',
          ok('0.0.0.0', '93.184.216.34'),
          context(),
        ).observed,
      ).toBe('ERROR');
    });
  });

  describe('DNS errors are never BLOCKED outside their blocking mode', () => {
    it.each([
      ['ENOTFOUND', 'default'],
      ['ENOTFOUND', 'null_ip'],
      ['ENOTFOUND', 'custom_ip'],
      ['ENOTFOUND', 'refused'],
      ['ENODATA', 'default'],
      ['ENODATA', 'nxdomain'],
      ['EREFUSED', 'default'],
      ['EREFUSED', 'nxdomain'],
      ['ETIMEOUT', 'default'],
      ['ECONNREFUSED', 'default'],
      ['ESERVFAIL', 'default'],
      ['ESERVFAIL', 'nxdomain'],
      ['ECONNRESET', 'default'],
    ])('%s in %s mode is ERROR', (code, blockingMode) => {
      expect(
        classifyDnsResponse(
          'example.test',
          fail(code),
          context({ blockingMode, blockingIpv4: '10.0.0.53' }),
        ).observed,
      ).toBe('ERROR');
    });

    it('an empty response without an error code is ERROR', () => {
      expect(
        classifyDnsResponse('example.test', ok(), context()).observed,
      ).toBe('ERROR');
    });
  });

  describe('rewrites', () => {
    it('exact enabled rewrite is REWRITTEN', () => {
      expect(
        classifyDnsResponse(
          'classroomcast.test',
          ok('192.168.1.9'),
          context({ rewrites: [rewrite('classroomcast.test', '192.168.1.9')] }),
        ).observed,
      ).toBe('REWRITTEN');
    });

    it('wildcard rewrite matches subdomains but not the apex', () => {
      const ctx = context({ rewrites: [rewrite('*.school.test', '10.1.1.1')] });
      expect(
        classifyDnsResponse('a.school.test', ok('10.1.1.1'), ctx).observed,
      ).toBe('REWRITTEN');
      expect(
        classifyDnsResponse('deep.a.school.test', ok('10.1.1.1'), ctx).observed,
      ).toBe('REWRITTEN');
      expect(
        classifyDnsResponse('school.test', ok('10.1.1.1'), ctx).observed,
      ).toBe('ALLOWED');
      expect(rewriteMatchesDomain('*.school.test', 'school.test')).toBe(false);
      expect(rewriteMatchesDomain('*.school.test', 'evilschool.test')).toBe(
        false,
      );
    });

    it('disabled rewrites are ignored', () => {
      expect(
        classifyDnsResponse(
          'classroomcast.test',
          ok('192.168.1.9'),
          context({
            rewrites: [rewrite('classroomcast.test', '192.168.1.9', false)],
          }),
        ).observed,
      ).toBe('ALLOWED');
    });

    it.each(['A', 'AAAA', 'aaaa'])(
      'special upstream answer %s is ignored',
      (answer) => {
        expect(
          classifyDnsResponse(
            'example.test',
            ok('0.0.0.0'),
            context({ rewrites: [rewrite('example.test', answer)] }),
          ).observed,
        ).toBe('BLOCKED');
      },
    );

    it.each(['0.0.0.0', '127.0.0.1'])(
      'a rewrite to %s is REWRITTEN, not BLOCKED',
      (address) => {
        expect(
          classifyDnsResponse(
            'example.test',
            ok(address),
            context({ rewrites: [rewrite('example.test', address)] }),
          ).observed,
        ).toBe('REWRITTEN');
      },
    );

    it('a hostname (CNAME) rewrite is not matched by IP and is ERROR', () => {
      const result = classifyDnsResponse(
        'example.test',
        ok('93.184.216.34'),
        context({ rewrites: [rewrite('example.test', 'target.example.net')] }),
      );
      expect(result.observed).toBe('ERROR');
      expect(result.detail).toContain('CNAME');
    });

    it('an IP rewrite whose address is not in the answer does not count', () => {
      expect(
        classifyDnsResponse(
          'example.test',
          ok('0.0.0.0'),
          context({ rewrites: [rewrite('example.test', '10.9.9.9')] }),
        ).observed,
      ).toBe('BLOCKED');
    });
  });
});

describe('DnsVerificationService (T16.82, T16.83, T16.84)', () => {
  const DOMAIN = 'distraction.test';
  const OWNED_RULE = `||${DOMAIN}^`;

  function ownedBy(
    ...changes: Array<{ value: string; applied?: boolean | null }>
  ): LeaseRuleOwnership {
    const ownedChanges: OwnedChanges = {
      schemaVersion: 1,
      changes: changes.map(({ value, applied = true }) => ({
        kind: 'USER_RULE',
        value,
        applied,
      })),
    };
    return { ownedChanges };
  }
  const LEASE_A = ownedBy({ value: OWNED_RULE }, { value: '@@||docs.test^' });

  function logEntry(
    overrides: Partial<AdGuardQueryLogEntrySummary> = {},
  ): AdGuardQueryLogEntrySummary {
    return {
      time: new Date().toISOString(),
      questionName: DOMAIN,
      questionType: 'A',
      reason: 'FilteredBlackList',
      status: 'NOERROR',
      ruleTexts: [OWNED_RULE],
      customRuleTexts: [OWNED_RULE],
      clientMatched: null,
      ...overrides,
    };
  }

  function adguard(
    overrides: {
      dnsInfo?: Partial<AdGuardDnsInfoPayload> | Error;
      rewrites?: AdGuardRewritePayload[] | Error;
      queryLog?: AdGuardQueryLogEntrySummary[] | Error;
    } = {},
  ) {
    const getDnsInfo = jest.fn(() =>
      overrides.dnsInfo instanceof Error
        ? Promise.reject(overrides.dnsInfo)
        : Promise.resolve({
            blockingMode: 'default',
            blockingIpv4: '',
            blockingIpv6: '',
            protectionEnabled: true,
            ...overrides.dnsInfo,
          }),
    );
    const getRewrites = jest.fn(() =>
      overrides.rewrites instanceof Error
        ? Promise.reject(overrides.rewrites)
        : Promise.resolve(overrides.rewrites ?? []),
    );
    const queryLog = jest.fn(() =>
      overrides.queryLog instanceof Error
        ? Promise.reject(overrides.queryLog)
        : Promise.resolve({
            entries: overrides.queryLog ?? [logEntry()],
            oldest: null,
          }),
    );
    return {
      client: { getDnsInfo, getRewrites, queryLog } as unknown as AdGuardClient,
      getDnsInfo,
      getRewrites,
      queryLog,
    };
  }

  function executor(...responses: DnsQueryResponse[]): DnsResolverExecutor {
    const resolveA = jest.fn();
    for (const response of responses) resolveA.mockResolvedValueOnce(response);
    return { resolveA };
  }

  function verifier(
    fake: ReturnType<typeof adguard>,
    ...responses: DnsQueryResponse[]
  ) {
    return new DnsVerificationService(
      config,
      fake.client,
      executor(...(responses.length ? responses : [ok('0.0.0.0')])),
    );
  }

  describe('blocked checks require query-log proof of a lease-owned rule', () => {
    it.each([
      ['default', ok('0.0.0.0'), ''],
      ['null_ip', ok('0.0.0.0'), ''],
      ['custom_ip', ok('10.0.0.53'), '10.0.0.53'],
      ['nxdomain', fail('ENOTFOUND'), ''],
    ])('%s mode: owned rule matches -> passed', async (mode, response, ip) => {
      const fake = adguard({
        dnsInfo: { blockingMode: mode, blockingIpv4: ip },
      });
      const result = await verifier(fake, response).verifyBlockedDomain(
        'Distraction.test.',
        LEASE_A,
      );
      expect(result).toMatchObject({
        domain: DOMAIN,
        observed: 'BLOCKED',
        passed: true,
        blockingMode: mode,
        ruleCorrelation: 'RULE_MATCHED',
      });
      expect(result.reason).toBeUndefined();
      expect(fake.queryLog).toHaveBeenCalledWith({
        search: DOMAIN,
        limit: 20,
        responseStatus: 'blocked',
      });
    });

    it.each<
      [string, AdGuardQueryLogEntrySummary[], LeaseRuleOwnership, string]
    >([
      [
        'an unrelated filter-list rule',
        [logEntry({ customRuleTexts: [] })],
        LEASE_A,
        'NOT_OWNED',
      ],
      [
        'a pre-existing identical rule (excluded from owned changes)',
        [logEntry()],
        ownedBy({ value: '@@||docs.test^' }),
        'NOT_OWNED',
      ],
      [
        'a rule owned by a different lease',
        [logEntry()],
        ownedBy({ value: '||other-lease.test^' }),
        'NOT_OWNED',
      ],
      [
        'an owned rule that was not confirmed applied',
        [logEntry()],
        ownedBy({ value: OWNED_RULE, applied: null }),
        'NOT_OWNED',
      ],
      [
        'an owned rule recorded as an ALLOWED change kind',
        [logEntry()],
        {
          ownedChanges: {
            schemaVersion: 1,
            changes: [
              { kind: 'BLOCKED_SERVICE', value: OWNED_RULE, applied: true },
            ],
          },
        },
        'NOT_OWNED',
      ],
      [
        'a reason inconsistent with rule filtering',
        [logEntry({ reason: 'FilteredBlockedService' })],
        LEASE_A,
        'NOT_OWNED',
      ],
      [
        'a wrong domain',
        [logEntry({ questionName: 'other.test' })],
        LEASE_A,
        'NOT_FOUND',
      ],
      [
        'a parent-domain entry only',
        [logEntry({ questionName: 'test' })],
        LEASE_A,
        'NOT_FOUND',
      ],
      [
        'a non-A query only',
        [logEntry({ questionType: 'HTTPS' })],
        LEASE_A,
        'NOT_FOUND',
      ],
      ['a missing query-log entry', [], LEASE_A, 'NOT_FOUND'],
      [
        'a stale entry',
        [logEntry({ time: '2000-01-01T00:00:00Z' })],
        LEASE_A,
        'NOT_FOUND',
      ],
      [
        'an entry from the future',
        [logEntry({ time: '2999-01-01T00:00:00Z' })],
        LEASE_A,
        'NOT_FOUND',
      ],
      [
        'an entry without time',
        [logEntry({ time: null })],
        LEASE_A,
        'NOT_FOUND',
      ],
      [
        'multiple matching rules in one entry',
        [
          logEntry({
            ruleTexts: [OWNED_RULE, '||distraction.test^$important'],
            customRuleTexts: [OWNED_RULE, '||distraction.test^$important'],
          }),
        ],
        LEASE_A,
        'AMBIGUOUS',
      ],
      [
        'owned and unowned entries for the same domain',
        [logEntry(), logEntry({ customRuleTexts: [] })],
        LEASE_A,
        'AMBIGUOUS',
      ],
      [
        'an entry naming no rule',
        [logEntry({ ruleTexts: [], customRuleTexts: [] })],
        LEASE_A,
        'NOT_OWNED',
      ],
    ])(
      'does not verify enforcement for %s',
      async (_label, entries, ownership, correlation) => {
        const fake = adguard({ queryLog: entries });
        const result = await verifier(fake).verifyBlockedDomain(
          DOMAIN,
          ownership,
        );
        expect(result).toMatchObject({
          observed: 'BLOCKED',
          passed: false,
          ruleCorrelation: correlation,
        });
        expect(result.reason).toContain('enforcement is unverified');
      },
    );

    it('stale entries are ignored when a fresh owned entry exists', async () => {
      const fake = adguard({
        queryLog: [
          logEntry({ customRuleTexts: [], time: '2000-01-01T00:00:00Z' }),
          logEntry(),
        ],
      });
      expect(
        await verifier(fake).verifyBlockedDomain(DOMAIN, LEASE_A),
      ).toMatchObject({ passed: true, ruleCorrelation: 'RULE_MATCHED' });
    });

    it('several fresh entries all naming the owned rule still match', async () => {
      const fake = adguard({ queryLog: [logEntry(), logEntry(), logEntry()] });
      expect(
        await verifier(fake).verifyBlockedDomain(DOMAIN, LEASE_A),
      ).toMatchObject({ passed: true, ruleCorrelation: 'RULE_MATCHED' });
    });

    it('a subdomain probe is attributed to an owned parent-domain rule', async () => {
      const fake = adguard({
        queryLog: [logEntry({ questionName: `www.${DOMAIN}` })],
      });
      expect(
        await verifier(fake).verifyBlockedDomain(`www.${DOMAIN}`, LEASE_A),
      ).toMatchObject({ passed: true, ruleCorrelation: 'RULE_MATCHED' });
    });

    it('query-log unavailable leaves enforcement unverified', async () => {
      const fake = adguard({
        queryLog: new AdGuardApiError('denied body', 401, '/control/querylog'),
      });
      const result = await verifier(fake).verifyBlockedDomain(DOMAIN, LEASE_A);
      expect(result).toMatchObject({
        observed: 'BLOCKED',
        passed: false,
        ruleCorrelation: 'UNAVAILABLE',
      });
      expect(result.reason).toContain('could not be read');
      expect(result.reason).not.toContain('denied body');
    });

    it('without lease ownership a blocking answer is never verified', async () => {
      const fake = adguard();
      const result = await verifier(fake).verifyBlockedDomain(DOMAIN, null);
      expect(result).toMatchObject({
        observed: 'BLOCKED',
        passed: false,
        ruleCorrelation: 'NOT_CHECKED',
      });
      expect(fake.queryLog).not.toHaveBeenCalled();
    });

    it('re-reads a missing entry briefly for live probes, then stops', async () => {
      const fake = adguard({ queryLog: [] });
      fake.queryLog
        .mockResolvedValueOnce({ entries: [], oldest: null })
        .mockResolvedValueOnce({ entries: [logEntry()], oldest: null });
      const v = verifier(fake);
      Object.assign(v, { maxConvergenceAttempts: 4, retryDelayMs: 0 });
      expect(await v.verifyBlockedDomain(DOMAIN, LEASE_A)).toMatchObject({
        passed: true,
        ruleCorrelation: 'RULE_MATCHED',
      });
      expect(fake.queryLog).toHaveBeenCalledTimes(2);
    });

    it('does not re-read when evidence is present but not owned', async () => {
      const fake = adguard({ queryLog: [logEntry({ customRuleTexts: [] })] });
      const v = verifier(fake);
      Object.assign(v, { maxConvergenceAttempts: 4, retryDelayMs: 0 });
      await v.verifyBlockedDomain(DOMAIN, LEASE_A);
      expect(fake.queryLog).toHaveBeenCalledTimes(1);
    });

    it('never returns query-log data or client addresses', async () => {
      const fake = adguard({
        queryLog: [logEntry({ clientMatched: true })],
      });
      const result = await verifier(fake).verifyBlockedDomain(DOMAIN, LEASE_A);
      const definedKeys = Object.entries(result)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key)
        .sort();
      expect(definedKeys).toEqual([
        'answers',
        'blockingMode',
        'checkedAt',
        'domain',
        'expected',
        'observed',
        'passed',
        'ruleCorrelation',
      ]);
    });
  });

  it('no longer treats NXDOMAIN as blocked in default mode (compatibility change)', async () => {
    const result = await verifier(
      adguard(),
      fail('ENOTFOUND'),
    ).verifyBlockedDomain('blocked2.test', LEASE_A);
    expect(result.observed).toBe('ERROR');
    expect(result.passed).toBe(false);
    expect(result.reason).toContain('not the configured blocking response');
  });

  it('fails blocked-domain verification when the domain resolves to a real IP', async () => {
    const fake = adguard();
    const result = await verifier(
      fake,
      ok('93.184.216.34'),
    ).verifyBlockedDomain(DOMAIN, LEASE_A);
    expect(result).toMatchObject({ observed: 'ALLOWED', passed: false });
    expect(result.ruleCorrelation).toBeUndefined();
    expect(fake.queryLog).not.toHaveBeenCalled();
  });

  it.each(['ETIMEOUT', 'ECONNREFUSED', 'ESERVFAIL'])(
    'never treats %s as proof of blocking',
    async (code) => {
      const result = await verifier(adguard(), fail(code)).verifyBlockedDomain(
        DOMAIN,
        LEASE_A,
      );
      expect(result).toMatchObject({ observed: 'ERROR', passed: false });
    },
  );

  it('confirms an allowed exception and fails when it is blocked', async () => {
    const fake = adguard();
    const v = verifier(fake, ok('192.168.50.25'), ok('0.0.0.0'));
    expect(await v.verifyAllowedException('docs.local')).toMatchObject({
      observed: 'ALLOWED',
      passed: true,
    });
    expect(await v.verifyAllowedException('docs.local')).toMatchObject({
      observed: 'BLOCKED',
      passed: false,
      ruleCorrelation: 'NOT_CHECKED',
    });
    expect(fake.queryLog).not.toHaveBeenCalled();
  });

  it('REWRITTEN fails both blocked and allowed checks', async () => {
    const fake = adguard({ rewrites: [rewrite('portal.test', '10.0.0.5')] });
    const v = verifier(fake, ok('10.0.0.5'), ok('10.0.0.5'));
    expect(await v.verifyBlockedDomain('portal.test', LEASE_A)).toMatchObject({
      observed: 'REWRITTEN',
      passed: false,
    });
    const allowed = await v.verifyAllowedException('portal.test');
    expect(allowed).toMatchObject({ observed: 'REWRITTEN', passed: false });
    expect(allowed.ruleCorrelation).toBeUndefined();
  });

  it.each([
    [
      'dns_info authentication failure',
      { dnsInfo: new AdGuardApiError('secret body', 401, '/control/dns_info') },
      'HTTP 401',
    ],
    [
      'dns_info unreachable',
      { dnsInfo: new AdGuardUnavailableError('timeout at /control/dns_info') },
      'AdGuard unreachable',
    ],
    [
      'rewrite list unavailable',
      {
        rewrites: new AdGuardApiError('boom', 500, '/control/rewrite/list'),
      },
      'HTTP 500',
    ],
  ])(
    '%s yields ERROR without a fallback classification',
    async (_l, o, text) => {
      const resolveA = jest.fn().mockResolvedValue(ok('0.0.0.0'));
      const v = new DnsVerificationService(config, adguard(o).client, {
        resolveA,
      });
      const result = await v.verifyBlockedDomain(DOMAIN, LEASE_A);
      expect(result).toMatchObject({ observed: 'ERROR', passed: false });
      expect(result.reason).toContain(text);
      expect(result.reason).not.toContain('secret body');
      expect(resolveA).not.toHaveBeenCalled();
    },
  );

  it('reads AdGuard configuration once per check, not once per retry', async () => {
    const fake = adguard();
    const resolveA = jest
      .fn()
      .mockResolvedValueOnce(ok('93.184.216.34'))
      .mockResolvedValueOnce(ok('0.0.0.0'));
    const v = new DnsVerificationService(config, fake.client, { resolveA });
    Object.assign(v, { maxConvergenceAttempts: 4, retryDelayMs: 0 });
    const result = await v.verifyBlockedDomain(DOMAIN, LEASE_A);
    expect(result).toMatchObject({ observed: 'BLOCKED', passed: true });
    expect(resolveA).toHaveBeenCalledTimes(2);
    expect(fake.getDnsInfo).toHaveBeenCalledTimes(1);
    expect(fake.getRewrites).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['REWRITTEN', ok('10.0.0.5')],
    ['ERROR', fail('ETIMEOUT')],
  ])('stops retrying on %s', async (_label, response) => {
    const resolveA = jest.fn().mockResolvedValue(response);
    const v = new DnsVerificationService(
      config,
      adguard({ rewrites: [rewrite('portal.test', '10.0.0.5')] }).client,
      { resolveA },
    );
    Object.assign(v, { maxConvergenceAttempts: 4, retryDelayMs: 0 });
    await v.verifyBlockedDomain('portal.test', LEASE_A);
    expect(resolveA).toHaveBeenCalledTimes(1);
  });

  it('still retries an allowed check while the old block converges away', async () => {
    const resolveA = jest
      .fn()
      .mockResolvedValueOnce(ok('0.0.0.0'))
      .mockResolvedValueOnce(ok('93.184.216.34'));
    const v = new DnsVerificationService(config, adguard().client, {
      resolveA,
    });
    Object.assign(v, { maxConvergenceAttempts: 4, retryDelayMs: 0 });
    expect(await v.verifyAllowedException(DOMAIN)).toMatchObject({
      observed: 'ALLOWED',
      passed: true,
    });
    expect(resolveA).toHaveBeenCalledTimes(2);
  });

  it('reports ERROR when no DNS host is configured', async () => {
    const v = new DnsVerificationService(
      new ConfigService({}),
      adguard().client,
      executor(ok('0.0.0.0')),
    );
    expect(await v.verifyBlockedDomain(DOMAIN, LEASE_A)).toMatchObject({
      observed: 'ERROR',
      passed: false,
    });
  });
});

describe('evaluateRuleCorrelation (T16.82)', () => {
  const base = {
    domain: 'blocked.test',
    ownedRules: new Set(['||blocked.test^']),
    windowStartMs: Date.parse('2026-12-28T05:00:00Z'),
    windowEndMs: Date.parse('2026-12-28T05:01:00Z'),
  };
  const entry = (
    overrides: Partial<AdGuardQueryLogEntrySummary> = {},
  ): AdGuardQueryLogEntrySummary => ({
    time: '2026-12-28T12:00:30+07:00',
    questionName: 'blocked.test',
    questionType: 'A',
    reason: 'FilteredBlackList',
    status: 'NOERROR',
    ruleTexts: ['||blocked.test^'],
    customRuleTexts: ['||blocked.test^'],
    clientMatched: null,
    ...overrides,
  });

  it('honours AdGuard timezone offsets and inclusive window bounds', () => {
    expect(evaluateRuleCorrelation([entry()], base)).toBe('RULE_MATCHED');
    expect(
      evaluateRuleCorrelation([entry({ time: '2026-12-28T05:00:00Z' })], base),
    ).toBe('RULE_MATCHED');
    expect(
      evaluateRuleCorrelation(
        [entry({ time: '2026-12-28T04:59:59.999Z' })],
        base,
      ),
    ).toBe('NOT_FOUND');
    expect(evaluateRuleCorrelation([entry({ time: 'not a time' })], base)).toBe(
      'NOT_FOUND',
    );
  });

  it('requires the exact owned rule text', () => {
    expect(
      evaluateRuleCorrelation(
        [
          entry({
            ruleTexts: ['||blocked.test^$client=1.2.3.4'],
            customRuleTexts: ['||blocked.test^$client=1.2.3.4'],
          }),
        ],
        base,
      ),
    ).toBe('NOT_OWNED');
  });
});
