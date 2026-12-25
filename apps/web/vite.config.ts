import type { ClientRequest, IncomingMessage } from 'node:http';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions, type ServerOptions } from 'vite';

// Only `pnpm dev:lan` sets DEV_PUBLIC_HOST, for that run. It is read from the
// process and not from .env files, so LAN settings cannot leak into `pnpm dev`.
const publicHost = process.env.DEV_PUBLIC_HOST?.trim();
const proxyToken = process.env.DEV_PROXY_TOKEN;
if (publicHost && !proxyToken) {
  throw new Error('LAN mode requires DEV_PROXY_TOKEN from pnpm dev:lan.');
}

const configureLanProxy: NonNullable<ProxyOptions['configure']> = (proxy) => {
  const forwardClientAddress = (
    proxyReq: ClientRequest,
    request: IncomingMessage,
  ) => {
    const forwardedAddress = request.headers['x-forwarded-for'];
    const trustedProxyRequest =
      proxyToken !== undefined &&
      request.headers['x-classroomcast-dev-proxy'] === proxyToken &&
      typeof forwardedAddress === 'string';
    proxyReq.removeHeader('X-ClassroomCast-Dev-Proxy');
    const clientAddress = trustedProxyRequest
      ? forwardedAddress
      : request.socket.remoteAddress;
    if (!clientAddress) return;
    proxyReq.setHeader('X-Forwarded-For', clientAddress);
    proxyReq.setHeader(
      'X-Forwarded-Proto',
      trustedProxyRequest || publicHost ? 'https' : 'http',
    );
  };
  proxy.on('proxyReq', forwardClientAddress);
  proxy.on('proxyReqWs', forwardClientAddress);
};

const localServer: ServerOptions = {
  proxy: { '/api': { target: 'http://127.0.0.1:4000', ws: true } },
};

// Nginx terminates LAN TLS and proxies to Vite on the host. Forwarded client
// addresses are trusted only from this run's proxy token.
const lanServer: ServerOptions = {
  host: '0.0.0.0',
  allowedHosts: publicHost ? [publicHost] : [],
  hmr: publicHost
    ? {
        host: publicHost,
        protocol: 'wss',
        clientPort: 443,
      }
    : undefined,
  proxy: {
    '/api': {
      target: 'http://127.0.0.1:4000',
      ws: true,
      configure: configureLanProxy,
    },
    '/livekit': {
      target: 'http://127.0.0.1:7880',
      ws: true,
      rewrite: (path) => path.replace(/^\/livekit/, '') || '/',
      configure: configureLanProxy,
    },
  },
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
