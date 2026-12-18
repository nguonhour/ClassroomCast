import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Config-side only: DEV_PUBLIC_HOST has no VITE_ prefix, so it never reaches
  // the browser bundle. Set it when browsers reach Vite through the
  // development Nginx (https://<host>, port 443). Unset: Vite runs as before.
  const publicHost = loadEnv(mode, process.cwd(), '').DEV_PUBLIC_HOST?.trim();

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    ...(publicHost && {
      server: {
        // Vite accepts IP addresses already; a host name such as asus.local
        // must be listed.
        allowedHosts: [publicHost],
        // The HMR WebSocket goes through Nginx on 443, not straight to 5173.
        hmr: { clientPort: 443 },
      },
    }),
  };
});
