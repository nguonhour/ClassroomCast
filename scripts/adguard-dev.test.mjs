import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  chooseAdguardAddress,
  composeOptions,
  validDnsResponse,
  waitForDns,
} from './adguard-dev.mjs';

const v4 = (address, internal = false) => [
  { family: 'IPv4', address, internal },
];
const interfaces = {
  lo: v4('127.0.0.1', true),
  wlo1: v4('192.168.1.9'),
  docker0: v4('172.17.0.1'),
  tun0: v4('10.8.0.1'),
};

test('detects eligible LAN and rejects virtual and invalid overrides', () => {
  assert.deepEqual(chooseAdguardAddress(interfaces), {
    name: 'wlo1',
    address: '192.168.1.9',
  });
  assert.equal(chooseAdguardAddress(interfaces, '192.168.1.9').name, 'wlo1');
  for (const address of ['172.17.0.1', '10.8.0.1', '127.0.0.1', 'bad']) {
    assert.throws(
      () => chooseAdguardAddress(interfaces, address),
      /eligible local LAN/,
    );
  }
  assert.throws(
    () => chooseAdguardAddress({ docker0: interfaces.docker0 }),
    /No eligible/,
  );
  assert.throws(
    () => chooseAdguardAddress({ ...interfaces, eno1: v4('10.1.1.2') }),
    /Several LAN/,
  );
});

test('passes each selected address to only the AdGuard compose service', () => {
  const first = composeOptions(
    '192.168.1.9',
    { ADGUARD_DNS_BIND_IP: '192.168.1.4' },
    'infrastructure/adguard/.env',
  );
  const next = composeOptions(
    '10.1.1.2',
    {},
    'infrastructure/adguard/.env.example',
  );
  assert.equal(first.env.ADGUARD_DNS_BIND_IP, '192.168.1.9');
  assert.equal(next.env.ADGUARD_DNS_BIND_IP, '10.1.1.2');
  assert.deepEqual(first.args.slice(-4), [
    'up',
    '-d',
    '--no-deps',
    'adguard-home',
  ]);
  assert.ok(!first.args.includes('--force-recreate'));
  assert.ok(!first.args.includes('down'));
});

test('checks a correlated successful or negative DNS response', () => {
  const response = Buffer.from('cafe81830001000000000000', 'hex');
  assert.equal(validDnsResponse(response), true);
  assert.equal(
    validDnsResponse(Buffer.from('cafe81820001000000000000', 'hex')),
    false,
  );
  assert.equal(
    validDnsResponse(Buffer.from('beef81830001000000000000', 'hex')),
    false,
  );
  assert.equal(validDnsResponse(Buffer.alloc(2)), false);
});

test('readiness requires replies from both transports', async () => {
  const calls = [];
  await waitForDns(
    '192.168.1.9',
    async (ip, protocol) => {
      calls.push([ip, protocol]);
      return true;
    },
    0,
  );
  assert.deepEqual(calls, [
    ['192.168.1.9', 'udp'],
    ['192.168.1.9', 'tcp'],
  ]);
  await assert.rejects(
    waitForDns('192.168.1.9', async (_ip, protocol) => protocol === 'udp', 0),
    /both UDP and TCP/,
  );
});

test('reconciles only the hostname rewrite and keeps unrelated entries', async () => {
  const { reconcileRewrite, LAN_HOSTNAME } =
    await import('./adguard-rewrite.mjs');
  const entries = [
    { domain: 'other.test', answer: '192.0.2.1', enabled: true },
  ];
  const actions = [];
  const request = async (method, path, body) => {
    actions.push([method, path]);
    if (path === '/control/rewrite/settings') return { enabled: true };
    if (path === '/control/rewrite/list') return structuredClone(entries);
    if (method === 'POST') entries.push(body);
    if (method === 'PUT')
      entries[entries.findIndex((entry) => entry.domain === LAN_HOSTNAME)] =
        body.update;
  };
  assert.equal(await reconcileRewrite(request, '192.168.1.9'), 'updated');
  assert.equal(entries.length, 2);
  const writes = () => actions.filter(([method]) => method !== 'GET').length;
  assert.equal(writes(), 1);
  assert.equal(await reconcileRewrite(request, '192.168.1.9'), 'unchanged');
  assert.equal(writes(), 1);
  assert.equal(await reconcileRewrite(request, '192.168.1.10'), 'updated');
  assert.equal(entries[1].answer, '192.168.1.10');
  assert.equal(entries[0].answer, '192.0.2.1');
});

test('rejects conflicting records, disabled rewrites and bad API credentials', async () => {
  const { rewritePlan, reconcileRewrite, createRewriteClient } =
    await import('./adguard-rewrite.mjs');
  const record = { domain: 'classroomcast.test', answer: '192.168.1.1' };
  assert.throws(
    () => rewritePlan([record, record], '192.168.1.9'),
    /Multiple rewrites/,
  );
  assert.throws(
    () => rewritePlan([{ ...record, answer: 'other.test' }], '192.168.1.9'),
    /incompatible/,
  );
  await assert.rejects(
    reconcileRewrite(async () => ({ enabled: false }), '192.168.1.9'),
    /disabled/,
  );
  const request = createRewriteClient({
    port: 8080,
    username: 'test',
    password: 'secret',
    fetchImpl: async () => ({ ok: false, status: 401 }),
  });
  await assert.rejects(
    request('GET', '/control/rewrite/list'),
    /authentication failed/,
  );
});

test('checks that DNS responses contain the selected IPv4 address', async () => {
  const { dnsAnswerMatches } = await import('./adguard-rewrite.mjs');
  const packet = Buffer.from(
    'cafe818000010001000000000d636c617373726f6f6d6361737404746573740000010001c00c000100010000001e0004c0a80109',
    'hex',
  );
  assert.equal(dnsAnswerMatches(packet, '192.168.1.9'), true);
  assert.equal(dnsAnswerMatches(packet, '192.168.1.10'), false);
  assert.equal(dnsAnswerMatches(packet.subarray(0, 20), '192.168.1.9'), false);
});

test('verifies exact DNS answers over real UDP and TCP sockets', async () => {
  const { createServer } = await import('node:net');
  const { createSocket } = await import('node:dgram');
  const { once } = await import('node:events');
  const { verifyDns } = await import('./adguard-rewrite.mjs');
  const answer = (query) => {
    const header = Buffer.from(query.subarray(0, 12));
    header[2] = 0x81;
    header[3] = 0x80;
    header.writeUInt16BE(1, 6);
    return Buffer.concat([
      header,
      query.subarray(12),
      Buffer.from('c00c000100010000001e00047f000001', 'hex'),
    ]);
  };
  const tcp = createServer((socket) => {
    socket.once('data', (data) => {
      const response = answer(data.subarray(2));
      const length = Buffer.alloc(2);
      length.writeUInt16BE(response.length);
      socket.end(Buffer.concat([length, response]));
    });
  });
  tcp.listen(0, '127.0.0.1');
  await once(tcp, 'listening');
  const port = tcp.address().port;
  const udp = createSocket('udp4');
  udp.on('message', (query, remote) =>
    udp.send(answer(query), remote.port, remote.address),
  );
  udp.bind(port, '127.0.0.1');
  await once(udp, 'listening');
  try {
    assert.equal(await verifyDns('127.0.0.1', 'udp', 1000, port), true);
    assert.equal(await verifyDns('127.0.0.1', 'tcp', 1000, port), true);
  } finally {
    udp.close();
    tcp.close();
  }
});
