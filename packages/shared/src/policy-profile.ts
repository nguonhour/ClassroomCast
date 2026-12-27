// Shared restriction-profile contracts aligned with
// docs/database/detailed-database-design.md (`PolicyProfile`, `PolicyVersion`)
// and docs/architecture/05-api-design.md.

/** Physical status values enforced by `policy_profile_status_ck`. */
export type PolicyProfileStatus = 'ACTIVE' | 'INACTIVE';

// TODO(D07): policy rule document contract and precedence modes are provisional
// pending final D07 sign-off.
export type PolicyDefaultMode = 'ALLOW_ALL' | 'BLOCK_ALL';

export interface PolicyProfileRuleContent {
  defaultMode: PolicyDefaultMode;
  blockedDomains: string[];
  allowedDomains: string[];
}

export interface PolicyProfileVersionRecord {
  id: string;
  versionNumber: number;
  content: PolicyProfileRuleContent;
  createdAt: string;
}

/**
 * Restriction profile summary returned by `GET /api/policy-profiles` (T16.58)
 * and mutation endpoints (T16.57, T16.59, T16.60). Keeps `id`, `name`,
 * `summary`, and `versionNumber` compatible with `PolicyProfileOption`.
 */
export interface PolicyProfileRecord {
  id: string;
  name: string;
  description: string | null;
  summary: string;
  status: PolicyProfileStatus;
  archived: boolean;
  versionNumber: number;
  latestVersion: PolicyProfileVersionRecord;
  createdAt: string;
  updatedAt: string;
}

export interface PolicyProfileDetailResponse extends PolicyProfileRecord {
  versions: PolicyProfileVersionRecord[];
}

export interface CreatePolicyProfileRequest {
  scopeIds: string[];
  name: string;
  description?: string | null;
  defaultMode?: PolicyDefaultMode;
  blockedDomains: string[];
  allowedDomains?: string[];
}

export interface UpdatePolicyProfileRequest {
  name?: string;
  description?: string | null;
  defaultMode?: PolicyDefaultMode;
  blockedDomains?: string[];
  allowedDomains?: string[];
}

export type PolicyRuleValidationErrorCode =
  'INVALID_DOMAIN' | 'CONFLICTING_RULE' | 'PROTECTED_LOCAL_PATH';

export interface PolicyRuleValidationIssue {
  code: PolicyRuleValidationErrorCode;
  field: 'blockedDomains' | 'allowedDomains';
  value: string;
  normalizedValue?: string;
  message: string;
}

export interface PolicyProfileValidationErrorResponse {
  code: 'INVALID_POLICY_RULES';
  message: string;
  issues: PolicyRuleValidationIssue[];
}
