import type { PolicyRuleValidationIssue } from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';

const MAX_DOMAIN_LENGTH = 253;
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_PATTERN = /^(?:[a-z]{2,63}|xn--[a-z0-9]{2,59})$/;
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const DISALLOWED_CHARS_PATTERN = /[\s/?#:@\\*|^!]/;

/**
 * Local/LAN hosts and DNS suffixes required by ClassroomCast, LiveKit, auth,
 * and portable classroom routers (mirrors backend policy-rule-validator.ts,
 * BR13 / T16.64).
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

export type RuleField = 'blockedDomains' | 'allowedDomains';

export type NormalizedDomainOutcome =
  | { ok: true; domain: string }
  | {
      ok: false;
      code: 'BLANK' | 'INVALID_DOMAIN' | 'PROTECTED_LOCAL_PATH';
      normalized?: string;
      message: string;
    };

function isSubdomainOrSame(candidate: string, parent: string): boolean {
  return candidate === parent || candidate.endsWith(`.${parent}`);
}

/** Collects non-IP local hostnames that ClassroomCast is running on right now. */
export function getRuntimeProtectedHosts(): string[] {
  const hosts = new Set<string>();
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const hostname = window.location.hostname.toLowerCase().replace(/\.$/, '');
    if (hostname && !IPV4_PATTERN.test(hostname) && !hostname.includes(':')) {
      hosts.add(hostname);
    }
  }
  return [...hosts].sort();
}

export function isProtectedLocalDomain(
  normalizedDomain: string,
  protectedHosts: readonly string[] = [],
): boolean {
  if (RESERVED_LOCAL_HOSTS.includes(normalizedDomain)) return true;
  if (
    RESERVED_LOCAL_SUFFIXES.some((suffix) => normalizedDomain.endsWith(suffix))
  ) {
    return true;
  }
  return protectedHosts.some(
    (host) =>
      isSubdomainOrSame(normalizedDomain, host) ||
      isSubdomainOrSame(host, normalizedDomain),
  );
}

/**
 * Normalizes and validates one domain entry (T16.67, T16.68, T16.69).
 * Matches backend syntax rules in `policy-rule-validator.ts`.
 */
export function normalizeDomainCandidate(raw: string): NormalizedDomainOutcome {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'BLANK',
      message: en.restrictions.editor.ruleErrors.blank,
    };
  }

  if (trimmed.includes('://') || DISALLOWED_CHARS_PATTERN.test(trimmed)) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: en.restrictions.editor.ruleErrors.invalidSyntax,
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
      message: en.restrictions.editor.ruleErrors.invalidDots,
    };
  }

  if (IPV4_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: en.restrictions.editor.ruleErrors.invalidSyntax,
    };
  }

  if (normalized.length > MAX_DOMAIN_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: en.restrictions.editor.ruleErrors.tooLong,
    };
  }

  if (RESERVED_LOCAL_HOSTS.includes(normalized)) {
    return {
      ok: false,
      code: 'PROTECTED_LOCAL_PATH',
      normalized,
      message: en.restrictions.editor.ruleErrors.protectedLocal,
    };
  }

  const labels = normalized.split('.');
  if (labels.length < 2) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: en.restrictions.editor.ruleErrors.invalidTld,
    };
  }

  for (const label of labels) {
    if (!LABEL_PATTERN.test(label)) {
      return {
        ok: false,
        code: 'INVALID_DOMAIN',
        message: en.restrictions.editor.ruleErrors.invalidSyntax,
      };
    }
  }

  const tld = labels[labels.length - 1];
  if (!TLD_PATTERN.test(tld)) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      message: en.restrictions.editor.ruleErrors.invalidTld,
    };
  }

  return { ok: true, domain: normalized };
}

export type ValidateRuleAdditionOutcome =
  { ok: true; domain: string } | { ok: false; message: string };

/**
 * Validates adding a single domain to either `blockedDomains` or `allowedDomains`.
 * TODO(D07): precedence checks mirror backend `policy-rule-validator.ts` (blocking a
 * parent domain while allowing a narrower subdomain is allowed; exact duplicates or
 * blocking a subdomain of an allowed parent are rejected).
 */
export function validateRuleAddition(params: {
  field: RuleField;
  rawValue: string;
  blockedDomains: readonly string[];
  allowedDomains: readonly string[];
  protectedHosts?: readonly string[];
}): ValidateRuleAdditionOutcome {
  const parsed = normalizeDomainCandidate(params.rawValue);
  if (!parsed.ok) {
    if (
      parsed.code === 'PROTECTED_LOCAL_PATH' &&
      params.field === 'allowedDomains'
    ) {
      return {
        ok: false,
        message: en.restrictions.editor.ruleErrors.protectedLocalAllow,
      };
    }
    return { ok: false, message: parsed.message };
  }

  const domain = parsed.domain;
  const protectedHosts = params.protectedHosts ?? getRuntimeProtectedHosts();

  if (
    params.field === 'blockedDomains' &&
    isProtectedLocalDomain(domain, protectedHosts)
  ) {
    return {
      ok: false,
      message: `${domain} — ${en.restrictions.editor.ruleErrors.protectedLocal}`,
    };
  }

  const ownList =
    params.field === 'blockedDomains'
      ? params.blockedDomains
      : params.allowedDomains;
  const otherList =
    params.field === 'blockedDomains'
      ? params.allowedDomains
      : params.blockedDomains;

  if (ownList.includes(domain)) {
    return {
      ok: false,
      message: en.restrictions.editor.ruleErrors.duplicateSameList,
    };
  }

  if (otherList.includes(domain)) {
    return {
      ok: false,
      message: en.restrictions.editor.ruleErrors.conflictExact,
    };
  }

  if (params.field === 'blockedDomains') {
    const broaderAllowed = params.allowedDomains.find((allowed) =>
      domain.endsWith(`.${allowed}`),
    );
    if (broaderAllowed) {
      return {
        ok: false,
        message: `${en.restrictions.editor.ruleErrors.conflictBlockedSubdomainOfAllowed} (${broaderAllowed})`,
      };
    }
  } else {
    const narrowerBlocked = params.blockedDomains.find((blocked) =>
      blocked.endsWith(`.${domain}`),
    );
    if (narrowerBlocked) {
      return {
        ok: false,
        message: `${en.restrictions.editor.ruleErrors.conflictAllowedParentOfBlocked} (${narrowerBlocked})`,
      };
    }
  }

  return { ok: true, domain };
}

/**
 * Indexes backend `PolicyRuleValidationIssue[]` by field and normalized domain
 * so inline validation feedback renders directly next to each affected rule (T16.69).
 */
export function indexValidationIssuesByRule(
  issues: readonly PolicyRuleValidationIssue[],
  field: RuleField,
): { byDomain: Record<string, string>; general: string[] } {
  const byDomain: Record<string, string> = {};
  const general: string[] = [];

  for (const issue of issues) {
    if (issue.field !== field) continue;
    const key = (issue.normalizedValue ?? issue.value).trim().toLowerCase();
    if (key) {
      byDomain[key] = issue.message;
    } else {
      general.push(issue.message);
    }
  }

  return { byDomain, general };
}
