import { randomUUID } from 'node:crypto';
import { expect, test as base, type APIRequestContext } from '@playwright/test';
import { classroomFixture } from '../../apps/api/test/fixtures/classroom-api.mjs';

type Setup = Awaited<ReturnType<typeof classroomFixture>>;
const test = base.extend<{ data: Setup }>({
  data: async ({}, use) => {
    const data = await classroomFixture();
    try {
      await use(data);
    } finally {
      await data.cleanup();
    }
  },
});
const sessions = '/api/sessions';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const payload = (data: Setup) => ({
  title: 'QA Physics',
  capacity: 20,
  admissionMode: 'MANUAL',
  scopeId: data.scopeId,
});
async function login(
  api: APIRequestContext,
  { username, password }: Setup['owner'],
) {
  const result = await api.post('/api/auth/login', {
    data: { username, password },
  });
  expect(result.status()).toBe(200);
  return result;
}
async function create(api: APIRequestContext, data: Setup, extra: object = {}) {
  const result = await api.post(sessions, {
    data: { ...payload(data), ...extra },
  });
  expect(result.status()).toBe(201);
  const body = await result.json();
  expect(body.id).toMatch(uuid);
  return body;
}
async function read(api: APIRequestContext, path: string) {
  const response = await api.get(path);
  expect(response.status()).toBe(200);
  return response.json();
}

test('1. Authentication returns the teacher profile and protected cookies', async ({
  request,
  data,
}) => {
  const denied = await request.post('/api/auth/login', {
    data: { username: data.owner.username, password: 'incorrect' },
  });
  expect(denied.status()).toBe(401);
  expect(await denied.json()).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  expect((await request.storageState()).cookies).toHaveLength(0);
  const anonymous = await request.get(sessions);
  expect(anonymous.status()).toBe(401);
  expect(await anonymous.json()).toMatchObject({ code: 'SESSION_EXPIRED' });
  const result = await login(request, data.owner);
  const profile = {
    id: data.owner.id,
    username: data.owner.username,
    fullName: 'QA Teacher',
    roles: ['TCH'],
  };
  expect(await result.json()).toMatchObject(profile);
  expect(await read(request, '/api/auth/me')).toMatchObject(profile);
  for (const [name, path] of [
    ['staff_access', '/api'],
    ['staff_refresh', '/api/auth'],
  ]) {
    const cookie = (await request.storageState()).cookies.find(
      (c) => c.name === name,
    );
    expect(cookie?.path).toBe(path);
    expect(cookie?.secure).toBe(true);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Strict');
    expect(cookie!.expires).toBeGreaterThan(Date.now() / 1000);
  }
});

test('2. Options return granted scopes and active versioned profiles', async ({
  request,
  data,
}) => {
  await login(request, data.owner);
  expect(await read(request, '/api/scopes')).toEqual([
    { id: data.scopeId, name: 'QA scope', networkSelector: '192.0.2.0/24' },
  ]);
  const profiles = await read(request, '/api/policy-profiles');
  expect(profiles).toContainEqual({
    id: data.profileId,
    name: data.profileName,
    summary: '',
    versionNumber: 1,
  });
  expect(profiles).not.toContainEqual(
    expect.objectContaining({ id: data.versionlessId }),
  );
  await login(request, data.other);
  expect(await read(request, '/api/scopes')).toEqual([]);
  const denied = await request.post(sessions, { data: payload(data) });
  expect(denied.status()).toBe(400);
  expect(await denied.json()).toMatchObject({
    message: 'Select an active network scope',
  });
});

for (const restricted of [false, true]) {
  test(
    '3. Create ' +
      (restricted ? 'with a versioned profile' : 'without restrictions') +
      ' and validate the join URL',
    async ({ request, data }, info) => {
      await login(request, data.owner);
      const policyProfileId = restricted ? data.profileId : null;
      const capacity = restricted ? 150 : 1;
      const row = await create(request, data, { capacity, policyProfileId });
      const expected = {
        ...payload(data),
        capacity,
        policyProfileId,
        policyProfileName: restricted ? data.profileName : null,
        classroomState: 'CREATED',
        sharingState: 'NOT_SHARING',
        networkState: 'NO_RESTRICTIONS',
        openedAt: null,
        endedAt: null,
        participants: [],
      };
      expect(row).toMatchObject(expected);
      expect(row.joinCode).toEqual(expect.stringMatching(/\S+/));
      expect(Date.parse(row.joinCodeExpiresAt)).toBeGreaterThan(
        Date.parse(row.createdAt),
      );
      const url = new URL(row.joinUrl);
      expect(url.origin).toBe(info.config.metadata.webOrigin);
      expect(url.pathname).toBe('/join');
      expect(url.searchParams.get('code')).toBe(row.joinCode);
      expect(await read(request, sessions + '/' + row.id)).toMatchObject(
        expected,
      );
    },
  );
}
test('3. Invalid profiles and out-of-range capacities leave no classroom', async ({
  request,
  data,
}) => {
  await login(request, data.owner);
  for (const patch of [
    { policyProfileId: randomUUID() },
    { policyProfileId: data.versionlessId },
    { capacity: 0 },
    { capacity: 151 },
  ]) {
    const result = await request.post(sessions, {
      data: { ...payload(data), ...patch },
    });
    expect(result.status()).toBe(400);
    expect((await result.json()).message).toMatch(
      'capacity' in patch ? /capacity/i : /profile/i,
    );
  }
  expect(await read(request, sessions)).toEqual([]);
});

test('4. List shows only owned classrooms and conceals join credentials', async ({
  request,
  data,
}) => {
  await login(request, data.owner);
  const row = await create(request, data);
  const list = await read(request, sessions);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ id: row.id, title: row.title, joinCode: '' });
  expect(list[0]).not.toHaveProperty('joinCodeHash');
  expect(JSON.stringify(list)).not.toContain(row.joinCode);
  await login(request, data.other);
  expect(await read(request, sessions)).toEqual([]);
});

test('5. Detail enforces authentication and ownership and handles missing IDs', async ({
  request,
  data,
}) => {
  const unknown = sessions + '/' + randomUUID();
  expect((await request.get(unknown)).status()).toBe(401);
  await login(request, data.owner);
  const row = await create(request, data);
  const path = sessions + '/' + row.id;
  expect(await read(request, path)).toMatchObject({
    ...payload(data),
    id: row.id,
    joinCode: '',
  });
  const missing = await request.get(unknown);
  expect(missing.status()).toBe(404);
  await login(request, data.other);
  const forbidden = await request.get(path);
  expect(forbidden.status()).toBe(404);
  expect(await forbidden.json()).toEqual(await missing.json());
  expect(
    (await request.patch(path, { data: { title: 'Other teacher' } })).status(),
  ).toBe(404);
  expect((await request.delete(path)).status()).toBe(404);
});

test('6. PATCH accepts documented fields and persists only valid edits', async ({
  request,
  data,
}) => {
  await login(request, data.owner);
  const spec = await read(request, '/api/docs-json');
  const schema =
    spec.paths['/api/sessions/{id}'].patch.requestBody.content[
      'application/json'
    ].schema;
  expect(Object.keys(schema.properties).sort()).toEqual([
    'admissionMode',
    'capacity',
    'description',
    'policyProfileId',
    'title',
  ]);
  expect(schema.additionalProperties).toBe(false);
  const row = await create(request, data);
  const path = sessions + '/' + row.id;
  const changes = {
    title: 'Updated lab',
    capacity: 150,
    description: 'Lab B',
    policyProfileId: data.profileId,
    admissionMode: 'AUTO',
  };
  const changed = await request.patch(path, { data: changes });
  expect(changed.status()).toBe(200);
  expect(await changed.json()).toMatchObject(changes);
  for (const invalid of [
    { scopeId: data.scopeId },
    { capacity: 151 },
    { capacity: 0 },
    {},
  ]) {
    const response = await request.patch(path, { data: invalid });
    expect(response.status()).toBe(400);
    expect(await response.json()).toMatchObject({
      statusCode: 400,
      message: expect.any(String),
    });
  }
  expect(await read(request, path)).toMatchObject({
    ...changes,
    scopeId: data.scopeId,
  });
});

test('7. Cancellation persists ENDED, releases the scope and rejects guest admission', async ({
  request,
  playwright,
  data,
}) => {
  await login(request, data.owner);
  const row = await create(request, data);
  const path = sessions + '/' + row.id;
  expect(await read(request, '/api/scopes')).toEqual([]);
  const result = await request.delete(path);
  expect(result.status()).toBe(204);
  expect(await result.text()).toBe('');
  const ended = await read(request, path);
  expect(ended.classroomState).toBe('ENDED');
  expect(Date.parse(ended.endedAt)).toBeGreaterThanOrEqual(
    Date.parse(ended.createdAt),
  );
  const guest = await playwright.request.newContext();
  try {
    const join = await guest.post(
      new URL(sessions + '/join', result.url()).href,
      { data: { displayName: 'QA Guest', code: row.joinCode } },
    );
    expect(join.status()).toBe(409);
    expect(await join.json()).toMatchObject({ code: 'CLASS_ENDED' });
  } finally {
    await guest.dispose();
  }
  expect((await read(request, path)).participants).toEqual([]);
  expect(await read(request, '/api/scopes')).toContainEqual(
    expect.objectContaining({ id: data.scopeId }),
  );
});
