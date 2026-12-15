import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
const api = fileURLToPath(new URL('../../apps/api/', import.meta.url));
const web = fileURLToPath(new URL('../../apps/web/', import.meta.url));
export default defineConfig({
  outputDir: fileURLToPath(
    new URL('../../test-results/phase6', import.meta.url),
  ),
  reporter: [
    ['list'],
    [
      'html',
      {
        outputFolder: fileURLToPath(
          new URL('../../playwright-report/phase6', import.meta.url),
        ),
        open: 'never',
      },
    ],
  ],
  testDir: '.',
  workers: 1,
  timeout: 60_000,
  use: {
    extraHTTPHeaders: { Origin: 'http://localhost:4186' },
    baseURL: 'http://localhost:4186',
    launchOptions: {
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--allow-loopback-in-peer-connection',
      ],
    },
  },
  webServer: [
    {
      command:
        'node -r ../../tests/phase6/clock.cjs -r ts-node/register/transpile-only src/main.ts',
      cwd: api,
      port: 4260,
      env: {
        NODE_ENV: 'test',
        PORT: '4260',
        WEB_ORIGIN: 'http://localhost:4186',
        STAFF_LOGIN_MAX_ATTEMPTS: '200',
        STAFF_JWT_SECRET: randomBytes(32).toString('hex'),
        JOIN_CODE_SECRET: randomBytes(32).toString('hex'),
      },
    },
    {
      command: 'pnpm exec vite --host localhost --port 4186 --strictPort',
      cwd: web,
      url: 'http://localhost:4186',
      env: { VITE_API_URL: 'http://localhost:4260/api' },
    },
  ],
});
