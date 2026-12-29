import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handlePolicyProbeRequest, runPolicyProbe } from './policy-probe';

// The API calls need a base URL; do not depend on a local apps/web/.env.
vi.mock('@/shared/config/env', () => ({
  apiUrl: 'http://localhost:4000/api',
}));

const PROBE_URL = 'https://ccp-abcdefghijklmnopqrstuvwxyz.example.com/';
const CLASS_ID = '11111111-1111-4111-8111-111111111111';
const ROUND_ID = '22222222-2222-4222-8222-222222222222';
const PROBE_ID = '33333333-3333-4333-8333-333333333333';

function url(input: Parameters<typeof fetch>[0]) {
  return typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

describe('affected-client policy probe (T16.82)', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens the probe address without cookies, CORS or navigation', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(runPolicyProbe(PROBE_URL, 5000)).resolves.toMatchObject({
      outcome: 'REACHABLE',
    });
    const init = fetchMock.mock.calls[0][1];
    expect(fetchMock.mock.calls[0][0]).toBe(PROBE_URL);
    expect(init).toMatchObject({
      mode: 'no-cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
    });
  });

  // Regression: browsers reject a cross-origin `no-cors` fetch whose redirect
  // mode is not `follow` before any DNS lookup, so the probe never reached
  // AdGuard and every device was reported as not using the classroom DNS.
  it('uses a fetch mode browsers send to the network', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await runPolicyProbe(PROBE_URL, 5000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0][1] ?? {};
    expect(init.mode).toBe('no-cors');
    expect(init.redirect ?? 'follow').toBe('follow');
  });

  it('reports a network failure as unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(runPolicyProbe(PROBE_URL, 5000)).resolves.toMatchObject({
      outcome: 'UNREACHABLE',
    });
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    const pending = runPolicyProbe(PROBE_URL, 5000);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toEqual({
      outcome: 'TIMED_OUT',
      elapsedMs: 5000,
    });
  });

  it.each([
    'http://ccp-abcdefghijklmnopqrstuvwxyz.example.com/',
    'https://example.com/',
    'https://ccp-abcdefghijklmnopqrstuvwxyz.example.com/path',
    'not a url',
  ])('does not fetch an unexpected address %s', async (address) => {
    await expect(runPolicyProbe(address, 5000)).resolves.toEqual({
      outcome: 'NOT_RUN',
      elapsedMs: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks for a challenge, probes and reports the outcome', async () => {
    fetchMock.mockImplementation(async (input) => {
      const target = url(input);
      if (target.endsWith('/policy-probes')) {
        return Response.json(
          {
            probeId: PROBE_ID,
            probeUrl: PROBE_URL,
            expiresAt: new Date().toISOString(),
            timeoutMs: 5000,
          },
          { status: 201 },
        );
      }
      if (target === PROBE_URL) throw new TypeError('Failed to fetch');
      return Response.json({ recorded: true }, { status: 202 });
    });

    await handlePolicyProbeRequest({
      classroomSessionId: CLASS_ID,
      roundId: ROUND_ID,
      expiresAt: new Date().toISOString(),
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [issue, , result] = fetchMock.mock.calls;
    expect(url(issue[0])).toMatch(`/sessions/${CLASS_ID}/policy-probes`);
    expect(JSON.parse(String(issue[1]?.body))).toEqual({ roundId: ROUND_ID });
    expect(issue[1]?.credentials).toBe('include');
    expect(url(result[0])).toMatch(
      `/sessions/${CLASS_ID}/policy-probes/${PROBE_ID}/result`,
    );
    expect(JSON.parse(String(result[1]?.body))).toMatchObject({
      clientOutcome: 'UNREACHABLE',
    });
  });

  it('stays silent when the device was not selected', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ code: 'PROBE_NOT_FOUND' }, { status: 404 }),
    );
    await expect(
      handlePolicyProbeRequest({
        classroomSessionId: CLASS_ID,
        roundId: ROUND_ID,
        expiresAt: new Date().toISOString(),
      }),
    ).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
