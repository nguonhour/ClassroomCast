import { expect, test } from '@playwright/test';
import { withBrowserStaff } from '../../apps/api/test/fixtures/browser-staff.mjs';

test('staff can sign in, read their profile, and sign out in Chromium', async ({
  page,
}) => {
  await withBrowserStaff(async (account) => {
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/auth/refresh') &&
          r.request().method() === 'POST',
      ),
      page.goto('/'),
    ]);
    // Run the web app's API client in the page so Chromium handles the cookies.
    const results = await page.evaluate(async (credentials) => {
      const modulePath = '/src/shared/lib/api-client.ts';
      const { apiFetch } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      const login = await apiFetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      });
      const me = await apiFetch('/auth/me');
      const profile = (await me.json()) as { username?: string };
      const logout = await apiFetch('/auth/logout', { method: 'POST' });
      const signedOut = await apiFetch('/auth/me');
      return {
        login: login.status,
        me: me.status,
        username: profile.username,
        logout: logout.status,
        signedOut: signedOut.status,
      };
    }, account);
    expect(results).toEqual({
      login: 200,
      me: 200,
      username: account.username,
      logout: 204,
      signedOut: 401,
    });
  });
});

test('staff client renews once when two profile requests lose their access cookie', async ({
  page,
  context,
}) => {
  await withBrowserStaff(async (account) => {
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/auth/refresh') &&
          r.request().method() === 'POST',
      ),
      page.goto('/'),
    ]);
    const login = await page.evaluate(async (credentials) => {
      const modulePath = '/src/features/auth/auth-api.ts';
      const { loginStaff } =
        (await import(modulePath)) as typeof import('../../apps/web/src/features/auth/auth-api.js');
      return loginStaff(credentials);
    }, account);
    expect(login.status).toBe('ok');
    await context.clearCookies({ name: 'staff_access' });
    let rotations = 0;
    page.on('request', (req) => {
      if (
        req.method() === 'POST' &&
        new URL(req.url()).pathname === '/api/auth/refresh'
      )
        rotations++;
    });
    const profiles = await page.evaluate(async () => {
      const modulePath = '/src/shared/lib/api-client.ts';
      const { staffApiFetch } = (await import(
        modulePath
      )) as typeof import('../../apps/web/src/shared/lib/api-client.js');
      return Promise.all(
        [1, 2].map(async () => {
          const response = await staffApiFetch('/auth/me');
          return {
            status: response.status,
            username: (await response.json()).username,
          };
        }),
      );
    });
    expect(profiles).toEqual(
      Array(2).fill({ status: 200, username: account.username }),
    );
    expect(rotations).toBe(1);
  });
});
