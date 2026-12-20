// Shared helpers for the development scripts. No dependencies beyond Node.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

export const ROOT = resolve(import.meta.dirname, '..');
export const ENV_DIRS = ['apps/web', 'apps/api', 'infrastructure/docker'];
export const DATABASE_VOLUME = 'docker_postgres_data';

/** An expected problem with a message for the developer, not a crash. */
export class SetupError extends Error {}

/** Runs a command quietly. Never throws: check `ok`. */
export function run(command, args, { env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env,
  });
  return {
    ok: result.status === 0,
    missing: result.error?.code === 'ENOENT',
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

export function readEnvFile(directory) {
  const path = join(ROOT, directory, '.env');
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : null;
}

/**
 * Problems that stop the local services from working together. Messages name
 * the variable and file only, never a value.
 */
export function findEnvProblems({ web, api, docker }) {
  const problems = [];
  const files = [
    ['apps/web/.env', web],
    ['apps/api/.env', api],
    ['infrastructure/docker/.env', docker],
  ];
  for (const [name, values] of files) {
    if (!values) problems.push(`${name} is missing.`);
  }
  if (!api || !docker) return problems;

  for (const key of ['STAFF_JWT_SECRET', 'JOIN_CODE_SECRET']) {
    if (!api[key]) problems.push(`${key} is empty in apps/api/.env.`);
  }
  for (const key of ['LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET']) {
    if (!api[key] || !docker[key]) {
      problems.push(
        `${key} must be set in both apps/api/.env and infrastructure/docker/.env.`,
      );
    } else if (api[key] !== docker[key]) {
      problems.push(
        `${key} differs between apps/api/.env and infrastructure/docker/.env. Copy one value over the other.`,
      );
    }
  }
  if (!isIPv4(docker.LIVEKIT_NODE_IP ?? '')) {
    problems.push(
      'LIVEKIT_NODE_IP in infrastructure/docker/.env is not an IPv4 address. Use 127.0.0.1.',
    );
  }
  return problems;
}
