import { randomUUID } from 'node:crypto';

/**
 * Random identity of this API process, created once at start-up. Recovery
 * records it with each execution so a later fence or supersession can refuse
 * to run in the same process that issued an uncertain AdGuard write. It shows
 * only that a different process serves the request; it proves nothing about
 * AdGuard itself, which is why operator attestations are still required.
 */
export const WORKER_INSTANCE_ID = randomUUID();
