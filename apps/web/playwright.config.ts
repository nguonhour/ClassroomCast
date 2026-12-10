import { defineConfig } from '@playwright/test';

const webOrigin = 'http://localhost:4173';
const apiOrigin = 'http://localhost:4200';

export default defineConfig({
  testDir: './test/playwright',
  use: { browserName: 'chromium', baseURL: webOrigin },
  webServer: [
    {
      command: 'node -r ts-node/register/transpile-only src/main.ts',
      cwd: '../api',
      port: 4200,
      env: { NODE_ENV: 'test', PORT: '4200', WEB_ORIGIN: webOrigin },
    },
    {
      command: 'pnpm exec vite --host localhost --port 4173 --strictPort',
      url: webOrigin,
      env: { VITE_API_URL: apiOrigin + '/api' },
    },
  ],
});
