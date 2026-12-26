// Start only the standalone AdGuard service with a per-run LAN binding.
import { createSocket } from 'node:dgram';
import { existsSync } from 'node:fs';
import { connect, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { lanCandidates, selectAddress } from './dev-lan.mjs';
import {
  createRewriteClient,
  LAN_HOSTNAME,
  reconcileRewrite,
  verifyDns,
} from './adguard-rewrite.mjs';
import { ROOT, SetupError, readEnvFile, run } from './dev-env.mjs';

const DIR = 'infrastructure/adguard';
const SERVICE = 'adguard-home';

export function chooseAdguardAddress(interfaces, requested) {
  const candidates = lanCandidates(interfaces);
  const list = candidates
    .map(({ name, address }) => `  ${address} (${name})`)
    .join('\n');
  if (requested !== undefined) {
    const selected = candidates.find(({ address }) => address === requested);
    if (isIPv4(requested) && selected) return selected;
    throw new SetupError(
      `The override must be an eligible local LAN IPv4 address. Available:\n${list || '  none'}`,
    );
  }
  if (candidates.length === 1) return candidates[0];
  if (!candidates.length)
    throw new SetupError(
      'No eligible LAN IPv4 address found. Connect to Wi-Fi or Ethernet and try again.',
    );
  throw new SetupError(
    `Several LAN addresses are available:\n${list}\nChoose one with pnpm adguard:dev --ip <address>.`,
  );
}

export function composeOptions(address, baseEnv, envFile) {
  return {
    args: [
      'compose',
      '--env-file',
      envFile,
      '-f',
      `${DIR}/docker-compose.yml`,
      'up',
      '-d',
      '--no-deps',
      SERVICE,
    ],
    env: { ...baseEnv, ADGUARD_DNS_BIND_IP: address },
  };
}

// A local-only DNS query. NXDOMAIN and NOERROR both prove the server replied;
// no external resolver needs to be reachable for this transport check.
const query = Buffer.from(
  'cafe01000001000000000000096c6f63616c686f73740000010001',
  'hex',
);
export function validDnsResponse(response) {
  return (
    response.length >= 12 &&
    response.readUInt16BE(0) === 0xcafe &&
    (response[2] & 0x80) !== 0 &&
    [0, 3].includes(response[3] & 15)
  );
}

export function probeDns(address, transport, timeout = 1500) {
  return new Promise((resolve) => {
    let done = false;
    let socket;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (transport === 'udp') socket.close();
      else socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish(false), timeout);
    if (transport === 'udp') {
      socket = createSocket('udp4');
      socket.on('error', () => finish(false));
      socket.on('message', (message, remote) => {
        if (
          remote.address === address &&
          remote.port === 53 &&
          validDnsResponse(message)
        )
          finish(true);
      });
      socket.send(query, 53, address);
    } else {
      socket = connect({ host: address, port: 53 });
      let buffer = Buffer.alloc(0);
      socket.on('error', () => finish(false));
      socket.on('connect', () => {
        const length = Buffer.alloc(2);
        length.writeUInt16BE(query.length);
        socket.write(Buffer.concat([length, query]));
      });
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length >= 2 && buffer.length >= buffer.readUInt16BE(0) + 2) {
          finish(
            validDnsResponse(buffer.subarray(2, 2 + buffer.readUInt16BE(0))),
          );
        }
      });
      socket.on('end', () => finish(false));
    }
  });
}

export async function waitForDns(address, probe = probeDns, timeout = 30000) {
  const deadline = Date.now() + timeout;
  do {
    const [udp, tcp] = await Promise.all([
      probe(address, 'udp'),
      probe(address, 'tcp'),
    ]);
    if (udp && tcp) return;
    if (Date.now() >= deadline) break;
    await sleep(1000);
  } while (true);
  throw new SetupError(
    `AdGuard did not answer DNS queries over both UDP and TCP at ${address}:53. Initial setup or DNS configuration may be incomplete; check the AdGuard logs and local admin interface.`,
  );
}

export async function startAdguard(address) {
  const apiEnv = readEnvFile('apps/api') ?? {};
  const fileEnv = readEnvFile(DIR) ?? {};
  const username = process.env.ADGUARD_USERNAME || apiEnv.ADGUARD_USERNAME;
  const password = process.env.ADGUARD_PASSWORD || apiEnv.ADGUARD_PASSWORD;
  const port =
    process.env.ADGUARD_ADMIN_PORT || fileEnv.ADGUARD_ADMIN_PORT || '8080';
  const request = createRewriteClient({ port, username, password });
  const docker = run('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (!docker.ok)
    throw new SetupError(
      docker.missing
        ? 'Docker is not installed.'
        : 'Docker is unavailable or access is denied. Check the Docker service and permissions.',
    );
  const envFile = existsSync(join(ROOT, DIR, '.env'))
    ? `${DIR}/.env`
    : `${DIR}/.env.example`;
  const { args, env } = composeOptions(address, process.env, envFile);
  const prefix = args.slice(0, -4);
  const status = run(
    'docker',
    [...prefix, 'ps', '--status', 'running', '-q', SERVICE],
    { env },
  );
  if (!status.ok)
    throw new SetupError('Could not inspect the AdGuard container status.');
  const alreadyRunning = Boolean(status.stdout.trim());
  const result = run('docker', args, { env });
  if (!result.ok) {
    const detail = result.stderr.trim();
    const hint = /address already in use|port is already allocated/i.test(
      detail,
    )
      ? `Port 53 or an administration port is already occupied. Check TCP and UDP listeners on ${address} and the configured loopback ports.`
      : 'Check Docker and AdGuard logs. Existing configuration and data were not removed.';
    throw new SetupError(`Docker could not start AdGuard. ${hint}\n${detail}`);
  }
  const stop = () => {
    const stopped = run('docker', [...prefix, 'stop', SERVICE], { env });
    if (!stopped.ok)
      console.error(
        'Could not stop the AdGuard container started by this workflow.',
      );
  };
  try {
    await waitForDns(address);
    const action = await reconcileRewrite(request, address);
    const deadline = Date.now() + 10000;
    do {
      const [udp, tcp] = await Promise.all([
        verifyDns(address, 'udp'),
        verifyDns(address, 'tcp'),
      ]);
      if (udp && tcp)
        return {
          port,
          action,
          stopIfStarted: alreadyRunning ? () => {} : stop,
        };
      await sleep(500);
    } while (Date.now() < deadline);
    throw new SetupError(
      `AdGuard did not resolve ${LAN_HOSTNAME} to ${address} over both UDP and TCP. Check rewrite settings and DNS filters.`,
    );
  } catch (error) {
    if (!alreadyRunning) stop();
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: { ip: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) {
    console.log('Usage: pnpm adguard:dev [--ip <local LAN IPv4>]');
    return;
  }
  const { name, address } = await selectAddress(networkInterfaces(), values.ip);
  const { port, action } = await startAdguard(address);
  console.log(
    `\nAdGuard DNS rewrite ${action} and verified locally over UDP and TCP.\n\nInterface: ${name}\nLAN IP: ${address}\nDNS: ${address}:53\nHostname: ${LAN_HOSTNAME}\nAdmin: http://localhost:${port}\n\nVerify DNS from a second device; this check ran on the host.`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    const expected =
      error instanceof SetupError || error.code?.startsWith('ERR_PARSE_ARGS');
    console.error(`\n✗ ${expected ? error.message : error.stack}`);
    process.exitCode = 1;
  });
}
