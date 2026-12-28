import type { ConfigService } from '@nestjs/config';
import { AdGuardClient } from './adguard.client';

describe('AdGuard recovery authentication check', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function client(values: Record<string, string | number> = {}) {
    const config = {
      get: (key: string) =>
        ({
          ADGUARD_BASE_URL: 'http://adguard.invalid',
          ADGUARD_USERNAME: 'operator',
          ADGUARD_PASSWORD: 'example',
          ...values,
        })[key],
    } as unknown as ConfigService;
    return new AdGuardClient(config);
  }

  it('requires the endpoint to reject anonymous access and accept credentials', async () => {
    const fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ running: true })));
    global.fetch = fetchMock;
    await expect(
      client().verifyManagementAuthentication(),
    ).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const anonymousHeaders = fetchMock.mock.calls[0][1]?.headers as Record<
      string,
      string
    >;
    const authenticatedHeaders = fetchMock.mock.calls[1][1]?.headers as Record<
      string,
      string
    >;
    expect(anonymousHeaders.Authorization).toBeUndefined();
    expect(authenticatedHeaders.Authorization).toMatch(/^Basic /);
  });

  it('rejects an endpoint that allows anonymous access', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('{}'));
    await expect(client().verifyManagementAuthentication()).rejects.toThrow(
      'authentication could not be verified',
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects missing credentials without making a request', async () => {
    global.fetch = jest.fn();
    await expect(
      client({ ADGUARD_PASSWORD: '' }).verifyManagementAuthentication(),
    ).rejects.toThrow('requires management credentials');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects credentials the endpoint does not accept', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(client().verifyManagementAuthentication()).rejects.toThrow();
  });

  it('rejects failed anonymous probes', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    await expect(client().verifyManagementAuthentication()).rejects.toThrow(
      'authentication check failed',
    );
  });
});
