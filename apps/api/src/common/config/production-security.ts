export interface ProductionSecuritySettings {
  NODE_ENV?: string;
  WEB_ORIGIN?: string;
  STAFF_JWT_SECRET?: string;
  JOIN_CODE_SECRET?: string;
  LIVEKIT_API_SECRET?: string;
}

export function hasHighEntropySecret(value: string): boolean {
  if (
    !/^(?:[A-Fa-f0-9]{64}|[A-Za-z0-9_-]{43})$/.test(value) ||
    /^(replace-with|change[_-]?me|your[-_]|dev[-_]?only)/i.test(value)
  ) {
    return false;
  }

  const counts = new Map<string, number>();
  for (const character of value) {
    counts.set(character, (counts.get(character) ?? 0) + 1);
  }

  const entropy = [...counts.values()].reduce((total, count) => {
    const probability = count / value.length;
    return total - probability * Math.log2(probability);
  }, 0);

  return entropy >= 3.5;
}

export function securityConfigurationErrors(
  settings: ProductionSecuritySettings,
): string[] {
  const errors: string[] = [];
  let webOrigin: URL | undefined;
  try {
    webOrigin = new URL(settings.WEB_ORIGIN ?? '');
  } catch {
    errors.push('WEB_ORIGIN must be an explicit HTTP(S) origin.');
  }
  if (
    webOrigin &&
    (webOrigin.origin !== settings.WEB_ORIGIN ||
      !['http:', 'https:'].includes(webOrigin.protocol))
  ) {
    errors.push('WEB_ORIGIN must be an explicit HTTP(S) origin.');
  }

  if (settings.NODE_ENV !== 'production') return errors;
  if (webOrigin?.protocol !== 'https:') {
    errors.push('WEB_ORIGIN must use HTTPS in production.');
  }

  for (const name of [
    'STAFF_JWT_SECRET',
    'JOIN_CODE_SECRET',
    'LIVEKIT_API_SECRET',
  ] as const) {
    const secret = settings[name];
    if (!secret || !hasHighEntropySecret(secret)) {
      errors.push(
        `${name} must be a high-entropy 256-bit secret in production.`,
      );
    }
  }
  return errors;
}
