/**
 * `mailcraft/blocks`: first-party blocks built on the public custom-block API (ROADMAP 3-5). Opt in per editor / per
 * render with `defineBlocks([...])`; nothing here is registered globally, and importing one block does not pull in the
 * others (each is a plain object; this entry has no side effects).
 */
export { menuBlock, menuItems, MENU_ITEMS, type MenuAttrs, type MenuLink } from './menu.js';
export { videoBlock, createVideoBlock, youtubeVideoId, youtubeThumbnailUrl, type VideoAttrs, type VideoBlockOptions } from './video.js';
