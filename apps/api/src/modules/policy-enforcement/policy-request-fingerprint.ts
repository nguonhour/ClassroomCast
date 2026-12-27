import { createHash } from 'node:crypto';

/** Hash only the authenticated operation's non-secret, validated parameters. */
export function policyRequestFingerprint(
  action: string,
  actorUserId: string,
  scopeId: string,
  input: object,
): string {
  const parameters = Object.entries(input)
    .filter(([key, value]) => key !== 'operationId' && value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha256')
    .update(JSON.stringify([1, action, actorUserId, scopeId, parameters]))
    .digest('hex');
}
