import {
  extractProtectedHosts,
  normalizeDomainEntry,
  validatePolicyRules,
} from './policy-rule-validator';

describe('PolicyRuleValidator (T16.61, T16.62, T16.64, T16.71)', () => {
  const protectedHosts = extractProtectedHosts({
    webOrigin: 'https://cast.kit-a.local',
    livekitUrl: 'wss://media.school.edu:7880',
    extraProtectedDomains: 'auth.campus.org',
  });

  describe('normalizeDomainEntry (T16.61)', () => {
    it('normalizes uppercase, whitespace, and a single trailing FQDN dot', () => {
      expect(normalizeDomainEntry('  YouTube.COM.  ')).toEqual({
        ok: true,
        domain: 'youtube.com',
      });
      expect(normalizeDomainEntry('docs.python.org')).toEqual({
        ok: true,
        domain: 'docs.python.org',
      });
      expect(normalizeDomainEntry('sub-1.xn--p1ai')).toEqual({
        ok: true,
        domain: 'sub-1.xn--p1ai',
      });
    });

    it.each([
      ['blank string', '   '],
      ['full URL with protocol', 'https://youtube.com'],
      ['URL with path', 'youtube.com/watch?v=123'],
      ['host with port', 'youtube.com:443'],
      ['wildcard prefix', '*.youtube.com'],
      ['raw AdGuard syntax', '||youtube.com^'],
      ['IPv4 address', '192.168.1.10'],
      ['IPv6 address', '::1'],
      ['single-label hostname', 'intranet'],
      ['leading dot', '.example.com'],
      ['consecutive dots', 'bad..example.com'],
      ['leading hyphen label', '-bad.example.com'],
      ['trailing hyphen label', 'bad-.example.com'],
      ['numeric TLD', 'example.123'],
      ['overlong label', `${'a'.repeat(64)}.com`],
      [
        'overlong domain',
        `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`,
      ],
    ])('rejects invalid domain (%s: %s)', (_label, input) => {
      const result = normalizeDomainEntry(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('INVALID_DOMAIN');
      }
    });
  });

  describe('protected local paths (T16.64)', () => {
    it.each([
      'localhost',
      'app.localhost',
      'cast.kit-a.local',
      'classroomcast.local',
      'router.lan',
      'api.internal',
      'server.home.arpa',
      'media.school.edu',
      'school.edu',
      'sub.media.school.edu',
      'auth.campus.org',
      'campus.org',
    ])(
      'rejects blocking protected local or runtime endpoint domain "%s"',
      (domain) => {
        const result = validatePolicyRules({
          defaultMode: 'ALLOW_ALL',
          blockedDomains: [domain],
          allowedDomains: [],
          protectedHosts,
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.issues).toContainEqual(
            expect.objectContaining({
              code: 'PROTECTED_LOCAL_PATH',
              field: 'blockedDomains',
              value: domain,
            }),
          );
        }
      },
    );
  });

  describe('rule conflicts & precedence (T16.62)', () => {
    it('rejects blocking and allowing the exact same domain (even with different casing)', () => {
      const result = validatePolicyRules({
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['YouTube.com'],
        allowedDomains: ['youtube.com.'],
        protectedHosts,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues).toEqual([
          expect.objectContaining({
            code: 'CONFLICTING_RULE',
            field: 'blockedDomains',
            normalizedValue: 'youtube.com',
          }),
        ]);
      }
    });

    it('rejects blocking a subdomain when its broader parent domain is allowed', () => {
      const result = validatePolicyRules({
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['docs.google.com'],
        allowedDomains: ['google.com'],
        protectedHosts,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues).toEqual([
          expect.objectContaining({
            code: 'CONFLICTING_RULE',
            field: 'blockedDomains',
            normalizedValue: 'docs.google.com',
          }),
        ]);
      }
    });

    it('allows blocking a parent domain while carving out a narrower subdomain exception', () => {
      const result = validatePolicyRules({
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['Google.com', 'facebook.com', 'facebook.com.'],
        allowedDomains: ['docs.google.com', 'scholar.google.com'],
        protectedHosts,
      });

      expect(result).toEqual({
        ok: true,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: ['facebook.com', 'google.com'],
          allowedDomains: ['docs.google.com', 'scholar.google.com'],
        },
      });
    });

    it('supports BLOCK_ALL exam allowlist profiles with valid exceptions', () => {
      const result = validatePolicyRules({
        defaultMode: 'BLOCK_ALL',
        blockedDomains: [],
        allowedDomains: ['developer.mozilla.org', 'docs.python.org'],
        protectedHosts,
      });

      expect(result).toEqual({
        ok: true,
        content: {
          defaultMode: 'BLOCK_ALL',
          blockedDomains: [],
          allowedDomains: ['developer.mozilla.org', 'docs.python.org'],
        },
      });
    });

    it('collects multiple validation issues in a single response', () => {
      const result = validatePolicyRules({
        defaultMode: 'ALLOW_ALL',
        blockedDomains: ['https://bad.url', 'cast.kit-a.local', 'youtube.com'],
        allowedDomains: ['youtube.com', '*.wildcard.com'],
        protectedHosts,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        const codes = result.issues.map((i) => i.code);
        expect(codes).toContain('INVALID_DOMAIN');
        expect(codes).toContain('PROTECTED_LOCAL_PATH');
        expect(codes).toContain('CONFLICTING_RULE');
        expect(result.issues).toHaveLength(4);
      }
    });
  });
});
