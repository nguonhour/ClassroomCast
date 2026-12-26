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
