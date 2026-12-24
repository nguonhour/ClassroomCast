import type {
  ObservedConfiguration,
  OwnedChange,
  OwnedChanges,
} from '@classroomcast/shared';

const FORBIDDEN_SECRET_KEY_PATTERN =
  /(password|secret|token|apikey|api_key|authorization|cookie|credential)/i;

const OBSERVED_CONFIG_KEYS = new Set([
  'schemaVersion',
  'adapterType',
  'adapterVersion',
  'networkSelector',
  'observedAt',
  'protectionEnabled',
  'filteringEnabled',
  'userRules',
  'blockedServices',
]);

const BLOCKED_SERVICES_KEYS = new Set(['ids', 'schedule']);
const OWNED_CHANGES_KEYS = new Set(['schemaVersion', 'changes']);
const OWNED_CHANGE_ITEM_KEYS = new Set(['kind', 'value', 'applied']);

export class InvalidSnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSnapshotError';
  }
}

export class UnsupportedSnapshotVersionError extends Error {
  constructor(readonly schemaVersion: unknown) {
    super(
      `Unsupported policy snapshot schemaVersion: ${String(schemaVersion)}`,
    );
    this.name = 'UnsupportedSnapshotVersionError';
  }
}

export function assertNoSecretKeys(value: unknown, path = 'root'): void {
  if (!value || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertNoSecretKeys(item, `${path}[${index}]`),
    );
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_SECRET_KEY_PATTERN.test(key)) {
      throw new InvalidSnapshotError(
        `Policy snapshot must never contain secret field "${path}.${key}"`,
      );
    }
    assertNoSecretKeys(nested, `${path}.${key}`);
  }
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  label: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new InvalidSnapshotError(
        `Unexpected field "${key}" in ${label}; unknown fields are refused`,
      );
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates `ObservedConfiguration` (`schemaVersion: 1`) per
 * docs/superpowers/specs/2026-12-20-policy-snapshot-format-design.md.
 * Rejects unknown fields, secret keys, and unknown schema versions.
 */
export function validateObservedConfiguration(
  raw: unknown,
): ObservedConfiguration {
  assertNoSecretKeys(raw, 'originalConfiguration');
  if (!isPlainObject(raw)) {
    throw new InvalidSnapshotError('originalConfiguration must be an object');
  }
  if (raw.schemaVersion !== 1) {
    throw new UnsupportedSnapshotVersionError(raw.schemaVersion);
  }
  assertAllowedKeys(raw, OBSERVED_CONFIG_KEYS, 'originalConfiguration');

  if (raw.adapterType !== 'ADGUARD_HOME') {
    throw new InvalidSnapshotError(
      'originalConfiguration.adapterType must be ADGUARD_HOME',
    );
  }
  if (typeof raw.adapterVersion !== 'string' || !raw.adapterVersion.trim()) {
    throw new InvalidSnapshotError(
      'originalConfiguration.adapterVersion must be a non-empty string',
    );
  }
  if (typeof raw.networkSelector !== 'string' || !raw.networkSelector.trim()) {
    throw new InvalidSnapshotError(
      'originalConfiguration.networkSelector must be a non-empty string',
    );
  }
  if (typeof raw.observedAt !== 'string' || !raw.observedAt.trim()) {
    throw new InvalidSnapshotError(
      'originalConfiguration.observedAt must be an ISO timestamp string',
    );
  }
  if (typeof raw.protectionEnabled !== 'boolean') {
    throw new InvalidSnapshotError(
      'originalConfiguration.protectionEnabled must be a boolean',
    );
  }
  if (typeof raw.filteringEnabled !== 'boolean') {
    throw new InvalidSnapshotError(
      'originalConfiguration.filteringEnabled must be a boolean',
    );
  }
  if (
    !Array.isArray(raw.userRules) ||
    !raw.userRules.every((rule) => typeof rule === 'string')
  ) {
    throw new InvalidSnapshotError(
      'originalConfiguration.userRules must be an array of strings',
    );
  }
  if (!isPlainObject(raw.blockedServices)) {
    throw new InvalidSnapshotError(
      'originalConfiguration.blockedServices must be an object',
    );
  }
  assertAllowedKeys(
    raw.blockedServices,
    BLOCKED_SERVICES_KEYS,
    'originalConfiguration.blockedServices',
  );
  if (
    !Array.isArray(raw.blockedServices.ids) ||
    !raw.blockedServices.ids.every((id) => typeof id === 'string')
  ) {
    throw new InvalidSnapshotError(
      'originalConfiguration.blockedServices.ids must be an array of strings',
    );
  }
  if (!isPlainObject(raw.blockedServices.schedule)) {
    throw new InvalidSnapshotError(
      'originalConfiguration.blockedServices.schedule must be an object',
    );
  }

  return {
    schemaVersion: 1,
    adapterType: 'ADGUARD_HOME',
    adapterVersion: raw.adapterVersion,
    networkSelector: raw.networkSelector,
    observedAt: raw.observedAt,
    protectionEnabled: raw.protectionEnabled,
    filteringEnabled: raw.filteringEnabled,
    userRules: [...raw.userRules],
    blockedServices: {
      ids: [...raw.blockedServices.ids],
      schedule: { ...raw.blockedServices.schedule },
    },
  };
}

/**
 * Validates `OwnedChanges` (`schemaVersion: 1`). Rejects unknown fields, secret
 * keys, and unsupported schema versions.
 */
export function validateOwnedChanges(raw: unknown): OwnedChanges {
  assertNoSecretKeys(raw, 'ownedChanges');
  if (!isPlainObject(raw)) {
    throw new InvalidSnapshotError('ownedChanges must be an object');
  }
  if (raw.schemaVersion !== 1) {
    throw new UnsupportedSnapshotVersionError(raw.schemaVersion);
  }
  assertAllowedKeys(raw, OWNED_CHANGES_KEYS, 'ownedChanges');

  if (!Array.isArray(raw.changes)) {
    throw new InvalidSnapshotError('ownedChanges.changes must be an array');
  }

  const changes: OwnedChange[] = raw.changes.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new InvalidSnapshotError(
        `ownedChanges.changes[${idx}] must be an object`,
      );
    }
    assertAllowedKeys(
      item,
      OWNED_CHANGE_ITEM_KEYS,
      `ownedChanges.changes[${idx}]`,
    );
    if (item.kind !== 'USER_RULE' && item.kind !== 'BLOCKED_SERVICE') {
      throw new InvalidSnapshotError(
        `ownedChanges.changes[${idx}].kind must be USER_RULE or BLOCKED_SERVICE`,
      );
    }
    if (typeof item.value !== 'string' || !item.value.trim()) {
      throw new InvalidSnapshotError(
        `ownedChanges.changes[${idx}].value must be a non-empty string`,
      );
    }
    if (item.applied !== null && typeof item.applied !== 'boolean') {
      throw new InvalidSnapshotError(
        `ownedChanges.changes[${idx}].applied must be boolean or null`,
      );
    }
    return {
      kind: item.kind,
      value: item.value,
      applied: item.applied,
    };
  });

  return {
    schemaVersion: 1,
    changes,
  };
}

/**
 * Enforces immutability of `kind` and `value` in `ownedChanges`: once saved,
 * only `applied` may change.
 */
export function assertOwnedChangesIdentityUnchanged(
  existing: OwnedChanges,
  next: OwnedChanges,
): void {
  if (existing.changes.length !== next.changes.length) {
    throw new InvalidSnapshotError(
      'ownedChanges entries cannot be added or removed after initial save',
    );
  }
  for (let i = 0; i < existing.changes.length; i++) {
    const prev = existing.changes[i];
    const curr = next.changes[i];
    if (prev.kind !== curr.kind || prev.value !== curr.value) {
      throw new InvalidSnapshotError(
        `ownedChanges.changes[${i}] kind/value cannot change after initial save`,
      );
    }
  }
}
