import { expect, test, type Page } from '@playwright/test';
import { withBrowserStaff } from '../../apps/api/test/fixtures/browser-staff.mjs';

const REFRESH_URL = '**/api/auth/refresh';
const METADATA_KEY = 'classroomcast.staff.auth-metadata';
const INVALID_KEY = 'classroomcast.staff.session-invalid';
const LOGOUT_PENDING_KEY = 'classroomcast.staff.logout-pending';
const REFRESH_LOCK_NAME = 'classroomcast-staff-refresh';

async function signInPage(
  page: Page,
  account: { username: string; password: string },
) {
  await page.goto('/');
  const result = await page.evaluate(async (credentials) => {
    const modulePath = '/src/features/auth/auth-api.ts';
    const { loginStaff } = (await import(
      modulePath
    )) as typeof import('../../apps/web/src/features/auth/auth-api.js');
    return loginStaff(credentials);
  }, account);
  expect(result.status).toBe('ok');
  return result;
}

async function readProfile(page: Page) {
  return page.evaluate(async () => {
    const modulePath = '/src/shared/lib/api-client.ts';
    const { staffApiFetch } = (await import(
      modulePath
    )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
    const response = await staffApiFetch('/auth/me');
    return {
      status: response.status,
      body: await response.json(),
    };
  });
}

async function forceNearExpiry(page: Page) {
  return page.evaluate(async () => {
    const modulePath = '/src/features/auth/auth-coordination.ts';
    const { getStaffAuthMetadata, setStaffAuthMetadata } = (await import(
      modulePath
    )) as typeof import('../../apps/web/src/features/auth/auth-coordination.js');
    const current = getStaffAuthMetadata();
    if (!current) throw new Error('Expected persisted staff auth metadata.');
    return setStaffAuthMetadata({
      ...current,
      serverTime: new Date(
        Date.parse(current.accessExpiresAt) - 30_000,
      ).toISOString(),
    });
  });
}

function countRefreshes(...pages: Page[]) {
  let count = 0;
  for (const page of pages) {
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/refresh')) count++;
    });
  }
  return () => count;
}

test('two tabs serialize refresh and observe the same updated expiry metadata', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    const second = await context.newPage();
    await second.goto('/');
    await context.clearCookies({ name: 'staff_access' });
    const refreshCount = countRefreshes(page, second);

    const profiles = await Promise.all([
      readProfile(page),
      readProfile(second),
    ]);

    expect(profiles.map((profile) => profile.status)).toEqual([200, 200]);
    expect(profiles.map((profile) => profile.body.username)).toEqual([
      account.username,
      account.username,
    ]);
    expect(refreshCount()).toBe(1);
    const metadata = await Promise.all(
      [page, second].map((tab) =>
        tab.evaluate((key) => {
          const value = localStorage.getItem(key);
          return value ? JSON.parse(value).metadata : null;
        }, METADATA_KEY),
      ),
    );
    expect(metadata[0]).toEqual(metadata[1]);
  });
});

test('proactive and pre-request renewal share one real refresh', async ({
  page,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    expect(await forceNearExpiry(page)).toBe('stored');
    const refreshCount = countRefreshes(page);

    const result = await page.evaluate(async () => {
      const apiPath = '/src/shared/lib/api-client.ts';
      const { renewStaffAccessIfNeeded, staffApiFetch } = (await import(
        apiPath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      const [, response] = await Promise.all([
        renewStaffAccessIfNeeded(),
        staffApiFetch('/auth/me'),
      ]);
      return { status: response.status, profile: await response.json() };
    });

    expect(result.status).toBe(200);
    expect(result.profile.username).toBe(account.username);
    expect(refreshCount()).toBe(1);
  });
});

test('a tab closing while holding the Web Lock releases the next tab', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    const waiting = await context.newPage();
    await waiting.goto('/');
    const holder = await context.newPage();
    await holder.goto('/');
    await holder.evaluate((lockName) => {
      void navigator.locks.request(lockName, async () => {
        localStorage.setItem('test.staff-refresh-lock-held', '1');
        await new Promise<void>(() => undefined);
      });
    }, REFRESH_LOCK_NAME);
    await expect
      .poll(() =>
        holder.evaluate(() =>
          localStorage.getItem('test.staff-refresh-lock-held'),
        ),
      )
      .toBe('1');

    await context.clearCookies({ name: 'staff_access' });
    const profilePromise = readProfile(waiting);
    await page.waitForTimeout(100);
    await holder.close();

    await expect(profilePromise).resolves.toMatchObject({
      status: 200,
    });
  });
});

test('a browser without Web Locks fails closed without sending refresh', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    await context.clearCookies({ name: 'staff_access' });
    let refreshes = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/refresh')) refreshes++;
    });

    const result = await page.evaluate(async () => {
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: undefined,
      });
      const modulePath = '/src/shared/lib/api-client.ts';
      const { staffApiFetch } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      try {
        await staffApiFetch('/auth/me');
        return { rejected: false };
      } catch (error) {
        return {
          rejected: true,
          message: error instanceof Error ? error.message : String(error),
        };
      }
    });

    expect(result.rejected).toBe(true);
    expect(result.message).toMatch(/cannot safely coordinate/i);
    expect(refreshes).toBe(0);
  });
});

test('a refresh interruption before the server receives it is cooled down and recovers', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    expect(await forceNearExpiry(page)).toBe('stored');
    await page.clock.install();
    await context.clearCookies({ name: 'staff_access' });
    let refreshes = 0;
    await page.route(REFRESH_URL, async (route) => {
      refreshes++;
      if (refreshes === 1) {
        await route.abort('failed');
      } else {
        await route.continue();
      }
    });

    const first = await page.evaluate(async () => {
      const modulePath = '/src/shared/lib/api-client.ts';
      const { staffApiFetch } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      try {
        await staffApiFetch('/auth/me');
        return 'unexpected-success';
      } catch {
        return 'network-failure';
      }
    });
    expect(first).toBe('network-failure');

    const cooledDown = await page.evaluate(async () => {
      const modulePath = '/src/shared/lib/api-client.ts';
      const { staffApiFetch } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      try {
        await staffApiFetch('/auth/me');
        return 'unexpected-success';
      } catch {
        return 'cooldown';
      }
    });
    expect(cooledDown).toBe('cooldown');
    expect(refreshes).toBe(1);

    await page.clock.fastForward(5_001);
    const recovered = await readProfile(page);
    expect(recovered.status).toBe(200);
    expect(refreshes).toBe(2);
  });
});

test('a lost refresh response triggers replay detection and requires sign-in', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    expect(await forceNearExpiry(page)).toBe('stored');
    await page.clock.install();
    await context.clearCookies({ name: 'staff_access' });
    const previousRefreshCookie = (await context.cookies()).find(
      (cookie) => cookie.name === 'staff_refresh',
    );
    if (!previousRefreshCookie)
      throw new Error('Missing staff refresh cookie before rotation.');
    let processedStatus: number | undefined;
    let resolveProcessed!: () => void;
    const processed = new Promise<void>((resolve) => {
      resolveProcessed = resolve;
    });
    await page.route(REFRESH_URL, async (route) => {
      const response = await route.fetch();
      processedStatus = response.status();
      resolveProcessed();
      await context.addCookies([previousRefreshCookie]);
      await route.abort('failed');
    });

    const first = await page.evaluate(async () => {
      const modulePath = '/src/shared/lib/api-client.ts';
      const { staffApiFetch } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      try {
        await staffApiFetch('/auth/me');
        return 'unexpected-success';
      } catch {
        return 'lost-response';
      }
    });
    await processed;
    expect(first).toBe('lost-response');
    expect(processedStatus).toBe(200);
    await context.clearCookies({ name: 'staff_access' });

    await page.clock.fastForward(5_001);
    await page.unroute(REFRESH_URL);
    const expired = await readProfile(page);
    expect(expired.status).toBe(401);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), INVALID_KEY),
    ).toBe('1');

    const recovery = await page.evaluate(async (credentials) => {
      const modulePath = '/src/features/auth/auth-api.ts';
      const { loginStaff } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/features/auth/auth-api.js');
      return loginStaff(credentials);
    }, account);
    expect(recovery.status).toBe('ok');
  });
});

test('logout waits for a delayed refresh response in another tab and revokes it', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    const renewingTab = await context.newPage();
    await renewingTab.goto('/');
    await context.clearCookies({ name: 'staff_access' });

    let responseReady!: () => void;
    let releaseResponse!: () => void;
    const ready = new Promise<void>((resolve) => {
      responseReady = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    await context.route(REFRESH_URL, async (route) => {
      const response = await route.fetch();
      responseReady();
      await responseGate;
      await route.fulfill({ response });
    });

    const refreshPromise = renewingTab.evaluate(async () => {
      const modulePath = '/src/shared/lib/api-client.ts';
      const { staffApiFetch } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      try {
        await staffApiFetch('/auth/me');
        return 'unexpected-success';
      } catch {
        return 'blocked-by-logout';
      }
    });
    await ready;
    let logoutRequests = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/logout')) logoutRequests++;
    });
    const logoutPromise = page.evaluate(async () => {
      const coordinationPath = '/src/features/auth/auth-coordination.ts';
      const { beginLogoutPending, completeLogoutPending } = (await import(
        coordinationPath
      )) as typeof import('../../apps/web/src/features/auth/auth-coordination.js');
      const authPath = '/src/features/auth/auth-api.ts';
      const { logoutStaff } = (await import(
        authPath
      )) as typeof import('../../apps/web/src/features/auth/auth-api.js');
      beginLogoutPending();
      const result = await logoutStaff();
      if (result.status === 'confirmed') completeLogoutPending();
      return result.status;
    });
    await page.waitForTimeout(100);
    expect(logoutRequests).toBe(0);
    releaseResponse();

    expect(await refreshPromise).toBe('blocked-by-logout');
    expect(await logoutPromise).toBe('confirmed');
    expect(logoutRequests).toBe(1);
    await context.unroute(REFRESH_URL);
    expect(
      await page.evaluate(
        (key) => localStorage.getItem(key),
        LOGOUT_PENDING_KEY,
      ),
    ).toBeNull();
    expect((await readProfile(renewingTab)).status).toBe(401);
  });
});

test('logout-pending survives reload and prevents profile restoration', async ({
  page,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    await page.evaluate(async () => {
      const modulePath = '/src/features/auth/auth-coordination.ts';
      const { beginLogoutPending } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/features/auth/auth-coordination.js');
      beginLogoutPending();
    });
    let profiles = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/me')) profiles++;
    });

    await page.goto('/teacher');
    await expect(
      page.getByRole('heading', { name: 'Sign-out is not confirmed yet.' }),
    ).toBeVisible();
    expect(profiles).toBe(0);
  });
});

test('absolute session expiry is enforced and synchronized across tabs', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account, db) => {
    await signInPage(page, account);
    const second = await context.newPage();
    await second.goto('/');
    const accessCookie = (await context.cookies()).find(
      (cookie) => cookie.name === 'staff_access',
    );
    if (!accessCookie) throw new Error('Missing staff access cookie.');
    const claims = JSON.parse(
      Buffer.from(accessCookie.value.split('.')[1], 'base64url').toString(),
    ) as { sid: string };
    await db.authSession.update({
      where: { id: claims.sid },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    await context.clearCookies({ name: 'staff_access' });
    const refreshCount = countRefreshes(page, second);

    const results = await Promise.all([readProfile(page), readProfile(second)]);

    expect(results.map((result) => result.status)).toEqual([401, 401]);
    expect(refreshCount()).toBe(1);
    expect(
      await Promise.all(
        [page, second].map((tab) =>
          tab.evaluate((key) => localStorage.getItem(key), INVALID_KEY),
        ),
      ),
    ).toEqual(['1', '1']);
  });
});

test('a delayed profile response cannot overwrite newer login metadata', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await signInPage(page, account);
    const second = await context.newPage();
    await second.goto('/');

    let responseReady!: () => void;
    let releaseResponse!: () => void;
    const ready = new Promise<void>((resolve) => {
      responseReady = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    await page.route('**/api/auth/me', async (route) => {
      const response = await route.fetch();
      responseReady();
      await responseGate;
      await route.fulfill({ response });
    });
    const delayedProfile = page.evaluate(async () => {
      const modulePath = '/src/features/auth/auth-api.ts';
      const { fetchCurrentStaff } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/features/auth/auth-api.js');
      return fetchCurrentStaff();
    });
    await ready;

    const newLogin = await second.evaluate(async (credentials) => {
      const modulePath = '/src/features/auth/auth-api.ts';
      const { loginStaff } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/features/auth/auth-api.js');
      return loginStaff(credentials);
    }, account);
    expect(newLogin.status).toBe('ok');
    if (newLogin.status !== 'ok') throw new Error('Expected login success.');
    releaseResponse();

    expect((await delayedProfile).status).toBe('unavailable');
    const stored = await page.evaluate((key) => {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value).metadata : null;
    }, METADATA_KEY);
    expect(stored).toEqual(newLogin.metadata);
  });
});

test('one browser click sends one classroom creation request (mocked classroom API)', async ({
  page,
}) => {
  let createRequests = 0;
  const metadata = {
    accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    sessionExpiresAt: new Date(Date.now() + 8 * 60 * 60_000).toISOString(),
    serverTime: new Date().toISOString(),
  };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me') {
      await route.fulfill({
        json: {
          id: 'teacher-1',
          username: 'teacher',
          fullName: 'Browser Teacher',
          roles: ['TCH'],
          ...metadata,
        },
      });
      return;
    }
    if (path === '/api/health') {
      await route.fulfill({
        json: {
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        },
      });
      return;
    }
    if (path === '/api/scopes') {
      await route.fulfill({
        json: [
          {
            id: 'scope-kit-a',
            name: 'Portable Kit A',
            networkSelector: '10.42.10.0/24',
            wifiSsid: 'KitA-Class',
          },
        ],
      });
      return;
    }
    if (path === '/api/policy-profiles') {
      await route.fulfill({ json: [] });
      return;
    }
    if (path === '/api/sessions' && request.method() === 'POST') {
      createRequests++;
      await route.fulfill({
        status: 201,
        json: {
          id: 'classroom-once',
          title: 'Concurrency',
          description: null,
          capacity: 45,
          scopeId: 'scope-kit-a',
          scopeName: 'Portable Kit A',
          wifiSsid: 'KitA-Class',
          policyProfileId: null,
          policyProfileName: null,
          admissionMode: 'MANUAL',
          classroomState: 'CREATED',
          sharingState: 'NOT_SHARING',
          networkState: 'NO_RESTRICTIONS',
          joinCode: 'K7Q-42M',
          joinCodeExpiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
          createdAt: new Date().toISOString(),
          openedAt: null,
          endedAt: null,
          participants: [],
          joinUrl: `${new URL(page.url()).origin}/join?code=K7Q-42M`,
        },
      });
      return;
    }
    if (path === '/api/sessions') {
      await route.fulfill({ json: [] });
      return;
    }
    await route.fulfill({ status: 404, json: { message: 'Not Found' } });
  });

  await page.goto('/teacher/classes/new');
  await expect(
    page.getByRole('combobox', { name: 'Portable network' }),
  ).toHaveValue('scope-kit-a');
  await page.getByLabel('Class title').fill('Concurrency');
  await page.getByRole('button', { name: 'Create class' }).click();
  await expect(page.getByText('Class created — not started')).toBeVisible();
  expect(createRequests).toBe(1);
});
