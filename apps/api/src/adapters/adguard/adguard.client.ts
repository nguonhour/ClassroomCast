import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AdGuardStatusPayload {
  version: string;
  protectionEnabled: boolean;
  running: boolean;
}

export interface AdGuardFilteringStatusPayload {
  enabled: boolean;
  userRules: string[];
}

export interface AdGuardBlockedServicesPayload {
  ids: string[];
  schedule: Record<string, unknown>;
}

export class AdGuardUnavailableError extends Error {
  constructor(
    message: string,
    readonly code:
      'ADGUARD_NOT_CONFIGURED' | 'ADGUARD_UNREACHABLE' = 'ADGUARD_UNREACHABLE',
  ) {
    super(message);
    this.name = 'AdGuardUnavailableError';
  }
}

export class AdGuardApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly endpoint: string,
  ) {
    super(message);
    this.name = 'AdGuardApiError';
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

/**
 * HTTP client for the local AdGuard Home control API (pinned to v1.0.2 in
 * infrastructure/adguard/README.md). Server-only; never exposes credentials.
 */
@Injectable()
export class AdGuardClient {
  constructor(private readonly config: ConfigService) {}

  async getStatus(): Promise<AdGuardStatusPayload> {
    const raw = asRecord(await this.requestJson('GET', '/control/status'));
    return {
      version: typeof raw.version === 'string' ? raw.version : 'unknown',
      protectionEnabled: Boolean(raw.protection_enabled),
      running: raw.running === undefined ? true : Boolean(raw.running),
    };
  }

  /** Recovery requires an authenticated management endpoint, not merely a
   * successful response from an endpoint that might allow anonymous access. */
  async verifyManagementAuthentication(): Promise<void> {
    const { baseUrl, authHeader, timeoutMs } = this.resolveConfig();
    if (
      !authHeader ||
      !this.config.get<string>('ADGUARD_USERNAME') ||
      !this.config.get<string>('ADGUARD_PASSWORD')
    ) {
      throw new AdGuardUnavailableError(
        'AdGuard recovery requires management credentials',
      );
    }

    let anonymous: Response;
    try {
      anonymous = await fetch(`${baseUrl}/control/status`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AdGuardUnavailableError('AdGuard authentication check failed');
    }
    if (anonymous.status !== 401 && anonymous.status !== 403) {
      throw new AdGuardUnavailableError(
        'AdGuard management authentication could not be verified',
      );
    }
    // The ordinary client request must also succeed with the configured credentials.
    await this.getStatus();
  }

  async getFilteringStatus(): Promise<AdGuardFilteringStatusPayload> {
    const raw = asRecord(
      await this.requestJson('GET', '/control/filtering/status'),
    );
    // AdGuard Home v1.0.2 returns `null` instead of `[]` when user_rules is empty.
    return {
      enabled: Boolean(raw.enabled),
      userRules: asStringArray(raw.user_rules),
    };
  }

  async setFilteringRules(rules: string[]): Promise<void> {
    await this.requestVoid('POST', '/control/filtering/set_rules', { rules });
  }

  async getBlockedServices(): Promise<AdGuardBlockedServicesPayload> {
    const raw = await this.requestJson('GET', '/control/blocked_services/get');
    if (Array.isArray(raw)) {
      return {
        ids: asStringArray(raw),
        schedule: {},
      };
    }
    const obj = asRecord(raw);
    return {
      ids: asStringArray(obj.ids),
      schedule: asRecord(obj.schedule),
    };
  }

  async updateBlockedServices(
    ids: string[],
    schedule: Record<string, unknown>,
  ): Promise<void> {
    // Always send `schedule` back; omitting it resets AdGuard's school schedule.
    await this.requestVoid('PUT', '/control/blocked_services/update', {
      ids,
      schedule,
    });
  }

  async clearDnsCache(): Promise<void> {
    await this.send('POST', '/control/cache_clear');
  }

  private resolveConfig(): {
    baseUrl: string;
    authHeader?: string;
    timeoutMs: number;
  } {
    const rawUrl = this.config.get<string>('ADGUARD_BASE_URL')?.trim();
    if (!rawUrl) {
      throw new AdGuardUnavailableError(
        'AdGuard Home management URL (ADGUARD_BASE_URL) is not configured',
        'ADGUARD_NOT_CONFIGURED',
      );
    }

    const username = this.config.get<string>('ADGUARD_USERNAME') ?? '';
    const password = this.config.get<string>('ADGUARD_PASSWORD') ?? '';
    const timeoutMs = this.config.get<number>('ADGUARD_TIMEOUT_MS') ?? 5000;

    const authHeader =
      username || password
        ? `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`
        : undefined;

    return {
      baseUrl: rawUrl.replace(/\/+$/, ''),
      authHeader,
      timeoutMs,
    };
  }

  private async requestJson(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const response = await this.send(method, path, body);
    const text = await response.text();
    if (!text.trim()) {
      return {};
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AdGuardApiError(
        `AdGuard Home returned non-JSON payload for ${path}`,
        response.status,
        path,
      );
    }
  }

  private async requestVoid(
    method: 'POST' | 'PUT',
    path: string,
    body: unknown,
  ): Promise<void> {
    await this.send(method, path, body);
  }

  private async send(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
  ): Promise<Response> {
    const { baseUrl, authHeader, timeoutMs } = this.resolveConfig();
    const url = `${baseUrl}${path}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (authHeader) {
      headers.Authorization = authHeader;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'network error';
      throw new AdGuardUnavailableError(
        `Failed to reach AdGuard Home at ${path}: ${reason}`,
        'ADGUARD_UNREACHABLE',
      );
    }

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const text = (await response.text()).trim();
        if (text) {
          detail = `${detail}: ${text.slice(0, 200)}`;
        }
      } catch {
        // Ignore body-read failure on error responses.
      }
      throw new AdGuardApiError(
        `AdGuard Home rejected ${method} ${path} (${detail})`,
        response.status,
        path,
      );
    }

    return response;
  }
}
