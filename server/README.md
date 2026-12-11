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
  S->>S3: public/… exists? → answer it as is (a published file never changes)
  S->>S3: Range GET 16 B → magic bytes, size, ETag · GET (If-Match ETag) → full re-check
  S->>S3: PUT public/{tenant}/{id}.{ext} If-None-Match: * (create-only) · immutable cache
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
(`createHttpMediaAdapter`) through 54 checks and writes every check to `$OUT/minio-e2e.jsonl` (JSON Lines). The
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
| Immutability | POST and PUT: re-uploading other bytes with the same presign and completing again leaves the published file unchanged (and the re-upload is deleted); a soft-deleted id is not revived by a replayed complete; MinIO refuses an `If-None-Match: *` overwrite |
| Delete | soft delete (hidden, file still served, tagged `deleted=true`), hard delete, traversal ids → 404 |
| Other | `purgeTenant`, no secrets in the audit log |

Official `minio/minio` images are no longer published on Docker Hub or Quay. The compose file pins Chainguard's MinIO
build by digest. Override it with `MINIO_IMAGE=…`, and the host port with `MINIO_PORT=…` (default 9100).

**Where the digest comes from.** `sha256:f0c756e7…` is what `cgr.dev/chainguard/minio:latest` resolved to on
2026-12-11 (`docker pull`, then `docker inspect --format '{{index .RepoDigests 0}}'`). It reports `minio version
RELEASE.2026-12-07T00-10-36Z`. Its signature was **not** verified when it was pinned, because cosign was not
available. Verify it before you rely on it:

```sh
cosign verify cgr.dev/chainguard/minio@sha256:f0c756e741c11dc1f85618403c28c39915cd5618ce41437aac80dfdfc4579d6d \
  --certificate-oidc-issuer=https://token.actions.githubusercontent.com \
  --certificate-identity=https://github.com/chainguard-images/images/.github/workflows/release.yaml@refs/heads/main
```

The identity is the one Chainguard documents for its public images; check their docs if it has changed.

To update the digest:

1. `docker pull cgr.dev/chainguard/minio:latest`.
2. Read the new digest with `docker inspect`.
3. Run the `cosign verify` above on it.
4. Replace it in `docker-compose.minio.yml` and here, with the date.
5. Run `npm run e2e:minio`.

Chainguard's free tier only serves `latest`, so an old digest can eventually stop being pullable. `MINIO_IMAGE` is the
escape hatch, for example a mirror or a self-built image.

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
| `DEV_INSECURE` | off | Development only. The tenant comes from the `X-Dev-Tenant` header (default `dev`), and `http:` public URLs are allowed. It only starts on a loopback `HOST`. |
| `DELETE_MODE` | `soft` | See below. |
| `UPLOAD_METHOD` | `post` | `post`: S3 / MinIO presigned POST policy. `put`: presigned PUT, for R2, which has no POST policies. |
| `MAX_BYTES` | 5 MiB | Largest upload. |
| `MAX_CONCURRENT_COMPLETE` | 4 | How many `complete` calls run at once (1–256). Each holds the upload in memory while it checks and publishes it, so the peak is about **2 × `MAX_BYTES` × this** (40 MiB with the defaults). The tenant's rate limit is checked first. A request beyond the cap waits up to 2 s for a slot (each tenant holds at most this many places in the queue, so one tenant cannot crowd out the others), then gets `503` with `Retry-After: 1` and code `rate_limited`, and its rate-limit unit is given back (`rateLimit.refund(key)` when your limiter has one). `createHttpMediaAdapter` retries `complete` up to 3 times after `Retry-After` (it is idempotent), then shows its "try again" message. `handler.stats()` returns `{ completing, waiting }` for your metrics. Do **not** serve it on a public, unauthenticated endpoint: it shows how busy the server is (and when a flood fills the queue), which helps an attacker time one. Export it to your metrics system, or put it behind the same authentication as your admin endpoints. |
| `ALLOW_WEBP` | off | PNG / JPEG / GIF are accepted. WebP is opt-in because Outlook desktop cannot show it. SVG is never accepted. |
| `PRESIGN_SECONDS` | 300 | Presign lifetime, 30–900 s. |
| `CORS_ORIGINS` | none | Comma-separated exact origins allowed to call the API (credentials allowed). |
| `BASE_PATH` | `/api/media` | Route prefix. |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Listen address. Put it behind your HTTPS reverse proxy. The server also cuts slow clients itself: headers within 10 s, the whole request within 15 s. |
| `TRUST_PROXY` | `0` | Number of trusted proxies in front, each appending to `X-Forwarded-For`. The audit log's client IP is then the N-th entry from the right; entries further left were sent by the client and are ignored. |
| `RATE_LIMIT_PER_MINUTE` | 60 | Per tenant and per operation, in memory, at most 10,000 keys, kept in two LRU lists (O(1) per request). Keys over their limit are evicted last, so spraying fresh keys cannot reset them; if the table is full of blocked keys, the oldest blocked one goes (logged as `rate-limit-evict`) rather than locking every other tenant out. **For many tenants or several instances, pass a shared limiter** (Redis, your API gateway) as `rateLimit(key) → boolean`. |
| `AUDIT_LOG` | stdout | File for the JSON Lines audit log (`ts, event, tenant, key, size, ip, result`), appended through a buffered stream. Tokens and signatures are never logged. |

`readConfig` refuses unsafe values instead of guessing. Examples: a short secret, an `http:` public URL, an unknown
`DELETE_MODE`, a presign lifetime over 15 minutes.

### Delete: `DELETE_MODE=soft | hard`

| Mode | Behavior | When to use |
| --- | --- | --- |
| `soft` (default) | The index entry moves to `trash/{tenant}/…`. The image disappears from the library and search. The public file **stays reachable**, so emails that were already sent keep their images. The object is tagged `deleted=true`. | Default. Add a lifecycle rule on that tag (for example, expire after 180 days) to clean up later. |
| `hard` | The public file and the index entry are deleted now. A nameless tombstone `trash/{tenant}/{id}.{ext}.0~` stays, so a presign that is still valid cannot publish the same id again. | Data-erasure requirements. Sent emails show a broken image from then on. Tombstones may be expired after 1 hour (longer than the presign lifetime plus the 15-minute grace for `complete`). |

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
| A file of another type renamed to `.png` | complete checks the magic bytes against the declared type. On a mismatch the upload is deleted and the answer is `unsupported_type`. SVG is never accepted. |
| Polyglots (valid magic bytes followed by HTML / script) | **Not detected**: only the magic bytes are checked, not the whole file. The defense is how the file is served. It is published with a fixed `Content-Type: image/png\|jpeg\|gif` and `Content-Disposition: inline`; browsers never run an `image/*` response as script or HTML; and it is served from the public asset origin (`PUBLIC_BASE_URL`), not your app's origin. S3 objects cannot carry `X-Content-Type-Options`, so **add `X-Content-Type-Options: nosniff` and a restrictive `Content-Security-Policy` (e.g. `default-src 'none'`) on the CDN / R2 custom domain** in front of `public/`. The server's own JSON answers already send `nosniff`. |
| Swapping the bytes between check and publish (TOCTOU) | The bytes are read with `If-Match` on the ETag that was checked, checked again in full, and only those bytes are written to `public/`. |
| Replacing a published file (re-using a still-valid presign, then calling complete again) | A published file never changes. complete first looks for `public/…`; if it exists, a new upload is deleted and the existing asset is answered. The write itself is create-only (`If-None-Match: *`; AWS S3, R2 and MinIO support it on PUT), which also settles two concurrent completes. When one concurrent complete publishes and removes the upload while another is still checking it, the second one finds `public/…` and answers with the same asset (it used to get `413`, issue #102). `409` is kept for an upload that really changed or vanished. A store that ignores the header leaves only the small window between that check and the write. |
| Reviving deleted images | complete never re-indexes an id whose index is in `trash/`, which gives 404. It refuses tokens more than 15 minutes past the presign's expiry (`expired`); the grace covers slow uploads. |
| Leaking internals | Errors are `{error:{code,message}}` with generic messages. Unexpected errors become `internal` and go to the audit log only. |
| Abuse | Per-tenant rate limits, a 16 KB JSON body limit, a size cap, short presign expiry. CORS allows only exact origins. |
| Signed GET URLs in emails | None: email images use the public, immutable URL (§3.5). |

`complete` is idempotent but publishes only once. A retry after a partial failure finishes the index and answers the
same asset. The token needs no separate "used" record: once `public/…` exists, the token can only ever return that
same asset.

## Tests

- `npm test` (node:test, no dependencies) runs 28 tests:
  - SigV4 against AWS's documented examples (presigned GET; header auth with `Range`);
  - presign, complete, list, search, delete and `purgeTenant` on an in-memory S3, including forged and foreign
    tokens, fake magic bytes, size mismatches, traversal ids, other tenants' cursors and expiry;
  - immutability: a re-upload, a concurrent publish and bytes changed after the check; replays after soft delete or
    expiry;
  - the client IP from `X-Forwarded-For` with N trusted hops, and rate-limit eviction under key spraying;
  - the HTTP layer: auth 401/403, generic 500, CORS / preflight, JSON-only and body limit, 429;
  - configuration: refuses to start without `authorize`, and refuses `DEV_INSECURE` on a non-loopback host; server
    timeouts; the audit file.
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
