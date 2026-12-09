/** Embed SDK entry. See docs/EMBEDDING.md. */
import { createMailcraft, init } from './sdk.js';
import { startFrame } from './frame.js';
import { PROTOCOL_VERSION, TimeoutError } from './protocol.js';
import { MailcraftError } from './errors.js';

export { createMailcraft, init, startFrame, PROTOCOL_VERSION, MailcraftError, TimeoutError };
export type { MailcraftErrorCode } from './errors.js';
export type { StartFrameOptions, FrameHandle } from './frame.js';
export type * from './types.js';

/**
 * Namespace object for Unlayer-like code: `mailcraft.init({...})`. In the UMD build the same functions are also on the
 * global (`window.mailcraft.init` / `window.Mailcraft.init`).
 */
export const mailcraft = { init, createMailcraft, startFrame, protocolVersion: PROTOCOL_VERSION } as const;
