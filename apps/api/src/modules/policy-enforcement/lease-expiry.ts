import { ACTIVE_POLICY_LEASE_STATES } from './policy-lease.service';

/**
 * Whether an active lease has passed its `expiresAt`. Derived on read, never
 * stored: expiry alone never restores or releases anything, and an open
 * classroom keeps its restrictions until it ends (D04, D11).
 */
export function isLeaseExpired(
  lease: { leaseState: string; expiresAt: Date } | null | undefined,
  now: Date = new Date(),
): boolean {
  return Boolean(
    lease &&
    (ACTIVE_POLICY_LEASE_STATES as readonly string[]).includes(
      lease.leaseState,
    ) &&
    lease.expiresAt.getTime() <= now.getTime(),
  );
}
