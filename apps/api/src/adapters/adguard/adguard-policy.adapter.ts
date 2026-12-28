import { Injectable } from '@nestjs/common';
import type {
  ObservedConfiguration,
  OwnedChange,
  OwnedChanges,
  ReadBackVerification,
} from '@classroomcast/shared';
import { AdGuardClient } from './adguard.client';

export interface CompiledPolicyRules {
  blockedDomains: string[];
  allowedDomains: string[];
  blockedServices: string[];
}

export class AdGuardProtectionDisabledError extends Error {
  constructor(
    readonly protectionEnabled: boolean,
    readonly filteringEnabled: boolean,
  ) {
    super(
      'Cannot apply classroom restrictions while AdGuard Home protection or filtering is disabled',
    );
    this.name = 'AdGuardProtectionDisabledError';
  }
}

function normalizeDomain(value: string): string {
  return value.trim().toLowerCase().replace(/\.+$/, '');
}

function normalizeUniqueStrings(
  raw: unknown,
  transform: (value: string) => string,
): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const normalized = transform(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function countOccurrences(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of values) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return counts;
}

/**
 * Translates ClassroomCast policy versions into AdGuard Home operations
 * (T16.74, T16.78, T16.80, T16.81, T16.88, T16.89), following
 * docs/superpowers/specs/2026-12-20-policy-snapshot-format-design.md.
 */
@Injectable()
export class AdGuardPolicyAdapter {
  constructor(private readonly client: AdGuardClient) {}

  /**
   * T16.78 — Read the current AdGuard Home settings before applying any
   * classroom restriction. Never includes credentials, upstream DNS, or filter
   * subscription URLs.
   */
  async readBaseline(networkSelector: string): Promise<ObservedConfiguration> {
    const [status, filtering, blockedServices] = await Promise.all([
      this.client.getStatus(),
      this.client.getFilteringStatus(),
      this.client.getBlockedServices(),
    ]);

    return {
      schemaVersion: 1,
      adapterType: 'ADGUARD_HOME',
      adapterVersion: status.version,
      networkSelector,
      observedAt: new Date().toISOString(),
      protectionEnabled: status.protectionEnabled,
      filteringEnabled: filtering.enabled,
      userRules: [...filtering.userRules],
      blockedServices: {
        ids: [...blockedServices.ids],
        schedule: { ...blockedServices.schedule },
      },
    };
  }

  /**
   * Extracts normalized domains and services from `PolicyVersion.content`.
   * New versions always have `blockedDomains` and `allowedDomains` (D34).
   * `exceptions` is read only for older development rows. `blockedServices` is
   * optional; no API writes it yet.
   * TODO(D07): which rule wins is unresolved.
   */
  extractPolicyRules(content: unknown): CompiledPolicyRules {
    const record =
      content && typeof content === 'object' && !Array.isArray(content)
        ? (content as Record<string, unknown>)
        : {};

    const blockedDomains = normalizeUniqueStrings(
      record.blockedDomains,
      normalizeDomain,
    );
    const allowedRaw = Array.isArray(record.allowedDomains)
      ? record.allowedDomains
      : record.exceptions;
    const allowedDomains = normalizeUniqueStrings(allowedRaw, normalizeDomain);
    const blockedServices = normalizeUniqueStrings(
      record.blockedServices,
      (s) => s.trim().toLowerCase(),
    );

    return { blockedDomains, allowedDomains, blockedServices };
  }

  /**
   * Turns a `PolicyVersion.content` into the initial `OwnedChanges` list
   * (every entry starts with `applied: null`). Any rule or service already in
   * `originalConfiguration` is excluded because ClassroomCast does not own it.
   */
  planOwnedChanges(
    content: unknown,
    originalConfiguration: ObservedConfiguration,
  ): { compiled: CompiledPolicyRules; ownedChanges: OwnedChanges } {
    const compiled = this.extractPolicyRules(content);
    const baselineRules = new Set(originalConfiguration.userRules);
    const baselineServices = new Set(originalConfiguration.blockedServices.ids);

    const changes: OwnedChange[] = [];

    for (const domain of compiled.blockedDomains) {
      const rule = `||${domain}^`;
      if (!baselineRules.has(rule)) {
        changes.push({ kind: 'USER_RULE', value: rule, applied: null });
      }
    }

    for (const domain of compiled.allowedDomains) {
      const rule = `@@||${domain}^`;
      if (!baselineRules.has(rule)) {
        changes.push({ kind: 'USER_RULE', value: rule, applied: null });
      }
    }

    for (const service of compiled.blockedServices) {
      if (!baselineServices.has(service)) {
        changes.push({
          kind: 'BLOCKED_SERVICE',
          value: service,
          applied: null,
        });
      }
    }

    return {
      compiled,
      ownedChanges: {
        schemaVersion: 1,
        changes,
      },
    };
  }

  /**
   * T16.80 — Reads live AdGuard config immediately before writing, ensures
   * protection and filtering are enabled, appends missing ClassroomCast-owned
   * entries at the end, preserves unrelated rules and blocked-service schedule,
   * and writes back.
   */
  async applyOwnedChanges(ownedChanges: OwnedChanges): Promise<void> {
    const [status, filtering, blockedServices] = await Promise.all([
      this.client.getStatus(),
      this.client.getFilteringStatus(),
      this.client.getBlockedServices(),
    ]);

    if (!status.protectionEnabled || !filtering.enabled) {
      throw new AdGuardProtectionDisabledError(
        status.protectionEnabled,
        filtering.enabled,
      );
    }

    const desiredRules = ownedChanges.changes
      .filter((c) => c.kind === 'USER_RULE')
      .map((c) => c.value);
    const desiredServices = ownedChanges.changes
      .filter((c) => c.kind === 'BLOCKED_SERVICE')
      .map((c) => c.value);

    const nextRules = [...filtering.userRules];
    let rulesChanged = false;
    for (const rule of desiredRules) {
      if (!nextRules.includes(rule)) {
        nextRules.push(rule);
        rulesChanged = true;
      }
    }

    const nextServices = [...blockedServices.ids];
    let servicesChanged = false;
    for (const service of desiredServices) {
      if (!nextServices.includes(service)) {
        nextServices.push(service);
        servicesChanged = true;
      }
    }

    if (rulesChanged) {
      await this.client.setFilteringRules(nextRules);
    }
    if (servicesChanged) {
      await this.client.updateBlockedServices(
        nextServices,
        blockedServices.schedule,
      );
    }
    if (rulesChanged || servicesChanged) {
      await this.clearCacheBestEffort();
    }
  }

  /**
   * T16.81 — Reads active configuration back from AdGuard Home and updates
   * `applied` (`true`/`false`) on each owned change.
   */
  async readBackApply(
    ownedChanges: OwnedChanges,
    networkSelector: string,
  ): Promise<{
    observed: ObservedConfiguration;
    updatedOwnedChanges: OwnedChanges;
    verification: ReadBackVerification;
  }> {
    const observed = await this.readBaseline(networkSelector);
    const liveRules = new Set(observed.userRules);
    const liveServices = new Set(observed.blockedServices.ids);

    const updatedChanges: OwnedChange[] = ownedChanges.changes.map((change) => {
      const present =
        change.kind === 'USER_RULE'
          ? liveRules.has(change.value)
          : liveServices.has(change.value);
      return { ...change, applied: present };
    });

    const missingOwnedChanges = updatedChanges.filter(
      (c) => c.applied !== true,
    );
    const passed =
      observed.protectionEnabled &&
      observed.filteringEnabled &&
      missingOwnedChanges.length === 0;

    return {
      observed,
      updatedOwnedChanges: {
        schemaVersion: 1,
        changes: updatedChanges,
      },
      verification: {
        passed,
        protectionEnabled: observed.protectionEnabled,
        filteringEnabled: observed.filteringEnabled,
        missingOwnedChanges,
        remainingOwnedChanges: [],
        missingBaselineRules: [],
        missingBaselineServices: [],
        externalAdditions: [],
        checkedAt: observed.observedAt,
      },
    };
  }

  /**
   * T16.88 — Removes ONLY ClassroomCast's recorded owned changes (where
   * `applied` is `true` or `null`). Removes one exact rule match starting from
   * the end so unrelated or duplicate campus IT rules remain intact, and
   * preserves AdGuard's blocked-services schedule.
   */
  async restoreOwnedChanges(ownedChanges: OwnedChanges): Promise<void> {
    const [filtering, blockedServices] = await Promise.all([
      this.client.getFilteringStatus(),
      this.client.getBlockedServices(),
    ]);

    const rulesToRemove = ownedChanges.changes.filter(
      (c) => c.kind === 'USER_RULE' && c.applied !== false,
    );
    const servicesToRemove = new Set(
      ownedChanges.changes
        .filter((c) => c.kind === 'BLOCKED_SERVICE' && c.applied !== false)
        .map((c) => c.value),
    );

    const nextRules = [...filtering.userRules];
    let rulesChanged = false;
    for (const entry of rulesToRemove) {
      const index = nextRules.lastIndexOf(entry.value);
      if (index !== -1) {
        nextRules.splice(index, 1);
        rulesChanged = true;
      }
    }

    const nextServices = blockedServices.ids.filter(
      (id) => !servicesToRemove.has(id),
    );
    const servicesChanged = nextServices.length !== blockedServices.ids.length;

    if (rulesChanged) {
      await this.client.setFilteringRules(nextRules);
    }
    if (servicesChanged) {
      await this.client.updateBlockedServices(
        nextServices,
        blockedServices.schedule,
      );
    }
    if (rulesChanged || servicesChanged) {
      await this.clearCacheBestEffort();
    }
  }

  private async clearCacheBestEffort(): Promise<void> {
    if (typeof this.client.clearDnsCache !== 'function') {
      return;
    }
    try {
      await this.client.clearDnsCache();
    } catch {
      // Cache clear is best-effort; read-back and DNS probes still verify state.
    }
  }

  /**
   * T16.89 — Reads live AdGuard configuration back after restore and confirms
   * that all ClassroomCast-owned changes are gone and pre-class baseline rules
   * remain intact, while allowing benign unrelated campus IT additions.
   */
  async readBackRestore(
    originalConfiguration: ObservedConfiguration,
    ownedChanges: OwnedChanges,
    networkSelector: string,
  ): Promise<{
    observed: ObservedConfiguration;
    updatedOwnedChanges: OwnedChanges;
    verification: ReadBackVerification;
  }> {
    const observed = await this.readBaseline(networkSelector);
    const liveRuleCounts = countOccurrences(observed.userRules);
    const baselineRuleCounts = countOccurrences(
      originalConfiguration.userRules,
    );
    const liveServices = new Set(observed.blockedServices.ids);

    // Track remaining owned changes: since ownedChanges excluded anything
    // already in originalConfiguration, any presence in live config means our
    // owned entry is still present.
    const updatedChanges: OwnedChange[] = ownedChanges.changes.map((change) => {
      if (change.applied === false) {
        return { ...change };
      }
      const stillPresent =
        change.kind === 'USER_RULE'
          ? (liveRuleCounts.get(change.value) ?? 0) >
            (baselineRuleCounts.get(change.value) ?? 0)
          : liveServices.has(change.value);
      return { ...change, applied: stillPresent };
    });

    const remainingOwnedChanges = updatedChanges.filter(
      (c) => c.applied === true,
    );

    // Check that every baseline rule (respecting multiplicity) is still intact.
    const missingBaselineRules: string[] = [];
    for (const [rule, baselineCount] of baselineRuleCounts.entries()) {
      const liveCount = liveRuleCounts.get(rule) ?? 0;
      if (liveCount < baselineCount) {
        missingBaselineRules.push(rule);
      }
    }

    const missingBaselineServices =
      originalConfiguration.blockedServices.ids.filter(
        (service) => !liveServices.has(service),
      );

    // Identify unrelated campus IT rules added while the class was active.
    const ownedRuleSet = new Set(
      ownedChanges.changes
        .filter((c) => c.kind === 'USER_RULE')
        .map((c) => c.value),
    );
    const externalAdditions: string[] = [];
    for (const [rule, liveCount] of liveRuleCounts.entries()) {
      const baselineCount = baselineRuleCounts.get(rule) ?? 0;
      if (liveCount > baselineCount && !ownedRuleSet.has(rule)) {
        externalAdditions.push(rule);
      }
    }

    const passed =
      remainingOwnedChanges.length === 0 &&
      missingBaselineRules.length === 0 &&
      missingBaselineServices.length === 0;

    return {
      observed,
      updatedOwnedChanges: {
        schemaVersion: 1,
        changes: updatedChanges,
      },
      verification: {
        passed,
        protectionEnabled: observed.protectionEnabled,
        filteringEnabled: observed.filteringEnabled,
        missingOwnedChanges: [],
        remainingOwnedChanges,
        missingBaselineRules,
        missingBaselineServices,
        externalAdditions,
        checkedAt: observed.observedAt,
      },
    };
  }
}
