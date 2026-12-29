import type {
  AffectedClientProbeOutcome,
  PolicyProbeRequestNotice,
} from '@classroomcast/shared';
import { issuePolicyProbeApi, reportPolicyProbeApi } from './guest-api';

/** Only the server's one-time probe hostname is ever fetched. */
function isProbeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.pathname === '/' &&
      !url.search &&
      !url.username &&
      /^ccp-[a-z2-7]{26}\./.test(url.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Opens the one-time probe address the way a page would. The request is
 * opaque (`no-cors`), sends no cookies and never navigates. A browser cannot
 * tell a DNS block from other network errors, so the server decides what the
 * outcome means from the AdGuard query log (T16.82).
 */
export async function runPolicyProbe(
  probeUrl: string,
  timeoutMs: number,
): Promise<{ outcome: AffectedClientProbeOutcome; elapsedMs: number }> {
  if (!isProbeUrl(probeUrl)) return { outcome: 'NOT_RUN', elapsedMs: 0 };
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const elapsed = () => Math.max(0, Math.min(60_000, Date.now() - started));
  try {
    await fetch(probeUrl, {
      mode: 'no-cors',
      credentials: 'omit',
      cache: 'no-store',
      // A cross-origin `no-cors` fetch must follow redirects. Any other mode is
      // a network error before the DNS lookup, so AdGuard never sees the probe.
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    return { outcome: 'REACHABLE', elapsedMs: elapsed() };
  } catch {
    return {
      outcome: controller.signal.aborted ? 'TIMED_OUT' : 'UNREACHABLE',
      elapsedMs: elapsed(),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Handles a teacher's probe request: get a challenge, probe, report. Every
 * failure is silent; the student sees nothing and nothing is retried.
 */
export async function handlePolicyProbeRequest(
  notice: PolicyProbeRequestNotice,
): Promise<void> {
  const challenge = await issuePolicyProbeApi(notice.classroomSessionId, {
    roundId: notice.roundId,
  });
  if (!challenge) return;
  let result: { outcome: AffectedClientProbeOutcome; elapsedMs: number };
  try {
    result = await runPolicyProbe(challenge.probeUrl, challenge.timeoutMs);
  } catch {
    result = { outcome: 'NOT_RUN', elapsedMs: 0 };
  }
  await reportPolicyProbeApi(notice.classroomSessionId, challenge.probeId, {
    clientOutcome: result.outcome,
    elapsedMs: result.elapsedMs,
  });
}
