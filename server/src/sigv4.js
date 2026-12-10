/**
 * AWS Signature Version 4 for S3, implemented with node:crypto only (no AWS SDK):
 *   - signHeaders(): `Authorization` header for the server's own S3 calls (GET / PUT / COPY / DELETE / LIST / tagging)
 *   - presignUrl():  query-string presigned URL (presigned PUT for R2-style uploads)
 *   - presignPost(): browser-based POST policy (S3 / MinIO presigned POST with fields)
 * Spec: https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-authenticating-requests.html
 */
import { createHash, createHmac } from 'node:crypto';

/** @typedef {{ accessKeyId: string, secretAccessKey: string, sessionToken?: string, region: string, service?: string }} Credentials */

export const sha256hex = (data) => createHash('sha256').update(data).digest('hex');
export const EMPTY_SHA256 = sha256hex('');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

/** `20130524T000000Z` */
export const amzDate = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** RFC 3986 encoding as S3 wants it (unreserved: A-Z a-z 0-9 - _ . ~); `/` kept when `path`. */
export function uriEncode(s, path = false) {
  let out = '';
  for (const ch of String(s)) {
    if (/[A-Za-z0-9\-_.~]/.test(ch) || (path && ch === '/')) out += ch;
    else for (const b of Buffer.from(ch, 'utf8')) out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

export function signingKey(secret, date, region, service = 's3') {
  return hmac(hmac(hmac(hmac('AWS4' + secret, date), region), service), 'aws4_request');
}

const canonicalQuery = (q) => Object.entries(q).map(([k, v]) => [uriEncode(k), uriEncode(v)]).sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&');

function canonical(method, path, query, headers, payloadHash) {
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]));
  const signed = names.join(';');
  const req = [method, uriEncode(path, true), canonicalQuery(query), names.map((n) => `${n}:${lower[n]}\n`).join(''), signed, payloadHash].join('\n');
  return { req, signed };
}

/**
 * Sign a request with an `Authorization` header. `headers` must include `host`; returns the headers to send
 * (adds `x-amz-date`, `x-amz-content-sha256`, `x-amz-security-token`, `authorization`).
 * @param {Credentials} c
 */
export function signHeaders(c, { method, path, query = {}, headers, payloadHash = EMPTY_SHA256, now = new Date() }) {
  const t = amzDate(now), day = t.slice(0, 8), service = c.service ?? 's3';
  const h = { ...headers, 'x-amz-date': t, 'x-amz-content-sha256': payloadHash, ...(c.sessionToken ? { 'x-amz-security-token': c.sessionToken } : {}) };
  const { req, signed } = canonical(method, path, query, h, payloadHash);
  const scope = `${day}/${c.region}/${service}/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', t, scope, sha256hex(req)].join('\n');
  const sig = hmac(signingKey(c.secretAccessKey, day, c.region, service), sts).toString('hex');
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${c.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${sig}` };
}

/**
 * Presigned URL (query auth). `headers` are the headers the client must send with exactly these values (always
 * including `host`). Payload is `UNSIGNED-PAYLOAD`.
 * @param {Credentials} c
 */
export function presignUrl(c, { method, url, headers = {}, expiresIn, now = new Date() }) {
  const u = new URL(url);
  const t = amzDate(now), day = t.slice(0, 8), service = c.service ?? 's3';
  const scope = `${day}/${c.region}/${service}/aws4_request`;
  const h = { host: u.host, ...headers };
  const signedNames = Object.keys(h).map((k) => k.toLowerCase()).sort().join(';');
  const query = {
    ...Object.fromEntries(u.searchParams),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${c.accessKeyId}/${scope}`, 'X-Amz-Date': t,
    'X-Amz-Expires': String(expiresIn), 'X-Amz-SignedHeaders': signedNames,
    ...(c.sessionToken ? { 'X-Amz-Security-Token': c.sessionToken } : {}),
  };
  const { req } = canonical(method, decodeURIComponent(u.pathname), query, h, 'UNSIGNED-PAYLOAD');
  const sts = ['AWS4-HMAC-SHA256', t, scope, sha256hex(req)].join('\n');
  const sig = hmac(signingKey(c.secretAccessKey, day, c.region, service), sts).toString('hex');
  return `${u.origin}${uriEncode(decodeURIComponent(u.pathname), true)}?${canonicalQuery({ ...query, 'X-Amz-Signature': sig })}`;
}

/**
 * Browser-based POST policy. `conditions` are added to the bucket / algorithm / credential / date ones; returns the
 * form fields (without `file`, which goes last).
 * @param {Credentials} c
 */
export function presignPost(c, { bucket, key, conditions = [], fields = {}, expiresIn, now = new Date() }) {
  const t = amzDate(now), day = t.slice(0, 8), service = c.service ?? 's3';
  const credential = `${c.accessKeyId}/${day}/${c.region}/${service}/aws4_request`;
  const base = { key, ...fields, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': credential, 'X-Amz-Date': t, ...(c.sessionToken ? { 'X-Amz-Security-Token': c.sessionToken } : {}) };
  const policy = {
    expiration: new Date(now.getTime() + expiresIn * 1000).toISOString(),
    conditions: [{ bucket }, ...Object.entries(base).map(([k, v]) => ({ [k]: v })), ...conditions],
  };
  const b64 = Buffer.from(JSON.stringify(policy), 'utf8').toString('base64');
  const sig = hmac(signingKey(c.secretAccessKey, day, c.region, service), b64).toString('hex');
  return { ...base, Policy: b64, 'X-Amz-Signature': sig };
}
