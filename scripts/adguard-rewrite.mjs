import { createSocket } from 'node:dgram';
import { connect, isIPv4 } from 'node:net';
import { SetupError } from './dev-env.mjs';

export const LAN_HOSTNAME = 'classroomcast.test';

export function rewritePlan(records, address) {
  if (!Array.isArray(records))
    throw new SetupError('AdGuard returned an invalid rewrite list.');
  const matching = records.filter(
    (r) =>
      typeof r.domain === 'string' &&
      r.domain.replace(/\.$/, '').toLowerCase() === LAN_HOSTNAME,
  );
  if (matching.length > 1)
    throw new SetupError(
      `Multiple rewrites exist for ${LAN_HOSTNAME}; resolve the conflict in AdGuard before continuing.`,
    );
  const entry = { domain: LAN_HOSTNAME, answer: address, enabled: true };
  if (!matching.length)
    return { method: 'POST', path: '/control/rewrite/add', body: entry };
  const current = matching[0];
  if (current.enabled === false)
    throw new SetupError(
      `The existing ${LAN_HOSTNAME} rewrite is disabled; resolve it in AdGuard before continuing.`,
    );
  if (!isIPv4(current.answer))
    throw new SetupError(
      `An incompatible rewrite exists for ${LAN_HOSTNAME}; resolve it in AdGuard before continuing.`,
    );
  if (current.answer === address) return null;
  return {
    method: 'PUT',
    path: '/control/rewrite/update',
    body: { target: current, update: entry },
  };
}

export function createRewriteClient({
  port,
  username,
  password,
  fetchImpl = fetch,
}) {
  if (!username || !password)
    throw new SetupError(
      'Set ADGUARD_USERNAME and ADGUARD_PASSWORD in the server-only apps/api/.env or the process environment.',
    );
  if (!/^\d+$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535)
    throw new SetupError('Invalid ADGUARD_ADMIN_PORT.');
  const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  return async (method, path, body) => {
    let response;
    try {
      response = await fetchImpl(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          authorization,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
    } catch {
      throw new SetupError(
        'Cannot reach the local AdGuard management API. Check the container and admin port.',
      );
    }
    if (response.status === 401 || response.status === 403)
      throw new SetupError(
        'AdGuard authentication failed. Check the server-only credentials.',
      );
    if (!response.ok)
      throw new SetupError(
        `AdGuard management API returned HTTP ${response.status}.`,
      );
    if (method !== 'GET') return;
    try {
      return await response.json();
    } catch {
      throw new SetupError('AdGuard returned an invalid API response.');
    }
  };
}

export async function reconcileRewrite(request, address) {
  const settings = await request('GET', '/control/rewrite/settings');
  if (!settings || settings.enabled !== true)
    throw new SetupError(
      'AdGuard DNS rewrites are disabled. Enable them in its local admin UI.',
    );
  const action = rewritePlan(
    await request('GET', '/control/rewrite/list'),
    address,
  );
  if (action) await request(action.method, action.path, action.body);
  const remaining = rewritePlan(
    await request('GET', '/control/rewrite/list'),
    address,
  );
  if (remaining)
    throw new SetupError('AdGuard did not retain the requested DNS rewrite.');
  return action ? 'updated' : 'unchanged';
}

const question = Buffer.from(
  'cafe010000010000000000000d636c617373726f6f6d6361737404746573740000010001',
  'hex',
);
export function dnsAnswerMatches(packet, expected) {
  try {
    if (
      packet.length < 12 ||
      packet.readUInt16BE(0) !== 0xcafe ||
      !(packet[2] & 0x80) ||
      packet[3] & 15
    )
      return false;
    let offset = 12;
    const skipName = () => {
      for (;;) {
        const byte = packet.readUInt8(offset++);
        if (!byte) return;
        if ((byte & 0xc0) === 0xc0) {
          offset++;
          return;
        }
        if (byte & 0xc0) throw new Error('Invalid DNS name');
        offset += byte;
        if (offset > packet.length) throw new Error('Invalid DNS name');
      }
    };
    for (let i = 0; i < packet.readUInt16BE(4); i++) {
      skipName();
      offset += 4;
    }
    for (let i = 0; i < packet.readUInt16BE(6); i++) {
      skipName();
      const type = packet.readUInt16BE(offset),
        klass = packet.readUInt16BE(offset + 2),
        len = packet.readUInt16BE(offset + 8);
      offset += 10;
      if (offset + len > packet.length) return false;
      if (
        type === 1 &&
        klass === 1 &&
        len === 4 &&
        Array.from(packet.subarray(offset, offset + 4)).join('.') === expected
      )
        return true;
      offset += len;
    }
  } catch {
    return false;
  }
  return false;
}

export function verifyDns(address, transport, timeout = 2000, port = 53) {
  return new Promise((resolve) => {
    let socket,
      done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (transport === 'udp') socket.close();
      else socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeout);
    if (transport === 'udp') {
      socket = createSocket('udp4');
      socket.on('error', () => finish(false));
      socket.on('message', (data, remote) => {
        if (remote.address === address && remote.port === port)
          finish(dnsAnswerMatches(data, address));
      });
      socket.send(question, port, address);
    } else {
      socket = connect({ host: address, port });
      let data = Buffer.alloc(0);
      socket.on('error', () => finish(false));
      socket.on('connect', () => {
        const size = Buffer.alloc(2);
        size.writeUInt16BE(question.length);
        socket.write(Buffer.concat([size, question]));
      });
      socket.on('data', (part) => {
        data = Buffer.concat([data, part]);
        if (data.length >= 2 && data.length >= 2 + data.readUInt16BE(0))
          finish(
            dnsAnswerMatches(
              data.subarray(2, 2 + data.readUInt16BE(0)),
              address,
            ),
          );
      });
      socket.on('end', () => finish(false));
    }
  });
}
