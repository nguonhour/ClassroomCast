import { createHmac, randomBytes } from 'node:crypto';
import type { CookieOptions } from 'express';

/**
 * The pending credential (T13.46): a random secret this browser keeps for
 * the classes it asks to join. Only the browser holds it; the database
 * keeps a classroom-scoped digest of it in `participants.identity_reference`,
 * so the same browser has a different, unlinkable reference in each class.
 *
 * TODO(D03): provisional, not approved. Identity strength, how long the
 * credential lives and what happens when the browser clears its data are
 * D03 decisions. A browser without its credential is a new student, so a
 * block or a duplicate check only reaches a browser that kept it.
 */
export const PENDING_COOKIE = 'student_pending';

/** The admitted participant session (T13.47). */
export const SESSION_COOKIE = 'student_session';

/**
 * Both cookies go only to the class routes. No expiry on the pending
 * credential: it lasts until the browser closes (TODO(D02): no request
 * timeout yet).
 */
export const studentCookie: CookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: 'strict',
  path: '/api/sessions',
};

/** 32 random bytes, base64url: 43 characters. */
const CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newCredential(): string {
  return randomBytes(32).toString('base64url');
}

export function isCredential(value: unknown): value is string {
  return typeof value === 'string' && CREDENTIAL_PATTERN.test(value);
}

/**
 * The join request key: a UUID the browser makes before its first join
 * submit and sends again on every retry (`requestKey` in the API design).
 */
const REQUEST_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRequestKey(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_KEY_PATTERN.test(value);
}

/**
 * The pending credential for a browser that sent a request key but no
 * cookie. The same key always gives the same credential, so a retry whose
 * first response and cookie were lost finds the participant the first
 * request saved instead of adding another (T13.49). The key is never
 * stored. `secret` is server-side, so the credential cannot be worked out
 * from the key without asking the server.
 *
 * TODO(D03): provisional, like the credential itself.
 */
export function requestKeyCredential(
  requestKey: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(requestKey.toLowerCase())
    .digest('base64url');
}

/** The value stored as `identity_reference` for this browser in one class. */
export function participantReference(
  credential: string,
  classroomSessionId: string,
): string {
  return createHmac('sha256', credential)
    .update(classroomSessionId)
    .digest('base64url');
}

/** One cookie from a `Cookie` header, or undefined. */
export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return undefined;
}

/** The pending credential sent with a request, if it is well formed. */
export function pendingCredentialFrom(
  cookieHeader: string | undefined,
): string | undefined {
  const value = readCookie(cookieHeader, PENDING_COOKIE);
  return isCredential(value) ? value : undefined;
}
