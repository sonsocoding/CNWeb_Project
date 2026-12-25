require('dotenv').config({ path: process.env.NODE_ENV === 'production' ? '.env.production' : '.env' });
import { app, stopCleanupLoop } from './src/app';
import http from 'http';
import https from 'https';
import fs from 'fs';

const PORT = Number(process.env.PORT ?? 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT ?? 3443);
const HTTPS_ENABLED = String(process.env.HTTPS_ENABLED ?? '').toLowerCase() === 'true';
const HTTPS_REDIRECT = String(process.env.HTTPS_REDIRECT ?? '').toLowerCase() === 'true';
const TLS_KEY_PATH = process.env.TLS_KEY_PATH;
const TLS_CERT_PATH = process.env.TLS_CERT_PATH;
const HOST = process.env.HOST ?? '0.0.0.0';

// Track all active servers for graceful shutdown
const servers: http.Server[] = [];
// ─── Server startup ────────────────────────────────────────────────────────
function startHttpServer() {
  const server = http.createServer(app);

  // Prevent Slowloris attacks — close idle connections after 30s
  server.keepAliveTimeout = 30_000;
  server.headersTimeout = 35_000;

  servers.push(server);
  server.listen(PORT, HOST, () => {
    // Log actual startup time so listen_timeout can be tuned from real data.
    // After first deploy: `pm2 logs bandai-api`, note the ms, set listen_timeout = ms * 1.5.
    const readyMs = Math.round(performance.now());
    // eslint-disable-next-line no-console
    console.log(`[Startup] Ready in ${readyMs}ms`);
    // Signal PM2 that this instance is ready to accept traffic.
    // Required by `wait_ready: true` in ecosystem.config.js — PM2 won't
    // route requests to this instance until it receives this signal.
    // In non-PM2 environments, process.send is undefined → no-op.
    process.send?.('ready');
    // eslint-disable-next-line no-console
    console.log('========================================');
    // eslint-disable-next-line no-console
    console.log(`Backend: http://localhost:${PORT}`);
    // eslint-disable-next-line no-console
    console.log(`Health:  http://localhost:${PORT}/api/health`);
    // eslint-disable-next-line no-console
    console.log('========================================');
  });
}

function startHttpsServer() {
  if (!TLS_KEY_PATH || !TLS_CERT_PATH) {
    throw new Error('HTTPS is enabled but TLS_KEY_PATH/TLS_CERT_PATH are missing.');
  }

  const key = fs.readFileSync(TLS_KEY_PATH);
  const cert = fs.readFileSync(TLS_CERT_PATH);

  const server = https.createServer({ key, cert }, app);
  server.keepAliveTimeout = 30_000;
  server.headersTimeout = 35_000;

  servers.push(server);

  // Wait for BOTH servers to bind before signalling PM2 ready.
  // Without this, there's a tiny race window where PM2 receives 'ready'
  // and kills the old instance, but the HTTP redirect server hasn't bound
  // yet — causing redirect requests to drop during that window.
  const httpsReady = new Promise<void>((resolve) => {
    server.listen(HTTPS_PORT, HOST, () => {
      const readyMs = Math.round(performance.now());
      // eslint-disable-next-line no-console
      console.log(`[Startup] Ready in ${readyMs}ms`);
      // eslint-disable-next-line no-console
      console.log('========================================');
      // eslint-disable-next-line no-console
      console.log(`Backend: https://localhost:${HTTPS_PORT}`);
      // eslint-disable-next-line no-console
      console.log(`Health:  https://localhost:${HTTPS_PORT}/api/health`);
      // eslint-disable-next-line no-console
      console.log('========================================');
      resolve();
    });
  });

  let redirectReady = Promise.resolve();
  if (HTTPS_REDIRECT) {
    const redirectServer = http.createServer((req, res) => {
      const host = req.headers.host?.split(':')[0] ?? 'localhost';
      const url = req.url ?? '/';
      const portPart = HTTPS_PORT === 443 ? '' : `:${HTTPS_PORT}`;
      res.statusCode = 301;
      res.setHeader('Location', `https://${host}${portPart}${url}`);
      res.end();
    });

    servers.push(redirectServer);
    redirectReady = new Promise<void>((resolve) => {
      redirectServer.listen(PORT, HOST, () => {
        // eslint-disable-next-line no-console
        console.log(`HTTP redirect: http://${HOST}:${PORT} -> https://${HOST}:${HTTPS_PORT}`);
        resolve();
      });
    });
  }

  // Signal PM2 only after ALL servers are fully bound
  void Promise.all([httpsReady, redirectReady]).then(() => {
    process.send?.('ready');
  });
}

if (HTTPS_ENABLED) {
  startHttpsServer();
} else {
  startHttpServer();
}
