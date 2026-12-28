import type { ConfigService } from '@nestjs/config';
import {
  AdGuardApiError,
  AdGuardClient,
  AdGuardUnavailableError,
} from './adguard.client';

const PASSWORD = 'pw-must-never-appear';
const CLIENT_IP = '192.0.2.51';

describe('AdGuardClient read-only DNS methods (T16.82)', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock<ReturnType<typeof fetch>, Parameters<typeof fetch>>;

  beforeEach(() => {
    fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
    global.fetch = fetchMock;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function client() {
    const config = {
      get: (key: string) =>
        ({
          ADGUARD_BASE_URL: 'http://adguard.invalid/',
          ADGUARD_USERNAME: 'operator',
          ADGUARD_PASSWORD: PASSWORD,
          ADGUARD_TIMEOUT_MS: 1234,
        })[key],
    } as unknown as ConfigService;
    return new AdGuardClient(config);
  }

  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  function lastRequest() {
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    return {
      url: new URL(url instanceof Request ? url.url : url),
      init: init as RequestInit & { headers: Record<string, string> },
    };
  }

  describe('getDnsInfo', () => {
    it('returns only the blocking configuration', async () => {
      fetchMock.mockReturnValueOnce(
        json({
          upstream_dns: ['https://dns.example/dns-query'],
          bootstrap_dns: ['9.9.9.9'],
          blocking_mode: 'custom_ip',
          blocking_ipv4: '198.51.100.53',
          blocking_ipv6: '::53',
          protection_enabled: true,
          ratelimit: 20,
        }),
      );
      const info = await client().getDnsInfo();
      expect(info).toEqual({
        blockingMode: 'custom_ip',
        blockingIpv4: '198.51.100.53',
        blockingIpv6: '::53',
        protectionEnabled: true,
      });
      const { url, init } = lastRequest();
      expect(url.pathname).toBe('/control/dns_info');
      expect(init.method).toBe('GET');
      expect(init.headers.Authorization).toMatch(/^Basic /);
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('tolerates missing fields', async () => {
      fetchMock.mockReturnValueOnce(json({}));
      expect(await client().getDnsInfo()).toEqual({
        blockingMode: '',
        blockingIpv4: '',
        blockingIpv6: '',
        protectionEnabled: false,
      });
    });

    it('rejects an authentication failure without leaking credentials', async () => {
      fetchMock.mockReturnValueOnce(
        Promise.resolve(new Response('Unauthorized', { status: 401 })),
      );
      const error = await client()
        .getDnsInfo()
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AdGuardApiError);
      expect((error as AdGuardApiError).statusCode).toBe(401);
      expect(String((error as Error).message)).not.toContain(PASSWORD);
      expect(String((error as Error).message)).not.toContain('Basic ');
    });

    it('maps a timeout to AdGuardUnavailableError', async () => {
      fetchMock.mockRejectedValueOnce(
        new DOMException(
          'The operation was aborted due to timeout',
          'TimeoutError',
        ),
      );
      await expect(client().getDnsInfo()).rejects.toBeInstanceOf(
        AdGuardUnavailableError,
      );
    });
  });

  describe('getRewrites', () => {
    it('supports the v1.x shape with enabled and older shapes without it', async () => {
      fetchMock.mockReturnValueOnce(
        json([
          {
            domain: 'classroomcast.test',
            answer: '192.0.2.9',
            enabled: true,
          },
          { domain: '*.lab.test', answer: '198.51.100.1', enabled: false },
          { domain: 'legacy.test', answer: 'A' },
          { domain: 42, answer: '198.51.100.2' },
          'garbage',
        ]),
      );
      expect(await client().getRewrites()).toEqual([
        { domain: 'classroomcast.test', answer: '192.0.2.9', enabled: true },
        { domain: '*.lab.test', answer: '198.51.100.1', enabled: false },
        { domain: 'legacy.test', answer: 'A', enabled: true },
      ]);
      expect(lastRequest().url.pathname).toBe('/control/rewrite/list');
    });

    it('returns [] for a non-array payload', async () => {
      fetchMock.mockReturnValueOnce(json({ unexpected: true }));
      expect(await client().getRewrites()).toEqual([]);
    });

    it('rejects an authentication failure', async () => {
      fetchMock.mockReturnValueOnce(
        Promise.resolve(new Response('', { status: 403 })),
      );
      await expect(client().getRewrites()).rejects.toMatchObject({
        statusCode: 403,
      });
    });
  });

  describe('queryLog', () => {
    const rawEntry = {
      answer: [{ type: 'A', value: '0.0.0.0', ttl: 10 }],
      original_answer: [{ type: 'A', value: '93.184.216.34', ttl: 300 }],
      answer_dnssec: false,
      cached: false,
      client: CLIENT_IP,
      client_info: { name: 'Student iPhone', whois: { country: 'KH' } },
      client_proto: '',
      elapsedMs: '0.5',
      question: { class: 'IN', name: 'Example.COM.', type: 'A' },
      reason: 'FilteredBlackList',
      rules: [{ filter_list_id: 0, text: '||example.com^' }],
      status: 'NOERROR',
      time: '2026-12-28T12:07:24.98+07:00',
      upstream: 'https://dns.example/dns-query',
    };

    it('returns the minimized shape only', async () => {
      fetchMock.mockReturnValueOnce(
        json({ data: [rawEntry], oldest: '2026-12-28T12:07:24.98+07:00' }),
      );
      const page = await client().queryLog({ search: 'example.com' });
      expect(page).toEqual({
        entries: [
          {
            time: '2026-12-28T12:07:24.98+07:00',
            questionName: 'example.com',
            questionType: 'A',
            reason: 'FilteredBlackList',
            status: 'NOERROR',
            ruleTexts: ['||example.com^'],
            customRuleTexts: ['||example.com^'],
            clientMatched: null,
          },
        ],
        oldest: '2026-12-28T12:07:24.98+07:00',
      });
      const serialized = JSON.stringify(page);
      for (const forbidden of [
        CLIENT_IP,
        'Student iPhone',
        'KH',
        'dns.example',
        '93.184.216.34',
        '0.0.0.0',
        'client_info',
        'upstream',
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });

    it('filters by client in-process and returns only clientMatched', async () => {
      fetchMock.mockReturnValueOnce(
        json({
          data: [rawEntry, { ...rawEntry, client: '192.0.2.77' }],
        }),
      );
      const page = await client().queryLog({
        search: 'example.com',
        client: CLIENT_IP,
      });
      expect(page.entries.map((e) => e.clientMatched)).toEqual([true, false]);
      expect(JSON.stringify(page)).not.toContain(CLIENT_IP);
      expect(lastRequest().url.searchParams.has('client')).toBe(false);
      expect(lastRequest().url.toString()).not.toContain(CLIENT_IP);
    });

    it('sends search, response_status, older_than and caps limit at 100', async () => {
      fetchMock.mockReturnValueOnce(json({ data: [] }));
      await client().queryLog({
        search: 'example.com',
        limit: 5000,
        responseStatus: 'blocked',
        olderThan: '2026-12-28T00:00:00Z',
      });
      const { url } = lastRequest();
      expect(url.pathname).toBe('/control/querylog');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        search: 'example.com',
        limit: '100',
        response_status: 'blocked',
        older_than: '2026-12-28T00:00:00Z',
      });
    });

    it.each([
      [undefined, '20'],
      [0, '1'],
      [-5, '1'],
      [7.9, '7'],
      [Number.NaN, '20'],
    ])('normalizes limit %p to %s', async (limit, expected) => {
      fetchMock.mockReturnValueOnce(json({ data: [] }));
      await client().queryLog({ limit });
      expect(lastRequest().url.searchParams.get('limit')).toBe(expected);
    });

    it('handles missing answers, rules, question and unknown reasons safely', async () => {
      fetchMock.mockReturnValueOnce(
        json({
          data: [
            { reason: 'SomeFutureReason', status: 'NOERROR' },
            { reason: '<script>alert(1)</script>', question: {} },
            { reason: 42, rule: '||legacy.test^', question: { name: 7 } },
            null,
          ],
        }),
      );
      const page = await client().queryLog();
      expect(page.oldest).toBeNull();
      expect(page.entries).toEqual([
        {
          time: null,
          questionName: null,
          questionType: null,
          reason: 'SomeFutureReason',
          status: 'NOERROR',
          ruleTexts: [],
          customRuleTexts: [],
          clientMatched: null,
        },
        {
          time: null,
          questionName: null,
          questionType: null,
          reason: 'Unknown',
          status: null,
          ruleTexts: [],
          customRuleTexts: [],
          clientMatched: null,
        },
        {
          time: null,
          questionName: null,
          questionType: null,
          reason: 'Unknown',
          status: null,
          ruleTexts: ['||legacy.test^'],
          customRuleTexts: [],
          clientMatched: null,
        },
        {
          time: null,
          questionName: null,
          questionType: null,
          reason: 'Unknown',
          status: null,
          ruleTexts: [],
          customRuleTexts: [],
          clientMatched: null,
        },
      ]);
    });

    it('separates custom user rules from filter-list rules', async () => {
      fetchMock.mockReturnValueOnce(
        json({
          data: [
            {
              ...rawEntry,
              rules: [
                { filter_list_id: 0, text: '||example.com^' },
                { filter_list_id: 3, text: '||example.com^$important' },
                { filter_list_id: '0', text: '||string-id.test^' },
                { text: '||no-id.test^' },
              ],
            },
            {
              ...rawEntry,
              rules: undefined,
              rule: '||legacy.test^',
              filterId: 0,
            },
            {
              ...rawEntry,
              rules: undefined,
              rule: '||legacy.test^',
              filterId: 2,
            },
          ],
        }),
      );
      const { entries } = await client().queryLog();
      expect(entries.map((e) => [e.ruleTexts, e.customRuleTexts])).toEqual([
        [
          [
            '||example.com^',
            '||example.com^$important',
            '||string-id.test^',
            '||no-id.test^',
          ],
          ['||example.com^'],
        ],
        [['||legacy.test^'], ['||legacy.test^']],
        [['||legacy.test^'], []],
      ]);
    });

    it('returns no entries for a malformed payload', async () => {
      fetchMock.mockReturnValueOnce(json({ data: 'nope' }));
      expect(await client().queryLog()).toEqual({ entries: [], oldest: null });
    });

    it('rejects an authentication failure without leaking the search term or credentials', async () => {
      fetchMock.mockReturnValueOnce(
        Promise.resolve(new Response('Unauthorized', { status: 401 })),
      );
      const error = await client()
        .queryLog({ search: 'private-browsing.test', client: CLIENT_IP })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AdGuardApiError);
      const apiError = error as AdGuardApiError;
      expect(apiError.statusCode).toBe(401);
      expect(apiError.endpoint).toBe('/control/querylog');
      for (const forbidden of ['private-browsing.test', CLIENT_IP, PASSWORD]) {
        expect(apiError.message).not.toContain(forbidden);
      }
    });

    it('maps a timeout to AdGuardUnavailableError without the search term', async () => {
      fetchMock.mockRejectedValueOnce(new Error('timeout'));
      const error = await client()
        .queryLog({ search: 'private-browsing.test' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AdGuardUnavailableError);
      expect((error as Error).message).not.toContain('private-browsing.test');
    });
  });
});
