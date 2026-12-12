import { randomBytes } from 'node:crypto';
import {
  hasHighEntropySecret,
  securityConfigurationErrors,
} from './production-security';

describe('production security configuration', () => {
  const secureSecret = () => randomBytes(32).toString('hex');

  it('accepts generated 256-bit secrets and an HTTPS origin', () => {
    expect(
      securityConfigurationErrors({
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://classroom.example.edu',
        STAFF_JWT_SECRET: secureSecret(),
        JOIN_CODE_SECRET: secureSecret(),
        LIVEKIT_API_SECRET: secureSecret(),
      }),
    ).toEqual([]);
  });

  it('rejects placeholders, low-entropy keys, and non-HTTPS production origins', () => {
    const errors = securityConfigurationErrors({
      NODE_ENV: 'production',
      WEB_ORIGIN: 'http://classroom.example.edu',
      STAFF_JWT_SECRET: 'a'.repeat(64),
      JOIN_CODE_SECRET: 'replace-with-a-local-development-secret-32chars',
      LIVEKIT_API_SECRET: secureSecret(),
    });

    expect(errors).toHaveLength(3);
    expect(hasHighEntropySecret('a'.repeat(64))).toBe(false);
  });

  it('does not impose production entropy checks on local test keys', () => {
    expect(
      securityConfigurationErrors({
        NODE_ENV: 'development',
        WEB_ORIGIN: 'http://localhost:5173',
        STAFF_JWT_SECRET: 'development-test-secret',
      }),
    ).toEqual([]);
  });

  it('requires an origin value to be an origin rather than a URL path', () => {
    expect(
      securityConfigurationErrors({
        NODE_ENV: 'development',
        WEB_ORIGIN: 'http://localhost:5173/app',
      }),
    ).toEqual(['WEB_ORIGIN must be an explicit HTTP(S) origin.']);
  });
});
