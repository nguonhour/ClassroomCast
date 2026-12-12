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

export interface StaffLoginResponse extends StaffUser {
  expiresAt: string;
}

export type AuthErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_CREDENTIALS'
  | 'SESSION_EXPIRED'
  | 'ACCESS_DENIED';

export interface ApiErrorResponse {
  code?: string;
  message?: string | string[];
  statusCode?: number;
}

export * from './media.js';
export * from './admission.js';
export * from './classroom.js';
