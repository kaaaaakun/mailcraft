/** Wire config → S3 client → store → HTTP server (used by bin/server.js and the MinIO e2e). */
import { createWriteStream } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { ConfigError } from './config.js';
import { createMediaStore } from './media.js';
import { createS3 } from './s3.js';
import { createHandler, memoryRateLimit } from './server.js';

/**
 * @param {ReturnType<import('./config.js').readConfig>} cfg
 * @param {{ authorize?: Function, log?: (line: string) => void }} [opts] `authorize` overrides AUTH_MODULE.
 */
export async function startServer(cfg, opts = {}) {
  let authorize = opts.authorize;
  if (!authorize && cfg.authModule) authorize = (await import(pathToFileURL(resolve(cfg.authModule)).href)).authorize;
  if (!authorize && cfg.devInsecure) {
    // DEV ONLY: the tenant comes from a header anyone can set
    authorize = (req) => ({ tenant: String(req.headers['x-dev-tenant'] ?? 'dev') });
  }
  if (typeof authorize !== 'function') throw new ConfigError('no authorize hook: set AUTH_MODULE (a module exporting `authorize(req) → {tenant} | null`), or DEV_INSECURE=1 for local development only');
  const file = !opts.log && cfg.auditLog ? createWriteStream(cfg.auditLog, { flags: 'a' }) : null; // buffered, non-blocking
  const log = opts.log ?? ((line) => (file ? file.write(line + '\n') : process.stdout.write(line + '\n')));
  const audit = (e) => log(JSON.stringify({ ts: new Date().toISOString(), ...e }));
  const s3 = createS3(cfg.s3);
  const store = createMediaStore({ s3, secret: cfg.secret, publicBaseUrl: cfg.publicBaseUrl, maxBytes: cfg.maxBytes, types: cfg.types, uploadMethod: cfg.uploadMethod, presignSeconds: cfg.presignSeconds, deleteMode: cfg.deleteMode, audit });
  const handler = createHandler({ authorize, store, basePath: cfg.basePath, corsOrigins: cfg.corsOrigins, rateLimit: memoryRateLimit({ perMinute: cfg.rateLimitPerMinute, onEvictBlocked: (key) => audit({ event: 'rate-limit-evict', key, result: 'evicted-blocked' }) }), trustProxy: cfg.trustProxy, maxConcurrentComplete: cfg.maxConcurrentComplete, onError: (e) => audit({ event: 'error', result: 'internal', message: e instanceof Error ? e.message : String(e) }) });
  const server = createServer(handler);
  // bodies are at most 16 KB: slow clients (slowloris) are cut off early; still, put a reverse proxy in front
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  await new Promise((r) => server.listen(cfg.port, cfg.host, r));
  const addr = server.address();
  const url = `http://${cfg.host}:${typeof addr === 'object' && addr ? addr.port : cfg.port}${cfg.basePath}`;
  audit({ event: 'start', result: 'ok', url, deleteMode: cfg.deleteMode, uploadMethod: cfg.uploadMethod, insecure: cfg.devInsecure && !opts.authorize && !cfg.authModule });
  return { server, store, s3, url, close: () => new Promise((r) => server.close(() => (file ? file.end(r) : r()))) };
}
