import { expect, test as base, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { classroomFixture } from '../../apps/api/test/fixtures/classroom-api.mjs';
type Fixture = Awaited<ReturnType<typeof classroomFixture>>;
const test = base.extend<{ data: Fixture }>({
  data: async ({}, use) => {
    advance(0);
    const data = await classroomFixture();
    try {
      await use(data);
    } finally {
      advance(0);
      await data.cleanup();
    }
  },
});
function advance(minutes: number) {
  writeFileSync(process.env.PHASE6_CLOCK_FILE!, String(minutes * 60_000));
}
const api = 'http://localhost:4260/api';
const originHeaders = { Origin: 'http://localhost:4186' };
async function form(page: Page, data: Fixture) {
  await page.goto('/login');
  await page.getByLabel('Username or email').fill(data.owner.username);
  await page.getByLabel('Password', { exact: true }).fill(data.owner.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL('**/teacher');
  await page.goto('/teacher/classes/new');
  await expect(
    page.getByRole('combobox', { name: 'Portable network' }),
  ).toHaveValue(data.scopeId);
  await page.getByLabel('Class title').fill('Phase 6 physics');
}
for (const proactive of [true, false])
  test(
    proactive
      ? 'Proactive renewal then real create'
      : 'Sleeping browser renews before real create',
    async ({ page, data }) => {
      await form(page, data);
      const original = await data.db.authSession.findFirstOrThrow({
        where: { userId: data.owner.id },
      });
      expect(
        original.expiresAt.getTime() - original.createdAt.getTime(),
      ).toBeCloseTo(8 * 3600_000, -3);
      const order: string[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST') order.push(new URL(r.url()).pathname);
      });
      const start = Date.now();
      await page.clock.install({ time: start });
      if (proactive) {
        advance(14.1);
        const renewed = page.waitForResponse(
          (r) => r.url() === api + '/auth/refresh' && r.status() === 200,
        );
        await page.clock.fastForward(14.1 * 60_000);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await renewed;
      }
      advance(18);
      await page.clock.setSystemTime(start + 18 * 60_000);
      expect((await page.request.get(api + '/auth/me')).status()).toBe(
        proactive ? 200 : 401,
      );
      await page.getByRole('button', { name: 'Create class' }).dblclick();
      await expect(page.getByText('Class created — not started')).toBeVisible();
      expect(order.filter((p) => p === '/api/sessions')).toHaveLength(1);
      expect(order.indexOf('/api/auth/refresh')).toBeGreaterThanOrEqual(0);
      expect(order.indexOf('/api/auth/refresh')).toBeLessThan(
        order.indexOf('/api/sessions'),
      );
      expect(
        await data.db.classroomSession.count({
          where: { teacherId: data.owner.id, title: 'Phase 6 physics' },
        }),
      ).toBe(1);
      const current = await data.db.authSession.findUniqueOrThrow({
        where: { id: original.id },
        include: { tokens: true },
      });
      expect(current.expiresAt).toEqual(original.expiresAt);
      expect(current.tokens).toHaveLength(2);
    },
  );

test('Interrupted creates are not replayed and concurrent tabs cannot occupy the same scope', async ({
  page,
  context,
  data,
}) => {
  await form(page, data);
  const button = page.getByRole('button', { name: 'Create class' });
  let writes = 0;
  let reached = false;
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    writes++;
    if (reached) expect((await route.fetch()).status()).toBe(201);
    await route.abort();
  });
  const count = () =>
    data.db.classroomSession.count({ where: { teacherId: data.owner.id } });
  await button.click();
  await expect(button).toBeEnabled();
  expect(await count()).toBe(0);
  reached = true;
  await button.click();
  await expect(button).toBeEnabled();
  expect(await count()).toBe(1);
  expect(writes).toBe(2);
  await page.unroute('**/api/sessions');
  const row = await data.db.classroomSession.findFirstOrThrow({
    where: { teacherId: data.owner.id },
  });
  expect(
    (await page.request.delete(api + '/sessions/' + row.id)).status(),
  ).toBe(204);
  const second = await context.newPage();
  for (const tab of [page, second]) {
    await tab.goto('/teacher/classes/new');
    await expect(
      tab.getByRole('combobox', { name: 'Portable network' }),
    ).toHaveValue(data.scopeId);
    await tab.getByLabel('Class title').fill('Concurrent physics');
  }
  const outcomes = [page, second].map((tab) =>
    tab.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === api + '/sessions',
    ),
  );
  await Promise.all(
    [page, second].map((tab) =>
      tab.getByRole('button', { name: 'Create class' }).click(),
    ),
  );
  expect((await Promise.all(outcomes)).map((r) => r.status()).sort()).toEqual([
    201, 409,
  ]);
  expect(
    await data.db.classroomSession.count({
      where: { scopeId: data.scopeId, classroomState: 'CREATED' },
    }),
  ).toBe(1);
});

test('real LiveKit frames across renewal, authority changes, recovery and explicit closure', async ({
  page,
  browser,
  data,
}) => {
  const guestContext = await browser.newContext({
    extraHTTPHeaders: { Origin: 'http://localhost:4186' },
  });
  const guest = await guestContext.newPage();
  const teacher = data.owner;
  const signIn = async () => {
    const r = await page.request.post(api + '/auth/login', {
      headers: originHeaders,
      data: { username: teacher.username, password: teacher.password },
    });
    expect(r.status()).toBe(200);
  };
  try {
    await form(page, data);
    const create = await page.request.post(api + '/sessions', {
      headers: originHeaders,
      data: {
        title: 'Phase 6 video',
        scopeId: data.scopeId,
        capacity: 3,
        admissionMode: 'AUTO',
      },
    });
    expect(create.status()).toBe(201);
    const { id, joinCode } = await create.json();
    // Fixture opens the classroom because this phase measures admission and media.
    await data.db.classroomSession.update({
      where: { id },
      data: { classroomState: 'OPEN', openedAt: new Date() },
    });
    const url = api + '/sessions/' + id;
    const start = await page.request.post(url + '/actions', {
      headers: originHeaders,
      data: { action: 'START_BROADCAST', operationId: 'phase6-start' },
    });
    expect(start.ok()).toBe(true);
    const join = await guest.request.post(api + '/sessions/join', {
      headers: originHeaders,
      data: { code: joinCode, displayName: 'Viewer' },
    });
    expect((await join.json()).admissionState).toBe('ADMITTED');
    expect(
      (
        await guest.request.post(url + '/participant-session', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(200);
    const grants = await Promise.all([
      page.request.post(url + '/media-token', { headers: originHeaders }),
      guest.request.post(url + '/media-token/subscribe', {
        headers: originHeaders,
      }),
    ]);
    await guest.goto('http://localhost:4186/');
    for (const [i, tab] of [page, guest].entries()) {
      expect(grants[i].ok()).toBe(true);
      await tab.evaluate(
        async ({ grant, publish }) => {
          const modulePath = '/src/test/phase6-livekit-probe.ts';
          const { connectProbe } = await import(modulePath);
          await connectProbe(grant, publish);
        },
        { grant: await grants[i].json(), publish: i === 0 },
      );
    }
    const snapshot = (tab: Page) =>
      tab.evaluate(() => {
        const { room, frames, sid } = (
          window as unknown as {
            mediaProbe: {
              room: { state: string };
              frames: number;
              sid: string;
            };
          }
        ).mediaProbe;
        return { state: room.state, frames, sid };
      });
    const originalSid = (await snapshot(page)).sid;
    async function frames(label: string) {
      const before = (await snapshot(guest)).frames;
      await expect
        .poll(async () => (await snapshot(guest)).frames, { timeout: 8000 })
        .toBeGreaterThan(before + 2);
      const received = await snapshot(guest);
      expect(received.sid).toBe(originalSid);
      expect(received.state).toBe('connected');
      expect((await snapshot(page)).state).toBe('connected');
      console.log(
        'RTC',
        label,
        received.state,
        received.frames,
        'frames; same publication',
      );
    }
    await frames('baseline');
    advance(18);
    expect((await page.request.get(api + '/auth/me')).status()).toBe(401);
    const renewed = await page.evaluate(async () => {
      const path = '/src/shared/lib/api-client.ts';
      const { staffApiFetch } = await import(path);
      return (await staffApiFetch('/auth/me')).status;
    });
    expect(renewed).toBe(200);
    await frames('renewed');
    advance(481);
    expect((await page.request.get(url)).status()).toBe(401);
    expect(
      (
        await page.request.post(api + '/auth/refresh', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(401);
    await frames('expired');
    // LiveKit uses real time to validate room management tokens.
    // Start the next staff session with the API clock back in sync.
    advance(0);
    await signIn();
    expect((await page.request.get(url)).status()).toBe(200);
    await frames('reauthenticated');
    expect(
      (
        await page.request.post(api + '/auth/logout', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(204);
    expect(
      (
        await page.request.post(url + '/media-token', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(401);
    await frames('logout');
    await signIn();
    await data.db.authSession.updateMany({
      where: { userId: teacher.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    expect(
      (
        await page.request.post(url + '/media-token', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(401);
    await frames('revoked');
    await signIn();
    await data.db.user.update({
      where: { id: teacher.id },
      data: { accountStatus: 'DISABLED' },
    });
    expect(
      (
        await page.request.post(url + '/media-token', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(401);
    await frames('disabled');
    await data.db.user.update({
      where: { id: teacher.id },
      data: { accountStatus: 'ACTIVE' },
    });
    await data.db.userRole.updateMany({
      where: { userId: teacher.id },
      data: { revokedAt: new Date(), revokedBy: teacher.id },
    });
    expect(
      (
        await page.request.post(url + '/media-token', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(403);
    await frames('role removed');
    await data.db.userRole.updateMany({
      where: { userId: teacher.id },
      data: { revokedAt: null, revokedBy: null },
    });
    const end = await page.request.post(url + '/media/close', {
      headers: originHeaders,
      data: { operationId: 'phase6-close' },
    });
    expect((await end.json()).classroomState).toBe('ENDED');
    for (const tab of [page, guest])
      await expect
        .poll(async () => (await snapshot(tab)).state)
        .toBe('disconnected');
    console.log('RTC explicit closure: both disconnected');
    expect(
      (
        await page.request.post(url + '/media-token', {
          headers: originHeaders,
        })
      ).status(),
    ).toBe(409);
  } finally {
    await guestContext.close();
    const classroomSession = { teacherId: teacher.id };
    await data.db.auditEvent.deleteMany({ where: { classroomSession } });
    await data.db.classOperation.deleteMany({ where: { classroomSession } });
    await data.db.broadcastSession.deleteMany({ where: { classroomSession } });
  }
});
