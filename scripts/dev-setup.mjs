// `pnpm dev:setup`: prepares a fresh clone. Safe to run again: it creates what
// is missing and never replaces a value that is already set.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import {
  DATABASE_VOLUME,
  ENV_DIRS,
  ROOT,
  findEnvProblems,
  readEnvFile,
  run,
} from './dev-env.mjs';

/** Sets `key` in the text of an env file, keeping every other line. */
export function setEnvValue(text, key, value) {
  const line = new RegExp(`^${key}=.*$`, 'm');
  if (line.test(text)) return text.replace(line, () => `${key}=${value}`);
  return `${text.replace(/\n?$/, '\n')}${key}=${value}\n`;
}

/** Fills empty secrets and returns the new texts with what changed. */
export function fillEnv(
  apiText,
  dockerText,
  secret = () => randomBytes(32).toString('hex'),
) {
  const changes = [];
  for (const key of ['STAFF_JWT_SECRET', 'JOIN_CODE_SECRET']) {
    if (!parseEnv(apiText)[key]) {
      apiText = setEnvValue(apiText, key, secret());
      changes.push(`Generated ${key} in apps/api/.env`);
    }
  }

  // The API signs LiveKit tokens and the LiveKit container checks them, so
  // both files need the same secret.
  const key = 'LIVEKIT_API_SECRET';
  const apiSecret = parseEnv(apiText)[key];
  const dockerSecret = parseEnv(dockerText)[key];
  if (!apiSecret || !dockerSecret) {
    const value = apiSecret || dockerSecret || secret();
    if (!apiSecret) apiText = setEnvValue(apiText, key, value);
    if (!dockerSecret) dockerText = setEnvValue(dockerText, key, value);
    changes.push(`Set the same ${key} for the API and LiveKit`);
  }

  if (!isIPv4(parseEnv(dockerText).LIVEKIT_NODE_IP ?? '')) {
    dockerText = setEnvValue(dockerText, 'LIVEKIT_NODE_IP', '127.0.0.1');
    changes.push('Set LIVEKIT_NODE_IP to 127.0.0.1 for local development');
  }
  return { apiText, dockerText, changes };
}

function main() {
  const changes = [];
  for (const directory of ENV_DIRS) {
    const target = join(ROOT, directory, '.env');
    if (existsSync(target)) continue;
    writeFileSync(target, readFileSync(`${target}.example`), { mode: 0o600 });
    changes.push(`Created ${directory}/.env`);
  }

  const apiPath = join(ROOT, 'apps/api/.env');
  const dockerPath = join(ROOT, 'infrastructure/docker/.env');
  const apiText = readFileSync(apiPath, 'utf8');
  const dockerText = readFileSync(dockerPath, 'utf8');
  const filled = fillEnv(apiText, dockerText);
  if (filled.apiText !== apiText) writeFileSync(apiPath, filled.apiText);
  if (filled.dockerText !== dockerText) {
    writeFileSync(dockerPath, filled.dockerText);
  }
  changes.push(...filled.changes);

  const problems = findEnvProblems({
    web: readEnvFile('apps/web'),
    api: readEnvFile('apps/api'),
    docker: readEnvFile('infrastructure/docker'),
  });

  // Compose treats this volume as external so that `down -v` cannot delete
  // the database. That also means Compose does not create it.
  if (!run('docker', ['volume', 'inspect', DATABASE_VOLUME]).ok) {
    const created = run('docker', ['volume', 'create', DATABASE_VOLUME]);
    if (created.ok) {
      changes.push(`Created the Docker volume ${DATABASE_VOLUME}`);
    } else {
      problems.push(
        created.missing
          ? 'Docker is not installed.'
          : `Docker could not create the volume ${DATABASE_VOLUME}. Is Docker running?`,
      );
    }
  }

  for (const change of changes) console.log(`✓ ${change}`);
  if (changes.length === 0) console.log('Nothing to change.');
  for (const problem of problems) console.error(`✗ ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
