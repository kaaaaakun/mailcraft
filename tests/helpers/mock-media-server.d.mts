// Types for mock-media-server.mjs (plain JS so that tests/e2e scripts can use it too; the repo has no @types/node).
export interface MockRequest { method: string; path: string; headers: Record<string, string | string[] | undefined>; body?: string }
export interface MockAsset { id: string; url: string; name: string; size: number; type: string; createdAt: string; bytes: Uint8Array }

export interface MockMediaServer {
  origin: string;
  /** API base URL (`${origin}/api/media`). */
  baseUrl: string;
  requests: MockRequest[];
  assets: MockAsset[];
  /** Accepted bearer token (`Authorization: Bearer <token>`); `null` = no auth. */
  token: string | null;
  /** `'POST'` (S3 presigned POST with fields) or `'PUT'` (R2-style presigned PUT). */
  uploadMethod: 'POST' | 'PUT';
  maxBytes: number;
  /** Answer the next request to `path` with this status / body instead (once). */
  failNext(path: string, status: number, body: unknown, contentType?: string): void;
  /** Answer the next `times` requests to `path` with 503 + `Retry-After: retryAfter` (default 1 time, "0" seconds). */
  busyNext(path: string, times?: number, retryAfter?: string): void;
  /** Answer the next request to `path` with a redirect (default 307) to `location` (once). */
  redirectNext(path: string, location: string, status?: number): void;
  close(): Promise<void>;
}

export function startMockMediaServer(): Promise<MockMediaServer>;
/** A tiny file whose bytes start with the magic number of `type` (or not, with `fake`). */
export function imageFile(name: string, type?: string, size?: number, fake?: boolean): File;
