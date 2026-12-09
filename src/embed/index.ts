/** Embed SDK entry. See docs/EMBEDDING.md. */
import { createMailcraft, init } from './sdk.js';
import { startFrame } from './frame.js';
import { PROTOCOL_VERSION } from './protocol.js';

export { createMailcraft, init, startFrame, PROTOCOL_VERSION };
export type { StartFrameOptions, FrameHandle } from './frame.js';
export type * from './types.js';

/**
 * Namespace object for Unlayer-like code: `mailcraft.init({...})`. In the UMD build the same functions are also on the
 * global (`window.mailcraft.init` / `window.Mailcraft.init`).
 */
export const mailcraft = { init, createMailcraft, startFrame, protocolVersion: PROTOCOL_VERSION } as const;
