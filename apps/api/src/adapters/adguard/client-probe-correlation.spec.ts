import type { AdGuardQueryLogEntrySummary } from './adguard.client';
import {
  blockRuleDomain,
  classifyAffectedClient,
  evaluateClientProbeCorrelation,
} from './client-probe-correlation';

const HOST = 'ccp-abcdefghijklmnopqrstuvwxyz.example.com';
const OWNED = '||example.com^';
const NOW = Date.parse('2026-12-28T10:00:00.000Z');
const criteria = {
  hostname: HOST,
  ownedBlockRules: new Set([OWNED]),
  windowStartMs: NOW - 5000,
  windowEndMs: NOW + 5000,
};

function entry(
  overrides: Partial<AdGuardQueryLogEntrySummary> = {},
): AdGuardQueryLogEntrySummary {
  return {
    time: new Date(NOW).toISOString(),
    questionName: HOST,
    questionType: 'A',
    reason: 'FilteredBlackList',
    status: 'NOERROR',
    ruleTexts: [OWNED],
    customRuleTexts: [OWNED],
    clientMatched: null,
    ...overrides,
  };
}

describe('evaluateClientProbeCorrelation (T16.82 Phase 2)', () => {
  it('accepts an owned, applied custom rule for the exact probe hostname', () => {
    expect(evaluateClientProbeCorrelation([entry()], criteria)).toBe(
      'OWNED_RULE_FILTERED',
    );
  });

  it.each(['A', 'AAAA', 'HTTPS'])(
    'counts %s queries a browser sends',
    (questionType) => {
      expect(
        evaluateClientProbeCorrelation([entry({ questionType })], criteria),
      ).toBe('OWNED_RULE_FILTERED');
    },
  );

  it('accepts several browser record types that agree', () => {
    expect(
      evaluateClientProbeCorrelation(
        [
          entry(),
          entry({ questionType: 'AAAA' }),
          entry({ questionType: 'HTTPS' }),
        ],
        criteria,
      ),
    ).toBe('OWNED_RULE_FILTERED');
  });

  it.each([
    ['another record type', { questionType: 'TXT' }],
    ['a missing record type', { questionType: null }],
    ['the parent domain', { questionName: 'example.com' }],
    [
      'a different nonce',
      { questionName: 'ccp-zzzzzzzzzzzzzzzzzzzzzzzzzz.example.com' },
    ],
    ['a longer name that contains it', { questionName: `www.${HOST}` }],
    ['a name with a trailing suffix', { questionName: `${HOST}.evil.test` }],
    [
      'an entry before the window',
      { time: new Date(NOW - 5001).toISOString() },
    ],
    ['an entry after the window', { time: new Date(NOW + 5001).toISOString() }],
    ['an entry without a time', { time: null }],
    ['an unparseable time', { time: 'yesterday' }],
  ])('ignores %s', (_label, overrides) => {
    expect(evaluateClientProbeCorrelation([entry(overrides)], criteria)).toBe(
      'NOT_OBSERVED',
    );
  });

  it('matches the hostname case-insensitively, as DNS does', () => {
    expect(
      evaluateClientProbeCorrelation(
        [entry({ questionName: HOST.toUpperCase() })],
        criteria,
      ),
    ).toBe('OWNED_RULE_FILTERED');
  });

  it('reports nothing observed for an empty log', () => {
    expect(evaluateClientProbeCorrelation([], criteria)).toBe('NOT_OBSERVED');
  });

  it.each(['NotFilteredNotFound', 'NotFilteredWhiteList', 'Rewrite'])(
    'treats a %s answer as not blocked',
    (reason) => {
      expect(
        evaluateClientProbeCorrelation(
          [entry(), entry({ reason, ruleTexts: [], customRuleTexts: [] })],
          criteria,
        ),
      ).toBe('NOT_FILTERED');
    },
  );

  it.each([
    [
      'a filter-list rule',
      { ruleTexts: [OWNED], customRuleTexts: [] as string[] },
    ],
    [
      'another lease or a pre-existing rule',
      { ruleTexts: ['||other.test^'], customRuleTexts: ['||other.test^'] },
    ],
    [
      'a blocked service',
      {
        reason: 'FilteredBlockedService',
        ruleTexts: [] as string[],
        customRuleTexts: [] as string[],
      },
    ],
    [
      'an owned rule with a different reason',
      { reason: 'FilteredSafeBrowsing' },
    ],
    [
      'no rule at all',
      { ruleTexts: [] as string[], customRuleTexts: [] as string[] },
    ],
  ])('does not attribute %s to the lease', (_label, overrides) => {
    expect(evaluateClientProbeCorrelation([entry(overrides)], criteria)).toBe(
      'FILTERED_NOT_OWNED',
    );
  });

  it('does not attribute an unapplied rule', () => {
    expect(
      evaluateClientProbeCorrelation([entry()], {
        ...criteria,
        ownedBlockRules: new Set<string>(),
      }),
    ).toBe('FILTERED_NOT_OWNED');
  });

  it('is ambiguous when an entry names several rules', () => {
    expect(
      evaluateClientProbeCorrelation(
        [
          entry({
            ruleTexts: [OWNED, '||other.test^'],
            customRuleTexts: [OWNED, '||other.test^'],
          }),
        ],
        criteria,
      ),
    ).toBe('AMBIGUOUS');
  });

  it('is ambiguous when owned and unowned entries disagree', () => {
    expect(
      evaluateClientProbeCorrelation(
        [entry(), entry({ questionType: 'AAAA', customRuleTexts: [] })],
        criteria,
      ),
    ).toBe('AMBIGUOUS');
  });
});

describe('blockRuleDomain', () => {
  it.each([
    ['||example.com^', 'example.com'],
    ['||a-b.example.co^', 'a-b.example.co'],
  ])('reads %s', (rule, domain) => {
    expect(blockRuleDomain(rule)).toBe(domain);
  });

  it.each([
    '@@||example.com^',
    '||example.com^$important',
    '|example.com^',
    '||Example.com^',
    '||-example.com^',
    'example.com',
  ])('rejects %s', (rule) => {
    expect(blockRuleDomain(rule)).toBeNull();
  });
});

describe('classifyAffectedClient', () => {
  it.each([
    ['OWNED_RULE_FILTERED', 'UNREACHABLE', 'CONFIRMED_BLOCKED'],
    ['OWNED_RULE_FILTERED', 'TIMED_OUT', 'CONFIRMED_BLOCKED'],
    ['OWNED_RULE_FILTERED', 'NOT_RUN', 'INCONCLUSIVE'],
    ['OWNED_RULE_FILTERED', 'REACHABLE', 'OPENED_ON_DEVICE'],
    ['NOT_OBSERVED', 'REACHABLE', 'OPENED_ON_DEVICE'],
    ['NOT_OBSERVED', 'UNREACHABLE', 'NOT_USING_CLASSROOM_DNS'],
    ['NOT_OBSERVED', 'NOT_RUN', 'NOT_USING_CLASSROOM_DNS'],
    ['NOT_FILTERED', 'UNREACHABLE', 'NOT_BLOCKED'],
    ['NOT_FILTERED', 'TIMED_OUT', 'NOT_BLOCKED'],
    ['FILTERED_NOT_OWNED', 'UNREACHABLE', 'NOT_ATTRIBUTED'],
    ['AMBIGUOUS', 'TIMED_OUT', 'NOT_ATTRIBUTED'],
    ['UNAVAILABLE', 'UNREACHABLE', 'INCONCLUSIVE'],
    ['NOT_CHECKED', 'UNREACHABLE', 'INCONCLUSIVE'],
  ] as const)(
    'AdGuard %s with client %s is %s',
    (adguardObserved, clientReported, expected) => {
      expect(
        classifyAffectedClient({
          leaseChanged: false,
          adguardObserved,
          clientReported,
        }),
      ).toBe(expected);
    },
  );

  it.each(['UNREACHABLE', 'REACHABLE'] as const)(
    'is inconclusive once the lease changed, even when the client reports %s',
    (clientReported) => {
      expect(
        classifyAffectedClient({
          leaseChanged: true,
          adguardObserved: 'NOT_CHECKED',
          clientReported,
        }),
      ).toBe('INCONCLUSIVE');
    },
  );

  it('never passes on a client report alone', () => {
    const observations = [
      'FILTERED_NOT_OWNED',
      'AMBIGUOUS',
      'NOT_FILTERED',
      'NOT_OBSERVED',
      'UNAVAILABLE',
      'NOT_CHECKED',
    ] as const;
    const reports = [
      'UNREACHABLE',
      'TIMED_OUT',
      'REACHABLE',
      'NOT_RUN',
    ] as const;
    for (const adguardObserved of observations) {
      for (const clientReported of reports) {
        expect(
          classifyAffectedClient({
            leaseChanged: false,
            adguardObserved,
            clientReported,
          }),
        ).not.toBe('CONFIRMED_BLOCKED');
      }
    }
  });
});
