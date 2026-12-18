import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type ServerOptions } from 'vite';

// Only `pnpm dev:lan` sets DEV_PUBLIC_HOST, for that run. It is read from the
// process and not from .env files, so LAN settings cannot leak into `pnpm dev`.
const publicHost = process.env.DEV_PUBLIC_HOST?.trim();

// LAN mode: browsers reach Vite through the development Nginx
// (https://<host>, port 443). Nginx routes /api/ to the API.
const lanServer: ServerOptions = {
  // Vite accepts IP addresses already; a host name must be listed.
  allowedHosts: publicHost ? [publicHost] : [],
  // The HMR WebSocket goes through Nginx on 443, not straight to 5173.
  hmr: { clientPort: 443 },
};

// Local mode: Vite passes /api to the API, including the Socket.IO WebSocket.
// Not used in LAN mode, where the API trusts X-Forwarded-For from loopback and
// Vite would pass on a value that the client made up.
const localServer: ServerOptions = {
  proxy: { '/api': { target: 'http://127.0.0.1:4000', ws: true } },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: publicHost ? lanServer : localServer,
});
