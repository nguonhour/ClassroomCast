/** Refusal when a profile cannot be checked behaviourally (D04 item 3). */
export const POLICY_NOT_VERIFIABLE = 'POLICY_NOT_VERIFIABLE';

/**
 * The domain a restricted Start would use for the behavioural DNS check, or
 * `null` when the profile has none and restricted Start must refuse it with
 * `POLICY_NOT_VERIFIABLE` (D04 plan section 6).
 *
 * Usable means an `ALLOW_ALL` profile that blocks at least one domain; the
 * first normalized blocked domain is checked, as APPLY already does. A
 * `BLOCK_ALL` profile, or one that only blocks services or only lists allowed
 * domains, has no domain to prove blocked. TODO(D04 S4): a verification
 * strategy for those profiles is not approved.
 *
 * `compiled` is the adapter's `extractPolicyRules` result for the same content.
 */
export function behaviouralVerificationDomain(
  content: unknown,
  compiled: { blockedDomains: readonly string[] },
): string | null {
  const record =
    content && typeof content === 'object' && !Array.isArray(content)
      ? (content as Record<string, unknown>)
      : {};
  if (record.defaultMode === 'BLOCK_ALL') return null;
  return compiled.blockedDomains[0] ?? null;
}
