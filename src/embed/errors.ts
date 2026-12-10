/** Errors thrown / rejected by the embed SDK carry a stable `code` (also across the iframe boundary). */
export type MailcraftErrorCode =
  | 'invalid-design' // loadDesign / design option is not a design object
  | 'destroyed' // the instance was destroyed (also before it became ready)
  | 'timeout' // a request or the startup handshake timed out
  | 'opaque-origin' // the frame has an opaque ('null') origin, e.g. sandbox without allow-same-origin
  | 'invalid-file' // image callback got a file of a wrong type / size
  | 'invalid-options' // bad init / startFrame options
  | 'recreate-save-timeout'; // mailcraft/react: the design could not be read before a re-creation / unmount (recent edits may be lost)

export const ERROR_CODES: readonly MailcraftErrorCode[] = ['invalid-design', 'destroyed', 'timeout', 'opaque-origin', 'invalid-file', 'invalid-options', 'recreate-save-timeout'];

export class MailcraftError extends Error {
  readonly code: MailcraftErrorCode;
  constructor(code: MailcraftErrorCode, message: string) {
    super(message.startsWith('mailcraft') ? message : `mailcraft: ${message}`);
    this.name = 'MailcraftError';
    this.code = code;
  }
}

export const isErrorCode = (v: unknown): v is MailcraftErrorCode => typeof v === 'string' && (ERROR_CODES as readonly string[]).includes(v);

/** Validate a design given to `loadDesign` / the `design` option. Partial designs are fine; non-objects are not. */
export function assertDesignInput(design: unknown): void {
  if (typeof design !== 'object' || design === null || Array.isArray(design)) {
    throw new MailcraftError('invalid-design', `design must be an object, got ${design === null ? 'null' : Array.isArray(design) ? 'an array' : typeof design}; the current design was kept`);
  }
  const rows = (design as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) throw new MailcraftError('invalid-design', 'design.rows must be an array; the current design was kept');
}
