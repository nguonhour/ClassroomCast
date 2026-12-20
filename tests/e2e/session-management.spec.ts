import { expect, test, type Page } from '@playwright/test';
import { withBrowserStaff } from '../../apps/api/test/fixtures/browser-staff.mjs';

const AUTH_METADATA_KEY = 'classroomcast.staff.auth-metadata';
type BrowserStaffDatabase = Parameters<
  Parameters<typeof withBrowserStaff>[0]
>[1];

async function signInThroughForm(
  page: Page,
  account: { username: string; password: string },
) {
  await page.goto('/login');
  await page.getByLabel('Username or email').fill(account.username);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function synchronizeSessionMetadata(page: Page): Promise<void> {
  const metadata = await page.evaluate(async () => {
    const modulePath = '/src/shared/lib/api-client.ts';
    const { apiFetch } = (await import(
      modulePath
    )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
    const response = await apiFetch('/auth/me');
    if (!response.ok) {
      throw new Error(`Profile request failed with ${response.status}.`);
    }
    const profile = (await response.json()) as {
      accessExpiresAt: string;
      sessionExpiresAt: string;
      serverTime: string;
    };
    return {
      accessExpiresAt: profile.accessExpiresAt,
      sessionExpiresAt: profile.sessionExpiresAt,
      serverTime: profile.serverTime,
    };
  });
  await page.evaluate(
    ({ key, metadata }) => {
      const current = localStorage.getItem(key);
      if (!current) throw new Error('Expected staff expiry metadata.');
      const snapshot = JSON.parse(current) as {
        metadata: typeof metadata;
        revision: string;
        receivedAt: number;
      };
      snapshot.metadata = metadata;
      snapshot.revision = `phase5:${Date.now()}`;
      snapshot.receivedAt = Date.now();
      const next = JSON.stringify(snapshot);
      localStorage.setItem(key, next);
      window.dispatchEvent(
        new StorageEvent('storage', { key, newValue: next }),
      );
    },
    { key: AUTH_METADATA_KEY, metadata },
  );
}

async function createClassroom(
  page: Page,
  scopeId: string,
): Promise<{ id: string; joinCode: string }> {
  return page.evaluate(async (scopeId) => {
    const modulePath = '/src/shared/lib/api-client.ts';
    const { staffApiFetch } = (await import(
      modulePath
    )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
    const response = await staffApiFetch('/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Recovered classroom',
        capacity: 24,
        admissionMode: 'MANUAL',
        scopeId,
        policyProfileId: null,
      }),
    });
    if (!response.ok) {
      throw new Error(`Classroom creation failed with ${response.status}.`);
    }
    return response.json() as Promise<{ id: string; joinCode: string }>;
  }, scopeId);
}

async function prepareTeacherAndScope(
  db: BrowserStaffDatabase,
  username: string,
): Promise<{ userId: string; scopeId: string }> {
  const user = await db.user.findUniqueOrThrow({ where: { username } });
  const role = await db.role.upsert({
    where: { code: 'TCH' },
    update: {},
    create: { code: 'TCH', name: 'Teacher', status: 'ACTIVE' },
  });
  await db.userRole.create({
    data: { userId: user.id, roleId: role.id, assignedBy: user.id },
  });
  const scope = await db.enforcementScope.create({
    data: {
      name: `phase5-${user.id}`,
      adapterType: 'TEST',
      networkSelector: 'phase5-e2e',
      status: 'ACTIVE',
    },
  });
  await db.userScopeGrant.create({
    data: { userId: user.id, scopeId: scope.id, grantedBy: user.id },
  });
  return { userId: user.id, scopeId: scope.id };
}

async function cleanupTeacherData(
  db: BrowserStaffDatabase,
  userId: string,
  scopeId: string,
  classroomId?: string,
): Promise<void> {
  if (classroomId) {
    await db.participant.deleteMany({
      where: { classroomSessionId: classroomId },
    });
    await db.auditEvent.deleteMany({
      where: { classroomSessionId: classroomId },
    });
    await db.classOperation.deleteMany({
      where: { classroomSessionId: classroomId },
    });
    await db.broadcastSession.deleteMany({
      where: { classroomSessionId: classroomId },
    });
    await db.classroomSession.deleteMany({ where: { id: classroomId } });
  }
  await db.userScopeGrant.deleteMany({ where: { userId, scopeId } });
  await db.enforcementScope.delete({ where: { id: scopeId } });
}

test('session management revokes another active session and confirms the current one', async ({
  page,
}) => {
  await withBrowserStaff(async (account, db) => {
    await signInThroughForm(page, account);
    await expect(page).toHaveURL(/\/access-denied$/);
    await page.goto('/account/sessions');
    await expect(
      page.getByRole('heading', { name: 'Staff sessions' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'This session' }),
    ).toBeVisible();

    const user = await db.user.findUniqueOrThrow({
      where: { username: account.username },
    });
    const first = await db.authSession.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    const secondLogin = await page.evaluate(async (credentials) => {
      const modulePath = '/src/features/auth/auth-api.ts';
      const { loginStaff } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/features/auth/auth-api.js');
      return loginStaff(credentials);
    }, account);
    expect(secondLogin.status).toBe('ok');
    await page.reload();

    await expect
      .poll(async () =>
        db.authSession.count({ where: { userId: user.id, revokedAt: null } }),
      )
      .toBeGreaterThanOrEqual(2);
    await expect(
      page.getByRole('button', { name: 'Revoke session' }),
    ).toBeVisible();
    expect(await page.getByText(first.id, { exact: true }).count()).toBe(0);

    const revokeResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' &&
        response.url().includes('/api/auth/sessions/'),
    );
    await page.getByRole('button', { name: 'Revoke session' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Revoke session' }).click();
    expect((await revokeResponse).status()).toBe(204);

    await expect(page.getByRole('heading', { name: 'Revoked' })).toBeVisible();
    const oldSession = await db.authSession.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(oldSession.revokedAt).not.toBeNull();
  });
});

test('warning syncs across tabs and reauthentication returns to the existing classroom', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account, db) => {
    const { userId, scopeId } = await prepareTeacherAndScope(
      db,
      account.username,
    );
    let classroomId: string | undefined;
    let second: Page | undefined;
    try {
      await signInThroughForm(page, account);
      await expect(page).toHaveURL(/\/teacher$/);
      const classroom = await createClassroom(page, scopeId);
      classroomId = classroom.id;
      const startedAt = new Date();
      await db.classroomSession.update({
        where: { id: classroom.id },
        data: { classroomState: 'OPEN', openedAt: startedAt },
      });
      const broadcast = await db.broadcastSession.create({
        data: {
          classroomSessionId: classroom.id,
          sfuRoomReference: `classroom-${classroom.id}`,
          broadcastState: 'BROADCASTING',
          publicationVersion: 1,
          startedAt,
        },
      });
      await page.goto(`/teacher/classes/${classroom.id}`);
      await expect(
        page.getByRole('heading', { name: 'Recovered classroom' }),
      ).toBeVisible();

      const session = await db.authSession.findFirstOrThrow({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
      await page.clock.install();
      const deadline = new Date(Date.now() + 4 * 60_000 + 55_000);
      await db.authSession.update({
        where: { id: session.id },
        data: { expiresAt: deadline },
      });
      await synchronizeSessionMetadata(page);

      second = await context.newPage();
      await second.goto(`/teacher/classes/${classroom.id}`);
      await expect(
        page.getByRole('region', { name: 'Your sign-in is ending soon' }),
      ).toBeVisible();
      await expect(
        second.getByRole('region', { name: 'Your sign-in is ending soon' }),
      ).toBeVisible();

      await page.getByRole('button', { name: 'Sign in again' }).click();
      await expect(page).toHaveURL(/\/login$/);
      await page.getByLabel('Username or email').fill(account.username);
      await page.getByLabel('Password', { exact: true }).fill(account.password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();

      await page.waitForURL(`**/teacher/classes/${classroom.id}`);
      await expect(
        page.getByRole('heading', { name: 'Recovered classroom' }),
      ).toBeVisible();
      await expect(
        second.getByRole('region', { name: 'Your sign-in is ending soon' }),
      ).toBeHidden();
      expect(
        await db.classroomSession.count({ where: { teacherId: userId } }),
      ).toBe(1);
      expect(
        await db.broadcastSession.findUniqueOrThrow({
          where: { id: broadcast.id },
        }),
      ).toMatchObject({ broadcastState: 'BROADCASTING', endedAt: null });
    } finally {
      await second?.close();
      await cleanupTeacherData(db, userId, scopeId, classroomId);
    }
  });
});

test('absolute session expiry synchronizes after simulated browser sleep and focus recovery', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account, db) => {
    await signInThroughForm(page, account);
    await expect(page).toHaveURL(/\/access-denied$/);
    await page.goto('/account/sessions');
    await expect(
      page.getByRole('heading', { name: 'Staff sessions' }),
    ).toBeVisible();
    const user = await db.user.findUniqueOrThrow({
      where: { username: account.username },
    });
    const session = await db.authSession.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });

    await page.clock.install();
    const deadline = new Date(Date.now() + 15_000);
    await db.authSession.update({
      where: { id: session.id },
      data: { expiresAt: deadline },
    });
    await synchronizeSessionMetadata(page);
    const second = await context.newPage();
    await second.goto('/account/sessions');
    await expect(
      page.getByRole('region', { name: 'Your sign-in is ending soon' }),
    ).toBeVisible();
    await expect(
      second.getByRole('region', { name: 'Your sign-in is ending soon' }),
    ).toBeVisible();

    await page.clock.fastForward(16_000);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText('Your session ended.')).toBeVisible();
    await expect(second).toHaveURL(/\/login$/);

    await db.authSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await page.getByLabel('Username or email').fill(account.username);
    await page.getByLabel('Password', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/account/sessions');
    await expect(
      page.getByRole('heading', { name: 'Staff sessions' }),
    ).toBeVisible();
    await second.close();
  });
});

for (const scenario of ['APPROVE', 'REJECT', 'playback', 'failure'] as const) {
  const playback = scenario === 'playback';
  const failure = scenario === 'failure';
  const action = playback || failure ? 'APPROVE' : scenario;
  const title = failure
    ? 'T13.88 releases capture after sharing fails and retries guest playback'
    : playback
      ? 'T13.83 plays a live teacher screen in the guest player'
      : `Socket.IO delivers ${action} to the guest waiting screen`;
  test(title, async ({ page, browser, baseURL }) => {
    test.skip(
      playback && process.env.TEST_LIVEKIT !== '1',
      'Requires the local LiveKit service',
    );
    if (failure) test.setTimeout(60000);
    const guest = await browser.newPage({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    function watch(target: Page) {
      const ready: unknown[] = [];
      target.on('websocket', (socket) => {
        if (!socket.url().includes('/api/sessions/socket.io/')) return;
        socket.on('framereceived', ({ payload }) => {
          const frame = payload.toString();
          if (frame.startsWith('42["session:ready",'))
            ready.push(JSON.parse(frame.slice(2))[1]);
          if (frame.startsWith('42["admission:'))
            ready.push(JSON.parse(frame.slice(2)));
        });
      });
      return ready;
    }
    const staffEvents = watch(page);
    const guestEvents = watch(guest);
    await withBrowserStaff(async (account, db) => {
      const { userId, scopeId } = await prepareTeacherAndScope(
        db,
        account.username,
      );
      let id: string | undefined;
      try {
        await signInThroughForm(page, account);
        await expect.poll(() => staffEvents).toContainEqual({ kind: 'staff' });
        const classroom = await createClassroom(page, scopeId);
        id = classroom.id;
        await db.classroomSession.update({
          where: { id },
          data: { classroomState: 'OPEN', openedAt: new Date() },
        });
        await guest.goto('/join');
        const participantId = await guest.evaluate(async (code) => {
          const path = '/src/features/guest/guest-api.ts';
          const { joinClassroomApi } = (await import(
            path
          )) as typeof import('../../apps/web/src/features/guest/guest-api.js');
          const joined = await joinClassroomApi({
            code,
            displayName: 'Realtime Guest',
          });
          if (joined.status !== 'ok') throw new Error(joined.status);
          return joined.data.participantId;
        }, classroom.joinCode);
        await guest.goto('/join/' + id + '/waiting');
        await expect
          .poll(() => guestEvents)
          .toContainEqual({ kind: 'pending', classroomId: id });
        const notice = { classroomSessionId: id, participantId };
        await expect
          .poll(() => staffEvents)
          .toContainEqual(['admission:requested', notice]);
        await page.evaluate(
          async ({ classroomSessionId, participantId, action }) => {
            const path = '/src/shared/lib/api-client.ts';
            const { apiFetch } = (await import(
              path
            )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
            const response = await apiFetch(
              `/sessions/${classroomSessionId}/participants/${participantId}/actions`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action }),
              },
            );
            if (!response.ok)
              throw new Error('Decision failed: ' + response.status);
          },
          { ...notice, action },
        );
        const approved = action === 'APPROVE';
        await expect
          .poll(() => guestEvents)
          .toContainEqual([
            approved ? 'admission:approved' : 'admission:rejected',
            notice,
          ]);
        await expect(
          guest.getByRole('heading', {
            name: approved ? 'You’re in' : 'Your teacher didn’t let you in',
          }),
        ).toBeVisible();
        expect(
          await guest.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        const open = guest.getByRole('button', { name: 'Open the lesson' });
        if (!approved) {
          await expect(open).toHaveCount(0);
          return;
        }
        if (failure) {
          await guest.route('**/stream/status', (route) =>
            route.fulfill({
              status: 503,
              json: { code: 'UNAVAILABLE' },
              headers: {
                'access-control-allow-origin': baseURL!,
                'access-control-allow-credentials': 'true',
              },
            }),
          );
        }
        await open.click();
        await expect
          .poll(() => guestEvents)
          .toContainEqual({ kind: 'guest', classroomId: id });
        if (failure) {
          const retry = guest.getByRole('button', { name: 'Retry video' });
          await expect(retry).toBeVisible();
          await guest.unroute('**/stream/status');
          await retry.click();
          await expect(
            guest.getByText('Waiting for your teacher’s screen'),
          ).toBeVisible();
          await page.goto('/teacher/classes/' + id + '/live');
          await page.setViewportSize({ width: 390, height: 844 });
          await page.route('**/media-token', (route) =>
            route.fulfill({
              status: 503,
              json: { code: 'UNAVAILABLE' },
              headers: {
                'access-control-allow-origin': baseURL!,
                'access-control-allow-credentials': 'true',
              },
            }),
          );
          const track = await page.evaluateHandle(() => {
            const stream = document.createElement('canvas').captureStream();
            navigator.mediaDevices.getDisplayMedia = async () => stream;
            return stream.getVideoTracks()[0];
          });
          const share = page.getByRole('button', {
            name: 'Share screen',
            exact: true,
          });
          await share.click();
          await expect(page.getByText(/Screen sharing failed/)).toBeVisible();
          await expect(share).toBeEnabled();
          expect(await track.evaluate((t) => t.readyState)).toBe('ended');
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          expect(
            await db.broadcastSession.count({
              where: { classroomSessionId: id },
            }),
          ).toBe(0);
          if (process.env.TEST_LIVEKIT === '1') {
            await page.unroute('**/media-token');
            const installCapture = () => {
              navigator.mediaDevices.getDisplayMedia = async () => {
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d')!;
                const stream = canvas.captureStream(10);
                const timer = setInterval(() => {
                  if (!stream.active) return clearInterval(timer);
                  ctx.fillText(String(Date.now()), 10, 20);
                }, 100);
                return stream;
              };
            };
            await page.evaluate(installCapture);
            await share.click();
            await expect(page.getByText(/Your screen is shared/)).toBeVisible({
              timeout: 12000,
            });
            await expect
              .poll(
                () =>
                  guest
                    .locator('video')
                    .evaluate(
                      (v: HTMLVideoElement) =>
                        v.getVideoPlaybackQuality().totalVideoFrames,
                    ),
                { timeout: 14000 },
              )
              .toBeGreaterThan(2);
            const reloadBlocked = () =>
              page.evaluate(
                () =>
                  !window.dispatchEvent(
                    new Event('beforeunload', { cancelable: true }),
                  ),
              );

            const firstTrack = await guest
              .locator('video')
              .evaluate(
                (v: HTMLVideoElement) =>
                  (v.srcObject as MediaStream).getVideoTracks()[0].id,
              );
            // Simulate beforeunload without a subsequent pagehide (Cancel).
            expect(await reloadBlocked()).toBe(true);
            const frames = () =>
              guest
                .locator('video')
                .evaluate(
                  (v: HTMLVideoElement) =>
                    v.getVideoPlaybackQuality().totalVideoFrames,
                );
            const before = await frames();
            await expect.poll(frames).toBeGreaterThan(before + 3);
            await expect(page.getByText(/Your screen is shared/)).toBeVisible();
            const warning = page.waitForEvent('dialog');
            page.once('dialog', (dialog) => void dialog.accept());
            await page.reload();
            expect((await warning).type()).toBe('beforeunload');
            await expect(
              guest.getByText('Waiting for your teacher’s screen'),
            ).toBeVisible({ timeout: 12000 });
            await expect(page.getByText('Live', { exact: true })).toHaveCount(
              0,
            );
            await expect(share).toBeEnabled();
            await page.evaluate(installCapture);
            await share.click();
            await expect(page.getByText(/Your screen is shared/)).toBeVisible({
              timeout: 12000,
            });
            // A live teacher preview alone cannot prove the guest resubscribed.
            await expect
              .poll(
                () =>
                  guest
                    .locator('video')
                    .evaluate((v: HTMLVideoElement, oldId) => {
                      const track = (
                        v.srcObject as MediaStream | null
                      )?.getVideoTracks()[0];
                      return (
                        track &&
                        track.id !== oldId &&
                        track.readyState === 'live' &&
                        !v.paused &&
                        v.readyState >= 3
                      );
                    }, firstTrack),
                { timeout: 14000 },
              )
              .toBe(true);
            await page
              .getByRole('button', { name: 'Stop sharing', exact: true })
              .click();
            await expect(
              page.getByText(/Screen sharing stopped/),
            ).toBeVisible();
            expect(await reloadBlocked()).toBe(false);
            await expect(
              guest.getByText('Waiting for your teacher’s screen'),
            ).toBeVisible();
          }
          return;
        }
        if (!playback) return;
        await verifyGuestPlayback(page, guest, db, id, participantId);
      } finally {
        await guest.close();
        await cleanupTeacherData(db, userId, scopeId, id);
      }
    });
  });
}

async function verifyGuestPlayback(
  page: Page,
  guest: Page,
  db: BrowserStaffDatabase,
  id: string,
  participantId: string,
) {
  await expect(
    guest.getByText('Waiting for your teacher’s screen'),
  ).toBeVisible();
  await guest.goto('/join');
  await expect(guest).toHaveURL('/join/' + id + '/class');
  await expect(
    guest.getByText('Waiting for your teacher’s screen'),
  ).toBeVisible();
  await page.evaluate(async (classroomId) => {
    const path = '/src/shared/lib/api-client.ts';
    const { apiFetch } = await import(path);
    const result = await apiFetch('/sessions/' + classroomId + '/media-token', {
      method: 'POST',
    });
    if (!result.ok) throw new Error('Publisher grant unavailable');
    const probe = '/src/test/phase6-livekit-probe.ts';
    const { connectProbe } = await import(probe);
    await connectProbe(await result.json(), true, true);
  }, id);
  const broadcast = await db.broadcastSession.create({
    data: {
      classroomSessionId: id,
      sfuRoomReference: 'classroom-' + id,
      broadcastState: 'BROADCASTING',
      publicationVersion: 1,
      startedAt: new Date(),
    },
  });
  const screen = guest.locator('video');
  await expect
    .poll(
      () =>
        screen.evaluate(
          (video: HTMLVideoElement) =>
            video.getVideoPlaybackQuality().totalVideoFrames,
        ),
      { timeout: 14000 },
    )
    .toBeGreaterThan(3);
  expect(
    await screen.evaluate((video: HTMLVideoElement) => video.videoWidth),
  ).toBe(320);
  expect(
    await guest.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await guest.reload();
  await expect
    .poll(
      () => screen.evaluate((video: HTMLVideoElement) => video.videoWidth),
      { timeout: 14000 },
    )
    .toBe(320);
  const audio = guest.locator('audio');
  await expect(audio).toHaveJSProperty('muted', true);
  await guest.getByRole('button', { name: 'Unmute' }).click();
  await expect(audio).toHaveJSProperty('muted', false);
  await expect(audio).toHaveJSProperty('paused', false);
  await guest.getByRole('slider', { name: 'Volume' }).press('Home');
  await expect(audio).toHaveJSProperty('volume', 0);

  await expect(
    guest.getByRole('button', { name: 'Mute', exact: true }),
  ).toBeVisible();
  await db.broadcastSession.update({
    where: { id: broadcast.id },
    data: { broadcastState: 'PAUSED' },
  });
  await expect(guest.getByText('Paused by your teacher')).toBeVisible();
  await expect
    .poll(() =>
      screen.evaluate((video: HTMLVideoElement) => video.srcObject === null),
    )
    .toBe(true);
  await expect(audio).toHaveCount(0);
  await db.broadcastSession.update({
    where: { id: broadcast.id },
    data: { broadcastState: 'BROADCASTING' },
  });
  await expect
    .poll(
      () => screen.evaluate((video: HTMLVideoElement) => video.readyState),
      { timeout: 10000 },
    )
    .toBeGreaterThan(1);
  await expect(audio).toHaveJSProperty('volume', 0);
  await expect(audio).toHaveJSProperty('muted', false);
  await guest.getByRole('button', { name: 'Leave class' }).click();
  await guest.getByRole('link', { name: 'Leave', exact: true }).click();
  await expect(guest).toHaveURL('/');
  await guest.goto('/join');
  await expect(guest.getByRole('button', { name: 'Join class' })).toBeEnabled();
  await expect
    .poll(
      async () =>
        (
          await db.participant.findUniqueOrThrow({
            where: { id: participantId },
          })
        ).connectionState,
    )
    .toBe('DISCONNECTED');
}
