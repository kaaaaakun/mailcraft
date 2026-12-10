/**
 * Configuration from environment variables (see server/README.md). Refuses to start on anything unsafe instead of
 * guessing: no authorize hook (unless DEV_INSECURE=1), a short TOKEN_SECRET, an unknown DELETE_MODE, …
 */
import { TYPES } from './media.js';

export class ConfigError extends Error {}

const int = (v, def, min, max, name) => {
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${name} must be an integer in ${min}..${max}`);
  return n;
};

/** @param {Record<string, string | undefined>} env */
export function readConfig(env) {
  const need = (k) => { const v = env[k]; if (!v) throw new ConfigError(`${k} is required`); return v; };
  const region = env.S3_REGION || env.AWS_REGION || 'us-east-1';
  const secret = need('TOKEN_SECRET');
  if (secret.length < 32) throw new ConfigError('TOKEN_SECRET must be at least 32 characters (e.g. `openssl rand -hex 32`)');
  const deleteMode = (env.DELETE_MODE || 'soft').toLowerCase();
  if (deleteMode !== 'soft' && deleteMode !== 'hard') throw new ConfigError('DELETE_MODE must be soft or hard');
  const uploadMethod = (env.UPLOAD_METHOD || 'post').toUpperCase();
  if (uploadMethod !== 'POST' && uploadMethod !== 'PUT') throw new ConfigError('UPLOAD_METHOD must be post or put');
  const publicBaseUrl = need('PUBLIC_BASE_URL');
  const pu = new URL(publicBaseUrl);
  if (pu.protocol !== 'https:' && !(env.DEV_INSECURE === '1' && pu.protocol === 'http:')) throw new ConfigError('PUBLIC_BASE_URL must be https (email clients load images from it)');
  const host = env.HOST || '127.0.0.1';
  if (env.DEV_INSECURE === '1' && !/^(127\.\d+\.\d+\.\d+|localhost|::1)$/.test(host)) throw new ConfigError('DEV_INSECURE=1 only listens on loopback (HOST=127.0.0.1): anyone who can reach it picks a tenant with X-Dev-Tenant');
  const types = ['image/png', 'image/jpeg', 'image/gif', ...(env.ALLOW_WEBP === '1' ? ['image/webp'] : [])];
  if (!types.every((t) => TYPES[t])) throw new ConfigError('unknown type');
  return {
    s3: {
      endpoint: env.S3_ENDPOINT || `https://s3.${region}.amazonaws.com`,
      region,
      bucket: need('S3_BUCKET'),
      accessKeyId: env.S3_ACCESS_KEY_ID || need('AWS_ACCESS_KEY_ID'),
      secretAccessKey: env.S3_SECRET_ACCESS_KEY || need('AWS_SECRET_ACCESS_KEY'),
      sessionToken: env.AWS_SESSION_TOKEN || undefined,
      forcePathStyle: env.S3_FORCE_PATH_STYLE === '1',
    },
    secret,
    publicBaseUrl,
    maxBytes: int(env.MAX_BYTES, 5 * 1024 * 1024, 1, 100 * 1024 * 1024, 'MAX_BYTES'),
    types,
    uploadMethod,
    presignSeconds: int(env.PRESIGN_SECONDS, 300, 30, 900, 'PRESIGN_SECONDS'),
    deleteMode,
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    basePath: env.BASE_PATH || '/api/media',
    port: int(env.PORT, 8787, 0, 65535, 'PORT'),
    host,
    rateLimitPerMinute: int(env.RATE_LIMIT_PER_MINUTE, 60, 1, 100_000, 'RATE_LIMIT_PER_MINUTE'),
    authModule: env.AUTH_MODULE || '',
    devInsecure: env.DEV_INSECURE === '1',
    auditLog: env.AUDIT_LOG || '',
    trustProxy: int(env.TRUST_PROXY, 0, 0, 10, 'TRUST_PROXY'),
    maxConcurrentComplete: int(env.MAX_CONCURRENT_COMPLETE, 4, 1, 256, 'MAX_CONCURRENT_COMPLETE'),
  };
}
