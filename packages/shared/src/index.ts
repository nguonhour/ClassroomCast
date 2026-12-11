export type DependencyStatus = 'up' | 'down';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  checks: {
    database: DependencyStatus;
    redis: DependencyStatus;
    livekit: DependencyStatus;
  };
}

export * from './media.js';
export * from './admission.js';
