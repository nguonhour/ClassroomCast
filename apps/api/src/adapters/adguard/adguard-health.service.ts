import { Injectable } from '@nestjs/common';
import type { EnforcementHealthResponse } from '@classroomcast/shared';
import { AdGuardClient } from './adguard.client';

/**
 * T16.75 — Checks whether the local AdGuard Home enforcement service is
 * reachable and has both protection and filtering enabled.
 */
@Injectable()
export class AdGuardHealthService {
  constructor(private readonly client: AdGuardClient) {}

  async check(): Promise<EnforcementHealthResponse> {
    const checkedAt = new Date().toISOString();
    try {
      const [status, filtering] = await Promise.all([
        this.client.getStatus(),
        this.client.getFilteringStatus(),
      ]);

      const healthy = status.protectionEnabled && filtering.enabled;
      return {
        status: healthy ? 'up' : 'degraded',
        adapterType: 'ADGUARD_HOME',
        reachable: true,
        protectionEnabled: status.protectionEnabled,
        filteringEnabled: filtering.enabled,
        version: status.version,
        checkedAt,
        message: healthy
          ? undefined
          : 'AdGuard Home is reachable, but DNS protection or filtering is disabled',
      };
    } catch (error) {
      return {
        status: 'down',
        adapterType: 'ADGUARD_HOME',
        reachable: false,
        protectionEnabled: null,
        filteringEnabled: null,
        version: null,
        checkedAt,
        message:
          error instanceof Error
            ? error.message
            : 'AdGuard Home health check failed',
      };
    }
  }
}
