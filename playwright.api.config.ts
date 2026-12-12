import { defineConfig } from '@playwright/test';
import { randomBytes } from 'node:crypto';

const apiOrigin = 'http://localhost:4210';
// A non-loopback example origin tests generated URLs without sending traffic there.
const webOrigin = 'https://classroom.lan.test';

export default defineConfig({
  testDir: './tests/api',
  use: { baseURL: apiOrigin, extraHTTPHeaders: { Origin: webOrigin } },
  metadata: { webOrigin },
  reporter: [
    ['list'],
    [
      'html',
      { outputFolder: 'playwright-report/classroom-api', open: 'never' },
    ],
  ],
  webServer: {
    command: 'node -r ts-node/register/transpile-only src/main.ts',
    cwd: './apps/api',
    url: apiOrigin + '/api/docs-json',
    env: {
      NODE_ENV: 'development', // Swagger is served only in development.
      PORT: '4210',
      WEB_ORIGIN: webOrigin,
      STAFF_JWT_SECRET: randomBytes(32).toString('hex'),
      JOIN_CODE_SECRET: randomBytes(32).toString('hex'),
      STAFF_LOGIN_MAX_ATTEMPTS: '200',
    },
  },
});
