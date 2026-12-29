import { AdGuardPolicyAdapter } from '../../adapters/adguard/adguard-policy.adapter';
import { behaviouralVerificationDomain } from './profile-verifiability';

describe('behaviouralVerificationDomain (D04 plan section 6)', () => {
  const adapter = Object.create(
    AdGuardPolicyAdapter.prototype,
  ) as AdGuardPolicyAdapter;
  const domainFor = (content: unknown) =>
    behaviouralVerificationDomain(content, adapter.extractPolicyRules(content));

  it('uses the first normalized blocked domain of an ALLOW_ALL profile', () => {
    expect(
      domainFor({
        defaultMode: 'ALLOW_ALL',
        blockedDomains: [' Distraction.TEST ', 'games.test'],
        allowedDomains: ['school.test'],
      }),
    ).toBe('distraction.test');
  });

  it('treats a profile without a default mode as ALLOW_ALL', () => {
    expect(domainFor({ blockedDomains: ['distraction.test'] })).toBe(
      'distraction.test',
    );
  });

  it.each([
    [
      'a BLOCK_ALL profile',
      {
        defaultMode: 'BLOCK_ALL',
        blockedDomains: ['distraction.test'],
        allowedDomains: ['school.test'],
      },
    ],
    [
      'a services-only profile',
      { defaultMode: 'ALLOW_ALL', blockedDomains: [], blockedServices: ['x'] },
    ],
    [
      'an allowed-domains-only profile',
      {
        defaultMode: 'ALLOW_ALL',
        blockedDomains: [],
        allowedDomains: ['school.test'],
      },
    ],
    ['empty content', {}],
    ['malformed content', ['distraction.test']],
  ])('has no usable domain for %s', (_name, content) => {
    expect(domainFor(content)).toBeNull();
  });
});
