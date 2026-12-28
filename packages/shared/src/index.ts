export type DependencyStatus = 'up' | 'down';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  checks: {
    database: DependencyStatus;
    redis: DependencyStatus;
    livekit: DependencyStatus;
  };
}

// TODO(D01): the predefined role catalog (SYS/TCH/NET, STU?) is unresolved in
// the decision log; keep StaffUser.roles typed as string[] alongside the three
// current staff portal role codes.
export type StaffRoleCode = 'TCH' | 'SYS' | 'NET';

export interface StaffUser {
  id: string;
  username: string;
  fullName: string;
  roles: string[];
}

export interface StaffLoginRequest {
  username: string;
  password: string;
}

export interface StaffAuthMetadata {
  accessExpiresAt: string;
  sessionExpiresAt: string;
  serverTime: string;
}

export type StaffSessionStatus = 'active' | 'expired' | 'revoked';

export interface StaffSessionRecord {
  id: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  status: StaffSessionStatus;
  isCurrent: boolean;
}

export type StaffProfileResponse = StaffUser & StaffAuthMetadata;

export type StaffLoginResponse = StaffProfileResponse;

export type StaffRefreshResponse = StaffAuthMetadata;

export type AuthErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_CREDENTIALS'
  | 'SESSION_EXPIRED'
  | 'ACCESS_DENIED'
  | 'CURRENT_SESSION'
  | 'SESSION_NOT_FOUND';

export interface ApiErrorResponse {
  code?: string;
  message?: string | string[];
  statusCode?: number;
}

export * from './media.js';
export * from './admission.js';
export * from './classroom.js';
export * from './realtime.js';
export * from './policy-enforcement.js';
export * from './policy-profile.js';
export * from './affected-client-probe.js';
export * from './roster.js';
export * from './attendance.js';

export * from './staff-administration.js';
export * from './audit.js';
export * from './settings.js';
