import { ConfigService } from '@nestjs/config';
import { JoinCodeService } from './join-code.service';

const SECRET = 'test-join-code-secret-at-least-32-chars';

function createService(
  env: Record<string, string> = { JOIN_CODE_SECRET: SECRET },
): JoinCodeService {
  return new JoinCodeService(new ConfigService(env));
}

describe('JoinCodeService', () => {
  describe('generate', () => {
    it('returns a code shaped like K7Q-42M from the unambiguous alphabet', () => {
      const service = createService();

      for (let i = 0; i < 200; i++) {
        expect(service.generate()).toMatch(
          /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3}$/,
        );
      }
    });

    it('returns a different code on each call', () => {
      const service = createService();
      const codes = new Set(
        Array.from({ length: 1000 }, () => service.generate()),
      );

      // 31^6 possible codes: a repeat in 1000 draws is very unlikely.
      expect(codes.size).toBeGreaterThanOrEqual(998);
    });

    it('uses every character of the alphabet', () => {
      const service = createService();
      const seen = new Set(
        Array.from({ length: 500 }, () => service.generate())
          .join('')
          .replace(/-/g, ''),
      );

      expect([...seen].sort().join('')).toBe('23456789ABCDEFGHJKMNPQRSTUVWXYZ');
    });
  });

  describe('normalize', () => {
    it.each([
      ['K7Q-42M', 'K7Q42M'],
      ['k7q-42m', 'K7Q42M'],
      ['K7Q42M', 'K7Q42M'],
      ['  k7q 42m ', 'K7Q42M'],
      ['k7q_42-m', 'K7Q42M'],
    ])('accepts %p as %p', (input, expected) => {
      expect(createService().normalize(input)).toBe(expected);
    });

    it.each([
      ['', 'empty'],
      ['K7Q-42', 'too short'],
      ['K7Q-42MM', 'too long'],
      ['K7Q-40M', 'contains 0'],
      ['K7O-42M', 'contains O'],
      ['K7Q-I2M', 'contains I'],
      ['K7Q-12M', 'contains 1'],
      ['K7L-42M', 'contains L'],
      ['K7Q-42É', 'non-ASCII letter'],
    ])('rejects %p (%s)', (input) => {
      expect(createService().normalize(input)).toBeNull();
    });

    it('accepts every generated code', () => {
      const service = createService();

      for (let i = 0; i < 100; i++) {
        const code = service.generate();
        expect(service.normalize(code)).toBe(code.replace('-', ''));
      }
    });
  });

  describe('hash', () => {
    it('gives the same verifier for every way of typing one code', () => {
      const service = createService();
      const expected = service.hash('K7Q-42M');

      expect(service.hash('k7q42m')).toBe(expected);
      expect(service.hash(' k7q 42m ')).toBe(expected);
    });

    it('gives different verifiers for different codes', () => {
      const service = createService();

      expect(service.hash('K7Q-42M')).not.toBe(service.hash('K7Q-42N'));
    });

    it('depends on the server secret', () => {
      const other = createService({
        JOIN_CODE_SECRET: 'another-join-code-secret-32-chars-long',
      });

      expect(createService().hash('K7Q-42M')).not.toBe(other.hash('K7Q-42M'));
    });

    it('returns a 64-character hex verifier that does not contain the code', () => {
      const verifier = createService().hash('K7Q-42M');

      expect(verifier).toMatch(/^[0-9a-f]{64}$/);
      expect(verifier?.toUpperCase()).not.toContain('K7Q42M');
    });

    it('returns null for input that is not a valid code', () => {
      expect(createService().hash('not a code')).toBeNull();
    });
  });

  describe('issue', () => {
    const now = new Date('2026-12-08T08:00:00.000Z');

    it('gives a new code, its verifier and an expiry 120 minutes from now by default', () => {
      const service = createService();

      const issued = service.issue(now);

      expect(issued.code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
      expect(issued.hash).toBe(service.hash(issued.code));
      expect(issued.expiresAt).toEqual(new Date('2026-12-08T10:00:00.000Z'));
    });

    it('uses the validity period the teacher chose', () => {
      const issued = createService().issue(now, 45);

      expect(issued.expiresAt).toEqual(new Date('2026-12-08T08:45:00.000Z'));
    });

    it('uses JOIN_CODE_VALIDITY_MINUTES as the default when it is configured', () => {
      const service = createService({
        JOIN_CODE_SECRET: SECRET,
        JOIN_CODE_VALIDITY_MINUTES: '90',
      });

      expect(service.issue(now).expiresAt).toEqual(
        new Date('2026-12-08T09:30:00.000Z'),
      );
    });

    it('gives a different code each time', () => {
      const service = createService();

      expect(service.issue(now).code).not.toBe(service.issue(now).code);
    });

    it.each([0, -5, 1.5, 1441, Number.NaN])(
      'rejects a validity period of %p minutes',
      (minutes) => {
        expect(() => createService().issue(now, minutes)).toThrow(RangeError);
      },
    );

    it('accepts the limits of 1 and 1440 minutes', () => {
      const service = createService();

      expect(service.issue(now, 1).expiresAt).toEqual(
        new Date('2026-12-08T08:01:00.000Z'),
      );
      expect(service.issue(now, 1440).expiresAt).toEqual(
        new Date('2026-12-09T08:00:00.000Z'),
      );
    });
  });

  describe('configuration', () => {
    it('refuses a JOIN_CODE_VALIDITY_MINUTES outside 1 to 1440', () => {
      expect(() =>
        createService({
          JOIN_CODE_SECRET: SECRET,
          JOIN_CODE_VALIDITY_MINUTES: '0',
        }),
      ).toThrow(/JOIN_CODE_VALIDITY_MINUTES/);
    });

    it('refuses to start without JOIN_CODE_SECRET', () => {
      expect(() => createService({})).toThrow(/JOIN_CODE_SECRET/);
    });

    it('refuses a JOIN_CODE_SECRET shorter than 32 characters', () => {
      expect(() => createService({ JOIN_CODE_SECRET: 'too-short' })).toThrow(
        /JOIN_CODE_SECRET/,
      );
    });
  });
});
