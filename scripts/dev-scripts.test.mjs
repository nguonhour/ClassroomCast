import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { findEnvProblems } from './dev-env.mjs';
import { chooseAddress, lanCandidates, lanEnvironment } from './dev-lan.mjs';
import { fillEnv, setEnvValue } from './dev-setup.mjs';

const v4 = (address, internal = false) => [
  { family: 'IPv4', address, internal },
];
const laptop = {
  lo: v4('127.0.0.1', true),
  wlo1: [
    ...v4('192.0.2.10'),
    { family: 'IPv6', address: 'fe80::1', internal: false },
  ],
  docker0: v4('172.17.0.1'),
  'br-dc120ee64cdd': v4('172.19.0.1'),
  veth2761a08: v4('169.254.3.4'),
  tun0: v4('10.8.0.2'),
  tailscale0: v4('100.100.1.1'),
};

test('finds the Wi-Fi address and ignores Docker, VPN and loopback', () => {
  assert.deepEqual(chooseAddress(laptop), {
    name: 'wlo1',
    address: '192.0.2.10',
  });
});

test('accepts a real network that overlaps the Docker address range', () => {
  const hotspot = { ...laptop, wlo1: v4('172.20.10.8') };
  assert.equal(chooseAddress(hotspot).address, '172.20.10.8');
});

test('stops and shows --ip when several networks are connected', () => {
  const docked = { ...laptop, eno2: v4('10.0.0.5') };
  assert.equal(lanCandidates(docked).length, 2);
  assert.throws(() => chooseAddress(docked), /192\.0\.2\.10[\s\S]*--ip/);
  assert.equal(chooseAddress(docked, '10.0.0.5').name, 'eno2');
});

test('rejects an address this computer does not have', () => {
  for (const ip of ['192.168.1.4', '127.0.0.1', 'not-an-ip', '']) {
    assert.throws(() => chooseAddress(laptop, ip), /not an address of this/);
  }
});

test('stops when there is no LAN', () => {
  assert.throws(
    () => chooseAddress({ lo: laptop.lo, docker0: laptop.docker0 }),
    /No LAN address/,
  );
});

test('builds every address-dependent value from one address', () => {
  const proxyToken = 'per-run-proxy-token';
  const env = lanEnvironment('10.1.2.3', proxyToken);
  assert.equal(env.WEB_ORIGIN, 'https://10.1.2.3');
  assert.equal(env.LIVEKIT_PUBLIC_URL, 'wss://10.1.2.3/livekit');
  assert.equal(env.LIVEKIT_URL, 'ws://localhost:7880');
  assert.equal(env.VITE_LIVEKIT_URL, 'wss://10.1.2.3/livekit');
  assert.equal(env.DEV_PUBLIC_HOST, '10.1.2.3');
  assert.equal(env.DEV_PROXY_TOKEN, proxyToken);
});

test('setup fills empty secrets and shares the LiveKit secret', () => {
  const filled = fillEnv(
    'STAFF_JWT_SECRET=\nJOIN_CODE_SECRET=\nLIVEKIT_API_SECRET=\n',
    'LIVEKIT_API_SECRET=\nLIVEKIT_NODE_IP=YOUR_LAN_IP_ADDRESS\n',
  );
  const api = parseEnv(filled.apiText);
  const docker = parseEnv(filled.dockerText);
  assert.match(api.STAFF_JWT_SECRET, /^[0-9a-f]{64}$/);
  assert.notEqual(api.STAFF_JWT_SECRET, api.JOIN_CODE_SECRET);
  assert.equal(api.LIVEKIT_API_SECRET, docker.LIVEKIT_API_SECRET);
  assert.equal(docker.LIVEKIT_NODE_IP, '127.0.0.1');
  assert.ok(!filled.changes.join().includes(api.LIVEKIT_API_SECRET));
});

test('setup never replaces existing values', () => {
  const api = 'STAFF_JWT_SECRET=a\nJOIN_CODE_SECRET=b\nLIVEKIT_API_SECRET=c\n';
  const docker = 'LIVEKIT_API_SECRET=d\nLIVEKIT_NODE_IP=192.168.1.4\n';
  const filled = fillEnv(api, docker);
  assert.equal(filled.apiText, api);
  assert.equal(filled.dockerText, docker);
  assert.deepEqual(filled.changes, []);
});

test('setEnvValue keeps other lines and appends a missing key', () => {
  assert.equal(
    setEnvValue('# note\nA=1\nB=2\n', 'A', '$&'),
    '# note\nA=$&\nB=2\n',
  );
  assert.equal(setEnvValue('A=1', 'B', '2'), 'A=1\nB=2\n');
});

test('reports a secret mismatch without printing the secret', () => {
  const api = {
    STAFF_JWT_SECRET: 'x',
    JOIN_CODE_SECRET: 'x',
    LIVEKIT_API_KEY: 'devkey',
    LIVEKIT_API_SECRET: 'first-secret',
  };
  const docker = {
    LIVEKIT_API_KEY: 'devkey',
    LIVEKIT_API_SECRET: 'second-secret',
    LIVEKIT_NODE_IP: '127.0.0.1',
  };
  const problems = findEnvProblems({ web: {}, api, docker });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /LIVEKIT_API_SECRET differs/);
  assert.doesNotMatch(problems[0], /first-secret|second-secret/);
});

test('hostname mode keeps HTTPS and signaling on the same hostname', () => {
  const env = lanEnvironment('classroomcast.test', 'token');
  assert.equal(env.WEB_ORIGIN, 'https://classroomcast.test');
  assert.equal(env.DEV_PUBLIC_HOST, 'classroomcast.test');
  assert.equal(env.LIVEKIT_PUBLIC_URL, 'wss://classroomcast.test/livekit');
  assert.equal(env.VITE_LIVEKIT_URL, 'wss://classroomcast.test/livekit');
});

test('macOS style Wi-Fi and virtual interfaces use the shared candidate filter', () => {
  const mac = {
    en0: v4('192.0.2.20'),
    utun4: v4('10.2.0.2'),
    bridge0: v4('192.0.2.1'),
  };
  assert.deepEqual(chooseAddress(mac), { name: 'en0', address: '192.0.2.20' });
  assert.throws(() => chooseAddress(mac, '10.2.0.2'), /not an address/);
});

test('certificate validation requires the hostname SAN', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { certificateProblem, requestStatus } = await import('./dev-lan.mjs');
  const { createServer } = await import('node:https');
  const { once } = await import('node:events');
  const dir = mkdtempSync(join(tmpdir(), 'classroomcast-cert-test-'));
  try {
    const cert = join(dir, 'cert.pem');
    const key = join(dir, 'key.pem');
    const created = spawnSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        key,
        '-out',
        cert,
        '-days',
        '1',
        '-subj',
        '/CN=classroomcast.test',
        '-addext',
        'subjectAltName=DNS:classroomcast.test',
      ],
      { stdio: 'ignore' },
    );
    assert.equal(created.status, 0, 'openssl must create the test certificate');
    const pem = readFileSync(cert);
    assert.equal(certificateProblem(pem, pem, 'classroomcast.test'), null);
    assert.match(certificateProblem(pem, pem, '192.0.2.2'), /does not cover/);
    assert.match(certificateProblem(pem, pem, 'other.test'), /does not cover/);
    let receivedHost;
    const server = createServer(
      { key: readFileSync(key), cert: pem },
      (request, response) => {
        receivedHost = request.headers.host;
        response.writeHead(200).end();
      },
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      assert.equal(
        await requestStatus(
          '127.0.0.1',
          server.address().port,
          '/',
          pem,
          'classroomcast.test',
        ),
        '200',
      );
      assert.equal(receivedHost, 'classroomcast.test');
      assert.notEqual(
        await requestStatus(
          '127.0.0.1',
          server.address().port,
          '/',
          pem,
          'other.test',
        ),
        '200',
      );
    } finally {
      server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
