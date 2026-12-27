// `pnpm dev:lan`: runs the development environment over HTTPS on this
// computer's current LAN address, so that phones can open it.
//
// The address is passed to each program for this run only. No .env file,
// firewall rule or trust store is changed. Guide:
// docs/development/development-https.md
import { spawn } from 'node:child_process';
import { randomBytes, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { get } from 'node:https';
import { connect, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  DATABASE_VOLUME,
  ROOT,
  SetupError,
  findEnvProblems,
  readEnvFile,
  run,
} from './dev-env.mjs';

const CERT_DIR = join(ROOT, 'infrastructure/nginx/dev/certs');
const CERT_PATH = join(CERT_DIR, 'dev-cert.pem');
const KEY_PATH = join(CERT_DIR, 'dev-key.pem');
const WEB_PORT = 5173;
const HTTPS_PORT = 443;
// Nginx owns public HTTPS on every platform. Vite remains an internal
// development server behind it, so LAN URLs never need a port suffix.
const PUBLIC_PORT = HTTPS_PORT;
const READY_TIMEOUT_MS = 90_000;

const HELP = `Usage: pnpm dev:lan [options]

Runs ClassroomCast at https://classroomcast.test (or use --ip-mode).

  --ip <address>   Use this address when several networks are connected
  --ip-mode        Use the existing IP-based LAN workflow
  --renew-cert     Create a certificate when needed with mkcert
  --help           Show this help`;

// Containers, virtual machines and VPNs: phones cannot reach these.
const VIRTUAL_INTERFACE =
  /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|vethernet|tun|tap|utun|wg|ppp|tailscale|zt|nordlynx|proton|cni|flannel|cali|podman|lxc|lxd|bridge\d)/i;

// ---------------------------------------------------------------- Address

function ipv4Addresses(interfaces) {
  return Object.entries(interfaces).flatMap(([name, addresses]) =>
    (addresses ?? [])
      .filter((entry) => entry.family === 'IPv4' && !entry.internal)
      .map((entry) => ({ name, address: entry.address })),
  );
}

export function lanCandidates(interfaces) {
  return ipv4Addresses(interfaces).filter(
    ({ name, address }) =>
      !VIRTUAL_INTERFACE.test(name) && !address.startsWith('169.254.'),
  );
}

/** Picks the LAN address, or explains why it cannot. Never guesses. */
export function chooseAddress(interfaces, requested) {
  const list = (items) =>
    items.map(({ name, address }) => `  ${address}  (${name})`).join('\n');

  if (requested !== undefined) {
    const match = lanCandidates(interfaces).find(
      ({ address }) => address === requested,
    );
    if (isIPv4(requested) && match) return match;
    throw new SetupError(
      `${requested} is not an address of this computer. Available:\n${list(lanCandidates(interfaces)) || '  none'}`,
    );
  }

  const candidates = lanCandidates(interfaces);
  if (candidates.length === 1) return candidates[0];
  if (candidates.length === 0) {
    throw new SetupError(
      'No LAN address found. Connect to Wi-Fi, Ethernet or a hotspot, then try again.\nTo work on this computer only, use: pnpm dev',
    );
  }
  throw new SetupError(
    `Several networks are connected:\n${list(candidates)}\nChoose the one your phone uses, for example:\n  pnpm dev:lan --ip ${candidates[0].address}`,
  );
}

export async function selectAddress(
  interfaces,
  requested,
  input = process.stdin,
  output = process.stdout,
) {
  const candidates = lanCandidates(interfaces);
  if (
    requested !== undefined ||
    candidates.length <= 1 ||
    !input.isTTY ||
    !output.isTTY
  )
    return chooseAddress(interfaces, requested);
  output.write(
    `Choose the LAN used by your devices:\n${candidates.map((item, i) => `  ${i + 1}. ${item.address} (${item.name})`).join('\n')}\n`,
  );
  const prompt = createInterface({ input, output });
  try {
    const answer = await prompt.question('Number: ');
    const index = Number(answer);
    if (!Number.isInteger(index) || index < 1 || index > candidates.length)
      throw new SetupError('Invalid network selection.');
    return candidates[index - 1];
  } finally {
    prompt.close();
  }
}

/** Everything that depends on the address, in one place. */
export function lanEnvironment(address, proxyToken) {
  const portSuffix = PUBLIC_PORT === 443 ? '' : `:${PUBLIC_PORT}`;
  const origin = `https://${address}${portSuffix}`;
  const liveKitUrl = `wss://${address}${portSuffix}/livekit`;
  return {
    WEB_ORIGIN: origin,
    LIVEKIT_URL: 'ws://localhost:7880',
    LIVEKIT_PUBLIC_URL: liveKitUrl,
    TRUST_PROXY: 'loopback',
    PORT: '4000',
    VITE_API_URL: '/api',
    VITE_LIVEKIT_URL: liveKitUrl,
    DEV_PUBLIC_HOST: address,
    DEV_PROXY_TOKEN: proxyToken,
  };
}

// ------------------------------------------------------------ Certificate

/** Why the certificate cannot be used for this address, or null. */
export function certificateProblem(certPem, caPem, address, now = new Date()) {
  if (!certPem) return 'There is no development certificate yet.';
  const certificate = new X509Certificate(certPem);
  if (!certificate.verify(new X509Certificate(caPem).publicKey)) {
    return 'The certificate was not created by the mkcert CA on this computer.';
  }
  if (new Date(certificate.validTo) <= now) {
    return 'The certificate has expired.';
  }
  if (
    !(isIPv4(address)
      ? certificate.checkIP(address)
      : certificate.checkHost(address, { subject: 'never' }))
  ) {
    return `The certificate does not cover ${address}.`;
  }
  return null;
}

/** Names for a new certificate. Keeps old ones so past networks still work. */
export function certificateNames(certPem, address) {
  const current = certPem
    ? (new X509Certificate(certPem).subjectAltName ?? '')
        .split(', ')
        .map((name) => name.replace(/^(DNS|IP Address):/, ''))
        .filter((name) => name && !name.includes(':'))
    : [];
  return [...new Set([address, ...current, 'localhost', '127.0.0.1', '::1'])];
}

function prepareCertificate(address, { ip, 'renew-cert': renew }) {
  const caroot = run('mkcert', ['-CAROOT']);
  if (caroot.missing) {
    throw new SetupError(
      'mkcert is not installed. See "Set up this computer" in docs/development/development-https.md.',
    );
  }
  const caPath = join(caroot.stdout.trim(), 'rootCA.pem');
  if (!existsSync(caPath)) {
    throw new SetupError(
      'There is no development CA yet. Run this yourself, because it changes what this computer trusts:\n  mkcert -install',
    );
  }
  const ca = readFileSync(caPath);
  const readCertificate = () =>
    existsSync(CERT_PATH) && existsSync(KEY_PATH)
      ? readFileSync(CERT_PATH)
      : null;

  const problem = certificateProblem(readCertificate(), ca, address);
  if (!problem) return { ca, caPath };
  if (!renew) {
    throw new SetupError(
      `${problem}\nTo create one for this network, run the command again with --renew-cert. It uses your existing mkcert CA: no sudo, no trust changes, and phones that already trust the CA need nothing new.\n  pnpm dev:lan${ip ? ` --ip ${ip}` : ''} --renew-cert`,
    );
  }

  mkdirSync(CERT_DIR, { recursive: true });
  const names = certificateNames(readCertificate(), address);
  // Write beside the old files first, so a failure keeps them.
  const created = run('mkcert', [
    '-cert-file',
    `${CERT_PATH}.new`,
    '-key-file',
    `${KEY_PATH}.new`,
    ...names,
  ]);
  if (!created.ok) throw new SetupError(`mkcert failed:\n${created.stderr}`);
  renameSync(`${KEY_PATH}.new`, KEY_PATH);
  renameSync(`${CERT_PATH}.new`, CERT_PATH);
  const remaining = certificateProblem(readCertificate(), ca, address);
  if (remaining) throw new SetupError(remaining);
  console.log(`✓ New certificate for ${names.join(', ')}`);
  return { ca, caPath };
}

// --------------------------------------------------------------- Services

function compose(args, env) {
  return run(
    'docker',
    [
      'compose',
      '--env-file',
      'infrastructure/docker/.env',
      '-f',
      'infrastructure/docker/docker-compose.yml',
      '--profile',
      'https',
      ...args,
    ],
    { env },
  );
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    const finish = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(1000, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function checkComputer() {
  const docker = run('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (!docker.ok) {
    throw new SetupError(
      docker.missing ? 'Docker is not installed.' : 'Docker is not running.',
    );
  }
  const problems = findEnvProblems({
    web: readEnvFile('apps/web'),
    api: readEnvFile('apps/api'),
    docker: readEnvFile('infrastructure/docker'),
  });
  if (!run('docker', ['volume', 'inspect', DATABASE_VOLUME]).ok) {
    problems.push(`The Docker volume ${DATABASE_VOLUME} does not exist.`);
  }
  if (problems.length > 0) {
    throw new SetupError(
      `${problems.join('\n')}\nTo create missing files and values, run:\n  pnpm dev:setup`,
    );
  }
  for (const [port, app] of [
    [WEB_PORT, 'web app'],
    [4000, 'API'],
  ]) {
    if (await isPortOpen(port)) {
      throw new SetupError(
        `Port ${port} (${app}) is in use. Stop the other "pnpm dev" or "pnpm dev:lan" first.`,
      );
    }
  }
  const nginx = compose(['ps', '--status', 'running', '-q', 'nginx']);
  if (!nginx.ok) {
    throw new SetupError(
      `Could not check the development proxy:\n${nginx.stderr.trim()}`,
    );
  }
  if (!nginx.stdout.trim() && (await isPortOpen(HTTPS_PORT))) {
    throw new SetupError(
      `Port ${HTTPS_PORT} is in use. Stop the program using it before starting LAN mode.`,
    );
  }
}

function startServices(address, proxyToken) {
  const env = {
    ...process.env,
    LIVEKIT_NODE_IP: address,
    DEV_PROXY_TOKEN: proxyToken,
  };
  const up = (...args) => {
    const result = compose(
      ['up', '-d', '--wait', '--wait-timeout', '90', ...args],
      env,
    );
    if (!result.ok) {
      throw new SetupError(
        `Docker could not start the services:\n${result.stderr.trim()}`,
      );
    }
  };
  // Compose recreates LiveKit only when its address changed.
  up('postgres', 'redis', 'livekit');
  up('--force-recreate', '--no-deps', 'nginx');

  const advertised = compose(['logs', '--no-log-prefix', 'livekit'])
    .stdout.match(/"nodeIP": "[^"]*"/g)
    ?.at(-1);
  if (advertised !== `"nodeIP": "${address}"`) {
    throw new SetupError(
      `LiveKit should advertise ${address} but reports ${advertised ?? 'nothing'}.`,
    );
  }
}

/** Puts LiveKit back on its .env address, so `pnpm dev` works afterwards. */
function restoreLocalServices(proxyToken) {
  console.log('\nReturning LiveKit to local mode…');
  const env = { ...process.env, DEV_PROXY_TOKEN: proxyToken };
  delete env.LIVEKIT_NODE_IP;
  const stopped = compose(['stop', 'nginx'], env);
  const restored = compose(['up', '-d', 'livekit'], env);
  if (stopped.ok && restored.ok) {
    console.log('✓ Done. The database and Redis are still running.');
  } else {
    console.error(
      `✗ Could not restore local mode:\n${(stopped.stderr + restored.stderr).trim()}`,
    );
  }
}

// ----------------------------------------------------------------- Checks

export function requestStatus(address, port, path, ca, publicHost) {
  return new Promise((resolve) => {
    const request = get(
      {
        // The LAN address, not loopback: it is what phones use, and Docker can
        // answer on 127.0.0.1 while refusing the LAN address.
        host: address,
        ...(isIPv4(publicHost)
          ? {}
          : { servername: publicHost, headers: { Host: publicHost } }),
        port,
        path,
        ca,
        timeout: 5000,
        agent: false,
      },
      (response) => {
        response.resume();
        resolve(String(response.statusCode));
      },
    );
    request.once('timeout', () => request.destroy(new Error('timed out')));
    request.once('error', (error) => resolve(error.code ?? error.message));
  });
}

async function waitUntilReady(address, ca, stopped, publicHost = address) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (!(await isPortOpen(4000))) {
    if (stopped()) return false;
    if (Date.now() > deadline) {
      throw new SetupError(
        'The API did not start listening on TCP 4000 in time.',
      );
    }
    await sleep(250);
  }

  let pending = [
    ['Nginx and certificate', '/__nginx_health'],
    ['Web app', '/'],
    ['LiveKit signaling', '/livekit/'],
    ['API, database, Redis and LiveKit', '/api/health'],
  ];
  while (pending.length > 0) {
    const results = await Promise.all(
      pending.map(([, path]) =>
        requestStatus(address, PUBLIC_PORT, path, ca, publicHost),
      ),
    );
    if (stopped()) return false;
    pending = pending.filter((_, index) => results[index] !== '200');
    if (pending.length === 0) return true;
    if (Date.now() > deadline) {
      const failed = results.filter((status) => status !== '200');
      const hint =
        process.platform === 'darwin' && failed.includes('ECONNRESET')
          ? '\nIn Docker Desktop, open Settings > Advanced, turn on "Allow privileged port forwarding to external machines", apply, and run this again.'
          : '';
      throw new SetupError(
        `These checks did not pass in time:\n${pending
          .map(([name, path], index) => `  ${name} (${path}): ${failed[index]}`)
          .join('\n')}\nLook for errors in the output above.${hint}`,
      );
    }
    await sleep(1000);
  }
  return true;
}

function printReady(address, name, caPath, publicHost = address) {
  const portSuffix = PUBLIC_PORT === 443 ? '' : `:${PUBLIC_PORT}`;
  console.log(`
────────────────────────────────────────────────────────────
  ClassroomCast is ready:  https://${publicHost}${portSuffix}   (LAN IP ${address}, ${name})

  ${isIPv4(publicHost) ? 'Use this address on every device.' : `Use this URL on devices configured to use AdGuard DNS at ${address}.`}
  DNS settings and router DHCP are not changed by this command.

  On a phone:
  1. Join the same network as this computer.
  2. First time only: install and trust the CA certificate
     ${caPath}
     Never share rootCA-key.pem from that folder.
  3. Open the address above.

  If a phone cannot connect, allow TCP ${PUBLIC_PORT}, TCP 7881 and UDP 7882
  in this computer's firewall. Some public networks also stop
  devices from reaching each other; use a hotspot there.
  These checks ran on this computer, not from a phone.

  Guide: docs/development/development-https.md
  Press Ctrl+C to stop.
────────────────────────────────────────────────────────────
`);
}

// ------------------------------------------------------------------- Main

function startApps(publicHost, proxyToken) {
  // Turborepo hides undeclared variables from tasks unless env mode is loose.
  const child = spawn(
    'pnpm',
    ['exec', 'turbo', 'run', 'dev', '--env-mode=loose', '--ui=stream'],
    {
      cwd: ROOT,
      env: { ...process.env, ...lanEnvironment(publicHost, proxyToken) },
      stdio: ['ignore', 'inherit', 'inherit'],
      shell: process.platform === 'win32',
      // Own process group, so that stop() can signal pnpm and Turborepo
      // together. pnpm does not pass signals on.
      detached: process.platform !== 'win32',
    },
  );
  const state = { exited: false, stopping: false };
  state.signal = (name) => {
    if (state.exited) return;
    try {
      if (process.platform === 'win32') child.kill(name);
      else process.kill(-child.pid, name);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };
  // Ask politely first. If that takes too long, or on a second request, insist.
  state.stop = () => {
    state.signal(state.stopping ? 'SIGTERM' : 'SIGINT');
    state.stopping = true;
    setTimeout(() => state.signal('SIGTERM'), 10_000).unref();
  };
  state.done = new Promise((resolve) => {
    const finish = (code) => {
      state.exited = true;
      resolve(code ?? 0);
    };
    child.once('exit', finish);
    child.once('error', () => finish(1));
  });
  return state;
}

async function main() {
  const { values } = parseArgs({
    // pnpm passes the `--` in `pnpm dev:lan -- --ip …` through.
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: {
      ip: { type: 'string' },
      'renew-cert': { type: 'boolean', default: false },
      'ip-mode': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const { address, name } = await selectAddress(networkInterfaces(), values.ip);
  console.log(`✓ LAN address ${address} (${name})`);
  await checkComputer();
  const publicHost = values['ip-mode'] ? address : 'classroomcast.test';
  let adguard;
  try {
    if (!values['ip-mode']) {
      const { startAdguard } = await import('./adguard-dev.mjs');
      adguard = await startAdguard(address);
    }
    const { ca, caPath } = prepareCertificate(publicHost, {
      ...values,
      'renew-cert': values['renew-cert'] || !values['ip-mode'],
    });
    const proxyToken = randomBytes(32).toString('hex');
    console.log(`✓ Certificate covers ${publicHost}`);

    let apps;
    let interrupted = false;
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.on(signal, () => {
        interrupted = true;
        apps?.stop();
      });
    }

    try {
      console.log('… Starting Docker services');
      startServices(address, proxyToken);
      console.log(`✓ LiveKit advertises ${address}`);
      // Let a Ctrl+C received during the Docker step run its handler.
      await sleep(0);
      if (interrupted) return 0;

      apps = startApps(publicHost, proxyToken);
      const ready = await waitUntilReady(
        address,
        ca,
        () => apps.exited,
        publicHost,
      );
      if (ready && !interrupted) printReady(address, name, caPath, publicHost);
      const code = await apps.done;
      return interrupted ? 0 : code;
    } finally {
      if (apps && !apps.exited) {
        apps.stop();
        await apps.done;
      }
      restoreLocalServices(proxyToken);
    }
  } finally {
    adguard?.stopIfStarted();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      const expected =
        error instanceof SetupError || error.code?.startsWith('ERR_PARSE_ARGS');
      console.error(`\n✗ ${expected ? error.message : error.stack}`);
      process.exitCode = 1;
    },
  );
}
