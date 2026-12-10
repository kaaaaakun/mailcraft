# mailcraft reference media server

A small server for mailcraft's Media Library. It speaks **HTTP protocol v1**
([docs/requirements/image-storage.md](../docs/requirements/image-storage.md) §4) and stores images in S3, MinIO or
Cloudflare R2. The browser client is `createHttpMediaAdapter` in the library.

- **Separate package.** It is not part of the npm package: the root `files` lists only `dist/`. It has no
  dependencies: `node:http`, `node:crypto` and `fetch` only. AWS Signature V4 is implemented in `src/sigv4.js` and
  checked against AWS's published test vectors.
- **Node ≥ 20.** Use it as is, or read it as the reference for your own implementation (§4 is the contract).
- **Your login stays yours.** You plug it in with an `authorize(req) → { tenant } | null` hook.

```mermaid
sequenceDiagram
  participant B as Browser (mailcraft + createHttpMediaAdapter)
  participant S as this server
  participant S3 as S3 / MinIO / R2
  B->>S: POST /presign {name, contentType, size} + your auth
  S->>S: authorize → tenant · type / size limits · rate limit
  S-->>B: {protocol:1, id, token, upload:{POST policy | PUT URL}, expiresAt (5 min)}
  B->>S3: upload bytes to incoming/{tenant}/{id}.{ext} (no API headers, no cookies)
  B->>S: POST /complete {id, token}
  S->>S3: Range GET 16 B → magic bytes, size, ETag
  S->>S3: CopyObject (If-Match ETag) → public/{tenant}/{id}.{ext} · immutable cache
  S->>S3: PUT index/{tenant}/{id}.{ext}.{size}~{base64url(name)} · DELETE incoming
  S-->>B: MediaAsset {id, url: PUBLIC_BASE_URL/{tenant}/{id}.{ext}, name, size, type, createdAt}
```

## Run it locally (MinIO)

```sh
cd server
npm run minio:up        # MinIO on 127.0.0.1:9100 (docker compose, waits for healthy)
npm run e2e:minio       # needs ../dist: run `npm run build:lib` in the repo root first
npm run minio:down      # stop and delete the data volume
```

`e2e/minio.mjs` sets up the bucket the way production should be set up. It then drives the real client
(`createHttpMediaAdapter`) through 38 checks and writes every check to `$OUT/minio-e2e.jsonl` (JSON Lines). The
server's audit log goes to `$OUT/audit.jsonl`. The bucket setup is:

- anonymous `GetObject` on `public/*` only, with no `ListBucket`;
- a lifecycle rule that expires `incoming/` after 1 day.

What the checks cover:

| Area | Checks |
| --- | --- |
| Upload | presigned POST and presigned PUT (R2 style) |
| Public files | anonymous GET, `Cache-Control: immutable` |
| Privacy | `incoming/` and `index/` are not public |
| Listing | newest first, cursor paging, Japanese-name search |
| Tenants | isolation: list, delete and complete with another tenant's token |
| What S3 itself refuses | more or fewer bytes than presigned, another key, another Content-Type, an expired policy |
| Magic bytes | an SVG sent as PNG is refused and deleted |
| Delete | soft delete (hidden, file still served, tagged `deleted=true`), hard delete, traversal ids → 404 |
| Other | `purgeTenant`, no secrets in the audit log |

Official `minio/minio` images are no longer published on Docker Hub or Quay. The compose file pins Chainguard's MinIO
build by digest. Override it with `MINIO_IMAGE=…`, and the host port with `MINIO_PORT=…` (default 9100).

## Run it for real

```sh
cd server
TOKEN_SECRET=$(openssl rand -hex 32) \
S3_BUCKET=my-mail-images AWS_REGION=ap-northeast-1 AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… \
PUBLIC_BASE_URL=https://img.example.com \
CORS_ORIGINS=https://app.example.com \
AUTH_MODULE=./my-auth.js \
npm start
```

`my-auth.js` exports `authorize`. Return the tenant of the signed-in user, or `null` for 401:

```js
export async function authorize(req) {
  const user = await sessions.verify(req.headers.authorization); // your session / JWT check
  return user ? { tenant: user.workspaceSlug } : null;            // [a-z0-9-]{1,64}
}
```

Or embed it in your own Node server:

```js
import { createHandler, createMediaStore, createS3, readConfig } from './server/src/index.js';
const cfg = readConfig(process.env);
const store = createMediaStore({ ...cfg, s3: createS3(cfg.s3), audit: (e) => log.info(e) });
app.use('/api/media', createHandler({ authorize, store, basePath: '/api/media', corsOrigins: cfg.corsOrigins }));
```

### Settings (environment)

| Variable | Default | Meaning |
| --- | --- | --- |
| `TOKEN_SECRET` | **required**, ≥ 32 chars | HMAC key binding a presign to its tenant, id, size, type, name and expiry. |
| `S3_BUCKET` | **required** | Bucket name. |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (or `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`), `AWS_SESSION_TOKEN` | **required** | Server-side credentials. They never reach the browser. |
| `AWS_REGION` / `S3_REGION` | `us-east-1` | R2: `auto`. |
| `S3_ENDPOINT` | `https://s3.{region}.amazonaws.com` | MinIO / R2 endpoint. |
| `S3_FORCE_PATH_STYLE` | off | `1` for MinIO (and R2): `endpoint/bucket/key`. |
| `PUBLIC_BASE_URL` | **required**, `https:` | Where `public/` is served (CloudFront + OAC, an R2 custom domain …). The asset URL is `{PUBLIC_BASE_URL}/{tenant}/{id}.{ext}`. `http:` only with `DEV_INSECURE=1`. |
| `AUTH_MODULE` | — | Module exporting `authorize(req)`. **Without it the server refuses to start**, unless `DEV_INSECURE=1`. |
| `DEV_INSECURE` | off | Development only. The tenant comes from the `X-Dev-Tenant` header (default `dev`), and `http:` public URLs are allowed. |
| `DELETE_MODE` | `soft` | See below. |
| `UPLOAD_METHOD` | `post` | `post`: S3 / MinIO presigned POST policy. `put`: presigned PUT, for R2, which has no POST policies. |
| `MAX_BYTES` | 5 MiB | Largest upload. |
| `ALLOW_WEBP` | off | PNG / JPEG / GIF are accepted. WebP is opt-in because Outlook desktop cannot show it. SVG is never accepted. |
| `PRESIGN_SECONDS` | 300 | Presign lifetime, 30–900 s. |
| `CORS_ORIGINS` | none | Comma-separated exact origins allowed to call the API (credentials allowed). |
| `BASE_PATH` | `/api/media` | Route prefix. |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Listen address. Put it behind your HTTPS reverse proxy. |
| `TRUST_PROXY` | off | `1`: take the client IP for the audit log from `X-Forwarded-For`. |
| `RATE_LIMIT_PER_MINUTE` | 60 | Per tenant and per operation, in memory. For several instances pass your own `rateLimit(key) → boolean`. |
| `AUDIT_LOG` | stdout | File for the JSON Lines audit log (`ts, event, tenant, key, size, ip, result`). Tokens and signatures are never logged. |

`readConfig` refuses unsafe values instead of guessing. Examples: a short secret, an `http:` public URL, an unknown
`DELETE_MODE`, a presign lifetime over 15 minutes.

### Delete: `DELETE_MODE=soft | hard`

| Mode | Behavior | When to use |
| --- | --- | --- |
| `soft` (default) | The index entry moves to `trash/{tenant}/…`. The image disappears from the library and search. The public file **stays reachable**, so emails that were already sent keep their images. The object is tagged `deleted=true`. | Default. Add a lifecycle rule on that tag (for example, expire after 180 days) to clean up later. |
| `hard` | The public file and the index entry are deleted now. | Data-erasure requirements. Sent emails show a broken image from then on. |

`node bin/purge-tenant.js <tenant> --yes` (or `store.purgeTenant(tenant)`) deletes every object of one tenant:
`incoming`, `public`, `index` and `trash`. Use it when a workspace is closed or for an erasure request. It is not
exposed over HTTP.

### Bucket setup (production)

- **Block Public Access stays on.** Serve `public/*` through CloudFront + OAC, or an R2 custom domain. If you use
  bucket-policy public read instead, allow `s3:GetObject` on `public/*` only and **never** `s3:ListBucket`.
- **Lifecycle:**
  - `incoming/` expires after 1 day, and incomplete multipart uploads are aborted after 1 day;
  - optional: expire objects tagged `deleted=true`.
- **Bucket CORS:** `POST` (presigned POST) or `PUT` (presigned PUT) from your app's origin. No `GET` is needed for
  `<img>`.
- **IAM for the server** (scope it to the bucket):
  - `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`, `s3:PutObjectTagging` on `incoming/*`, `public/*`,
    `index/*`, `trash/*`;
  - `s3:ListBucket` restricted to those prefixes.

## Security model

| Threat | Defense |
| --- | --- |
| Another tenant's files | Every key starts with `{tenant}/`, and the tenant comes only from `authorize`, never from the request. The token from presign is HMAC-bound to the tenant, so it cannot be completed by another tenant. List cursors are checked to stay inside the tenant's prefix. |
| Path traversal / key injection | Keys are built only from the tenant (`[a-z0-9-]{1,64}`), a server-made id (`{13 digits}-{base64url}`) and a fixed extension. Ids from the client must match `^\d{13}-[A-Za-z0-9_-]{11,22}$`, and anything else is a 404. The original file name never enters a key; it is stored base64url-encoded in the index key. |
| Uploading something else | The POST policy fixes the exact key, `Content-Type` and `content-length-range` (= the declared size), with a 5-minute expiry. MinIO refuses any deviation (see the e2e). PUT signs `Content-Type` and `Content-Length`, and complete re-checks the size. |
| Disguised files (SVG / HTML as `.png`, polyglots) | complete reads the first 16 bytes. A mismatch with the declared type deletes the upload and answers `unsupported_type`. SVG is never accepted. Published objects are stored with an explicit `Content-Type`; the server's own JSON answers carry `nosniff`. |
| Swapping the bytes between check and publish (TOCTOU) | The copy uses `x-amz-copy-source-if-match` with the ETag that was checked. |
| Leaking internals | Errors are `{error:{code,message}}` with generic messages. Unexpected errors become `internal` and go to the audit log only. |
| Abuse | Per-tenant rate limits, a 16 KB JSON body limit, a size cap, short presign expiry. CORS allows only exact origins. |
| Signed GET URLs in emails | None: email images use the public, immutable URL (§3.5). |

`complete` is idempotent. If a retry arrives after the incoming object was already published, the server checks the
public object and the index and answers the same asset.

## Tests

- `npm test` (node:test, no dependencies) runs 22 tests:
  - SigV4 against AWS's documented examples (presigned GET; header auth with `Range`);
  - presign, complete, list, search, delete and `purgeTenant` on an in-memory S3, including forged and foreign
    tokens, fake magic bytes, size mismatches, traversal ids, other tenants' cursors and expiry;
  - the HTTP layer: auth 401/403, generic 500, CORS / preflight, JSON-only and body limit, 429;
  - configuration: refuses to start without `authorize`.
- The repository's root `npm test` runs this suite too (`tests/server-package.test.ts`), so CI covers it.
- `npm run e2e:minio`: the end-to-end check against real MinIO, described above.

### CI job for the MinIO e2e (ROADMAP 5-4, not added)

Adding workflows needs a token with the `workflow` scope (#52), so this job is written down here instead of being
committed. It needs no secrets and adds no permissions. Add it as a non-required job in
`.github/workflows/ci.yml`:

```yaml
  media-server-minio:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build:lib
      - run: npm test
        working-directory: server
      - run: npm run minio:up
        working-directory: server
      - run: npm run e2e:minio
        working-directory: server
        env:
          OUT: ${{ runner.temp }}/minio-e2e
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: minio-e2e
          path: ${{ runner.temp }}/minio-e2e
      - if: always()
        run: npm run minio:down
        working-directory: server
```
