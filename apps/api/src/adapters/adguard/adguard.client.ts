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

/**
 * Only the blocking-related fields of `GET /control/dns_info`. Upstream
 * resolvers and every other DNS setting are deliberately not exposed.
 */
export interface AdGuardDnsInfoPayload {
  blockingMode: string;
  blockingIpv4: string;
  blockingIpv6: string;
  protectionEnabled: boolean;
}

export interface AdGuardRewritePayload {
  domain: string;
  answer: string;
  enabled: boolean;
}

/** `response_status` values accepted by AdGuard Home v1.x `GET /control/querylog`. */
export type AdGuardQueryLogResponseStatus =
  | 'all'
  | 'filtered'
  | 'blocked'
  | 'blocked_safebrowsing'
  | 'blocked_parental'
  | 'whitelisted'
  | 'rewritten'
  | 'safe_search'
  | 'processed';

export interface AdGuardQueryLogRequest {
  search?: string;
  /** Capped at {@link QUERY_LOG_MAX_LIMIT}. */
  limit?: number;
  responseStatus?: AdGuardQueryLogResponseStatus;
  /** Pagination cursor: the `oldest` value of a previous page. */
  olderThan?: string;
  /**
   * Client identifier compared in this process only. It is never sent to
   * AdGuard and never returned; entries report only `clientMatched`.
   */
  client?: string;
}

/**
 * Minimized query-log entry. Raw client addresses, `client_info`, upstreams
 * and DNS answers are never returned.
 */
export interface AdGuardQueryLogEntrySummary {
  time: string | null;
  questionName: string | null;
  questionType: string | null;
  reason: string;
  status: string | null;
  ruleTexts: string[];
  /**
   * The subset of `ruleTexts` that AdGuard attributes to custom user rules
   * (`filter_list_id` 0), as opposed to subscribed filter lists.
   */
  customRuleTexts: string[];
  /** `null` when the request named no client. */
  clientMatched: boolean | null;
}

export interface AdGuardQueryLogPage {
  entries: AdGuardQueryLogEntrySummary[];
  /** Cursor for the next (older) page, if AdGuard returned one. */
  oldest: string | null;
}

export const QUERY_LOG_MAX_LIMIT = 100;
const QUERY_LOG_DEFAULT_LIMIT = 20;
const SAFE_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
/** AdGuard Home reports custom user rules with `filter_list_id` 0. */
const CUSTOM_RULES_FILTER_ID = 0;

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

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asSafeToken(value: unknown): string | null {
  return typeof value === 'string' && SAFE_TOKEN.test(value) ? value : null;
}

function clampQueryLogLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return QUERY_LOG_DEFAULT_LIMIT;
  }
  return Math.min(QUERY_LOG_MAX_LIMIT, Math.max(1, Math.trunc(limit)));
}

function summarizeQueryLogEntry(
  value: unknown,
  client: string | undefined,
): AdGuardQueryLogEntrySummary {
  const entry = asRecord(value);
  const question = asRecord(entry.question);
  const ruleTexts: string[] = [];
  const customRuleTexts: string[] = [];
  const rules = Array.isArray(entry.rules) ? entry.rules : [];
  for (const rule of rules) {
    const record = asRecord(rule);
    if (typeof record.text !== 'string') continue;
    ruleTexts.push(record.text);
    if (record.filter_list_id === CUSTOM_RULES_FILTER_ID) {
      customRuleTexts.push(record.text);
    }
  }
  // Older AdGuard Home builds report a single `rule` string and `filterId`.
  if (ruleTexts.length === 0 && typeof entry.rule === 'string' && entry.rule) {
    ruleTexts.push(entry.rule);
    if (entry.filterId === CUSTOM_RULES_FILTER_ID) {
      customRuleTexts.push(entry.rule);
    }
  }
  return {
    time: typeof entry.time === 'string' ? entry.time : null,
    questionName:
      typeof question.name === 'string'
        ? question.name.toLowerCase().replace(/\.$/, '')
        : null,
    questionType: asSafeToken(question.type),
    reason: asSafeToken(entry.reason) ?? 'Unknown',
    status: asSafeToken(entry.status),
    ruleTexts,
    customRuleTexts,
    clientMatched:
      client === undefined
        ? null
        : typeof entry.client === 'string' && entry.client === client,
  };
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

  /** Read-only. Returns only the blocking configuration (T16.82). */
  async getDnsInfo(): Promise<AdGuardDnsInfoPayload> {
    const raw = asRecord(await this.requestJson('GET', '/control/dns_info'));
    return {
      blockingMode: asString(raw.blocking_mode),
      blockingIpv4: asString(raw.blocking_ipv4),
      blockingIpv6: asString(raw.blocking_ipv6),
      protectionEnabled: Boolean(raw.protection_enabled),
    };
  }

  /**
   * Read-only. AdGuard Home v1.x adds `enabled`; entries without it come from
   * versions where every listed rewrite was active.
   */
  async getRewrites(): Promise<AdGuardRewritePayload[]> {
    const raw = await this.requestJson('GET', '/control/rewrite/list');
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw.flatMap((item) => {
      const entry = asRecord(item);
      if (
        typeof entry.domain !== 'string' ||
        typeof entry.answer !== 'string'
      ) {
        return [];
      }
      return [
        {
          domain: entry.domain,
          answer: entry.answer,
          enabled: entry.enabled === undefined ? true : entry.enabled === true,
        },
      ];
    });
  }

  /**
   * Read-only, minimized query-log page. The optional `client` filter is
   * applied in this process: it is not sent to AdGuard and only
   * `clientMatched` is returned.
   */
  async queryLog(
    request: AdGuardQueryLogRequest = {},
  ): Promise<AdGuardQueryLogPage> {
    const query = new URLSearchParams();
    if (request.search) query.set('search', request.search);
    query.set('limit', String(clampQueryLogLimit(request.limit)));
    if (request.responseStatus) {
      query.set('response_status', request.responseStatus);
    }
    if (request.olderThan) query.set('older_than', request.olderThan);

    const raw = asRecord(
      await this.requestJson('GET', '/control/querylog', undefined, query),
    );
    const data = Array.isArray(raw.data) ? raw.data : [];
    return {
      entries: data.map((entry) =>
        summarizeQueryLogEntry(entry, request.client),
      ),
      oldest: typeof raw.oldest === 'string' && raw.oldest ? raw.oldest : null,
    };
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
    query?: URLSearchParams,
  ): Promise<unknown> {
    const response = await this.send(method, path, body, query);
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

  /**
   * `query` is appended to the request URL only; error messages and
   * `AdGuardApiError.endpoint` carry the bare `path`, so search terms never
   * reach logs through an error.
   */
  private async send(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
    query?: URLSearchParams,
  ): Promise<Response> {
    const { baseUrl, authHeader, timeoutMs } = this.resolveConfig();
    const queryString = query?.toString();
    const url = `${baseUrl}${path}${queryString ? `?${queryString}` : ''}`;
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
