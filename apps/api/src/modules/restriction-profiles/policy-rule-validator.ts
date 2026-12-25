import type {
  PolicyDefaultMode,
  PolicyProfileRuleContent,
  PolicyRuleValidationIssue,
} from '@classroomcast/shared';

const MAX_DOMAIN_LENGTH = 253;
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_PATTERN = /^(?:[a-z]{2,63}|xn--[a-z0-9]{2,59})$/;
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const DISALLOWED_CHARS_PATTERN = /[\s/?#:@\\*|^!]/;

/**
 * Local/LAN hosts and DNS suffixes required by ClassroomCast, LiveKit, auth,
 * and portable classroom routers (BR13, T16.64).
 */
export const RESERVED_LOCAL_HOSTS: readonly string[] = [
  'localhost',
  'localdomain',
  'ip6-localhost',
  'ip6-loopback',
];

export const RESERVED_LOCAL_SUFFIXES: readonly string[] = [
  '.localhost',
  '.local',
  '.lan',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.arpa',
];

export interface PolicyRuleValidationResult {
  ok: true;
  content: PolicyProfileRuleContent;
}

export interface PolicyRuleValidationFailure {
  ok: false;
  issues: PolicyRuleValidationIssue[];
}

export type ValidatePolicyRulesOutcome =
  PolicyRuleValidationResult | PolicyRuleValidationFailure;

/**
 * Extracts normalized non-IP hostnames from configured ClassroomCast / LiveKit
 * URLs and optional comma-separated protected domains so policy rules can never
 * block required local endpoints (T16.64, BR13).
 */
export function extractProtectedHosts(sources: {
  webOrigin?: string;
  livekitUrl?: string;
  extraProtectedDomains?: string;
}): string[] {
  const hosts = new Set<string>();

  for (const rawUrl of [sources.webOrigin, sources.livekitUrl]) {
    const trimmed = rawUrl?.trim();
    if (!trimmed) continue;
    try {
      const hostname = new URL(trimmed).hostname
        .toLowerCase()
        .replace(/\.$/, '');
      if (hostname && !IPV4_PATTERN.test(hostname) && !hostname.includes(':')) {
        hosts.add(hostname);
      }
    } catch {
      // Ignore malformed env values here; env validation handles startup errors.
    }
  }

  if (sources.extraProtectedDomains) {
    for (const entry of sources.extraProtectedDomains.split(',')) {
      const normalized = entry.trim().toLowerCase().replace(/\.$/, '');
      if (
        normalized &&
        !IPV4_PATTERN.test(normalized) &&
        !normalized.includes(':')
      ) {
        hosts.add(normalized);
      }
    }
  }

  return [...hosts].sort();
}

function isSubdomainOrSame(candidate: string, parent: string): boolean {
  return candidate === parent || candidate.endsWith(`.${parent}`);
}

/**
 * Returns a human-readable reason if blocking `normalizedDomain` would disrupt
 * a reserved local/LAN path or configured ClassroomCast/LiveKit host (T16.64).
 */
export function findProtectedLocalPathReason(
  normalizedDomain: string,
  protectedHosts: readonly string[],
): string | null {
  if (RESERVED_LOCAL_HOSTS.includes(normalizedDomain)) {
    return `Domain "${normalizedDomain}" is a protected local host and cannot be blocked`;
  }

  for (const suffix of RESERVED_LOCAL_SUFFIXES) {
    if (normalizedDomain.endsWith(suffix)) {
      return `Domain "${normalizedDomain}" uses protected local suffix "${suffix}" and cannot be blocked`;
    }
  }

  for (const host of protectedHosts) {
    if (
      isSubdomainOrSame(normalizedDomain, host) ||
      isSubdomainOrSame(host, normalizedDomain)
    ) {
      return `Domain "${normalizedDomain}" conflicts with protected local service host "${host}" and cannot be blocked`;
    }
  }

  return null;
}

/**
 * Normalizes and validates a single domain entry (T16.61).
 * Trims whitespace, lowercases, and strips a single trailing FQDN dot.
 */
export function normalizeDomainEntry(raw: string):
  | { ok: true; domain: string }
  | {
      ok: false;
      code: 'INVALID_DOMAIN' | 'PROTECTED_LOCAL_PATH';
      normalized?: string;
      message: string;
    } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: 'Domain entry must not be blank',
    };
  }

  if (trimmed.includes('://') || DISALLOWED_CHARS_PATTERN.test(trimmed)) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: `Domain "${trimmed}" must be a plain hostname without protocol, path, port, wildcard, or filter syntax`,
    };
  }

  const lower = trimmed.toLowerCase();
  const normalized = lower.endsWith('.') ? lower.slice(0, -1) : lower;

  if (
    !normalized ||
    normalized.startsWith('.') ||
    normalized.endsWith('.') ||
    normalized.includes('..')
  ) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: `Domain "${trimmed}" has invalid dot placement`,
    };
  }

  if (IPV4_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: `Domain "${trimmed}" must be a domain name, not an IP address`,
    };
  }

  if (normalized.length > MAX_DOMAIN_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: `Domain "${trimmed}" exceeds maximum length of ${MAX_DOMAIN_LENGTH} characters`,
    };
  }

  // Catch single-label reserved local hosts (e.g. "localhost") explicitly so
  // editors get a clear protected-local-path explanation.
  if (RESERVED_LOCAL_HOSTS.includes(normalized)) {
    return {
      ok: false,
      code: 'PROTECTED_LOCAL_PATH',
      normalized,
      message: `Domain "${normalized}" is a protected local host and cannot be blocked`,
    };
  }

  const labels = normalized.split('.');
  if (labels.length < 2) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: `Domain "${trimmed}" must include a valid top-level domain (for example, example.com)`,
    };
  }

  for (const label of labels) {
    if (!LABEL_PATTERN.test(label)) {
      return {
        ok: false,
        code: 'INVALID_DOMAIN',
        message: `Domain "${trimmed}" contains an invalid hostname label "${label}"`,
      };
    }
  }

  const tld = labels[labels.length - 1];
  if (!TLD_PATTERN.test(tld)) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: `Domain "${trimmed}" must end with a valid top-level domain`,
    };
  }

  return { ok: true, domain: normalized };
}

/**
 * Validates and normalizes restriction profile rules across syntax (T16.61),
 * protected local paths (T16.64), and rule conflicts (T16.62).
 *
 * TODO(D07): precedence semantics (blocking a parent domain while allowing a
 * narrower subdomain exception is permitted; exact duplicates across block and
 * allow, or blocking a child of an allowed parent, are rejected) remain subject
 * to final D07 confirmation.
 */
export function validatePolicyRules(params: {
  defaultMode: PolicyDefaultMode;
  blockedDomains: readonly string[];
  allowedDomains: readonly string[];
  protectedHosts?: readonly string[];
}): ValidatePolicyRulesOutcome {
  const issues: PolicyRuleValidationIssue[] = [];
  const protectedHosts = params.protectedHosts ?? [];

  const normalizedBlocked = new Set<string>();
  const normalizedAllowed = new Set<string>();

  for (const raw of params.blockedDomains) {
    const parsed = normalizeDomainEntry(raw);
    if (!parsed.ok) {
      issues.push({
        code: parsed.code,
        field: 'blockedDomains',
        value: raw,
        ...(parsed.normalized ? { normalizedValue: parsed.normalized } : {}),
        message: parsed.message,
      });
      continue;
    }

    const protectedReason = findProtectedLocalPathReason(
      parsed.domain,
      protectedHosts,
    );
    if (protectedReason) {
      issues.push({
        code: 'PROTECTED_LOCAL_PATH',
        field: 'blockedDomains',
        value: raw,
        normalizedValue: parsed.domain,
        message: protectedReason,
      });
      continue;
    }

    normalizedBlocked.add(parsed.domain);
  }

  for (const raw of params.allowedDomains) {
    const parsed = normalizeDomainEntry(raw);
    if (!parsed.ok) {
      // Single-label local hosts (like "localhost") are still not valid
      // external exception domains when placed in allowedDomains.
      issues.push({
        code: 'INVALID_DOMAIN',
        field: 'allowedDomains',
        value: raw,
        message:
          parsed.code === 'PROTECTED_LOCAL_PATH'
            ? `Domain "${raw.trim()}" is already a protected local host and does not need an exception rule`
            : parsed.message,
      });
      continue;
    }

    normalizedAllowed.add(parsed.domain);
  }

  // T16.62: Detect contradictory rules between blockedDomains and allowedDomains.
  for (const blocked of normalizedBlocked) {
    if (normalizedAllowed.has(blocked)) {
      issues.push({
        code: 'CONFLICTING_RULE',
        field: 'blockedDomains',
        value: blocked,
        normalizedValue: blocked,
        message: `Domain "${blocked}" cannot be both blocked and allowed`,
      });
      continue;
    }

    for (const allowed of normalizedAllowed) {
      if (blocked.endsWith(`.${allowed}`)) {
        issues.push({
          code: 'CONFLICTING_RULE',
          field: 'blockedDomains',
          value: blocked,
          normalizedValue: blocked,
          message: `Blocking "${blocked}" conflicts with allowing broader domain "${allowed}"`,
        });
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    content: {
      defaultMode: params.defaultMode,
      blockedDomains: [...normalizedBlocked].sort(),
      allowedDomains: [...normalizedAllowed].sort(),
    },
  };
}
