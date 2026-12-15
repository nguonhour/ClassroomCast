import { defineConfig } from '@playwright/test';

const webOrigin = 'http://localhost:4173';
const apiOrigin = 'http://localhost:4200';

export default defineConfig({
  testDir: './tests/e2e',
  use: { browserName: 'chromium', baseURL: webOrigin },
  webServer: [
    {
      command: 'node -r ts-node/register/transpile-only src/main.ts',
      cwd: './apps/api',
      port: 4200,
      env: {
        NODE_ENV: 'test',
        PORT: '4200',
        WEB_ORIGIN: webOrigin,
        STAFF_LOGIN_MAX_ATTEMPTS: '200',
      },
    },
    {
      command: 'pnpm exec vite --host localhost --port 4173 --strictPort',
      cwd: './apps/web',
      url: webOrigin,
      env: { VITE_API_URL: apiOrigin + '/api' },
    },
  ],
});
