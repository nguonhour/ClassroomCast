import { ConfigService } from '@nestjs/config';
import {
  DnsVerificationService,
  type DnsResolverExecutor,
} from './dns-verification.service';

describe('DnsVerificationService (T16.83, T16.84)', () => {
  const config = new ConfigService({
    ADGUARD_DNS_HOST: '192.168.50.10',
    ADGUARD_DNS_PORT: 53,
    ADGUARD_TIMEOUT_MS: 2000,
  });

  it('confirms a blocked domain when AdGuard returns 0.0.0.0 or NXDOMAIN', async () => {
    const executor: DnsResolverExecutor = {
      resolveA: jest
        .fn()
        .mockResolvedValueOnce({ answers: ['0.0.0.0'] })
        .mockResolvedValueOnce({ answers: [], errorCode: 'ENOTFOUND' }),
    };
    const verifier = new DnsVerificationService(config, executor);

    const nullIp = await verifier.verifyBlockedDomain('distraction.test');
    expect(nullIp.passed).toBe(true);
    expect(nullIp.observed).toBe('BLOCKED');

    const nxdomain = await verifier.verifyBlockedDomain('blocked2.test');
    expect(nxdomain.passed).toBe(true);
    expect(nxdomain.observed).toBe('BLOCKED');
  });

  it('fails blocked-domain verification when an allow rule lets the domain resolve to a real IP', async () => {
    const executor: DnsResolverExecutor = {
      resolveA: jest.fn().mockResolvedValue({ answers: ['93.184.216.34'] }),
    };
    const verifier = new DnsVerificationService(config, executor);

    const result = await verifier.verifyBlockedDomain('distraction.test');
    expect(result.passed).toBe(false);
    expect(result.observed).toBe('ALLOWED');
  });

  it('never treats DNS timeouts or unreachable resolver as proof of blocking', async () => {
    const executor: DnsResolverExecutor = {
      resolveA: jest.fn().mockResolvedValue({
        answers: [],
        errorCode: 'ETIMEOUT',
        errorMessage: 'queryA ETIMEOUT distraction.test',
      }),
    };
    const verifier = new DnsVerificationService(config, executor);

    const result = await verifier.verifyBlockedDomain('distraction.test');
    expect(result.passed).toBe(false);
    expect(result.observed).toBe('ERROR');
  });

  it('confirms an allowed exception resolves to a non-blocking IP and fails if blocked', async () => {
    const executor: DnsResolverExecutor = {
      resolveA: jest
        .fn()
        .mockResolvedValueOnce({ answers: ['192.168.50.25'] })
        .mockResolvedValueOnce({ answers: ['0.0.0.0'] }),
    };
    const verifier = new DnsVerificationService(config, executor);

    const allowed = await verifier.verifyAllowedException('docs.local');
    expect(allowed.passed).toBe(true);
    expect(allowed.observed).toBe('ALLOWED');

    const mistakenlyBlocked =
      await verifier.verifyAllowedException('docs.local');
    expect(mistakenlyBlocked.passed).toBe(false);
    expect(mistakenlyBlocked.observed).toBe('BLOCKED');
  });
});
