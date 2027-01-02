/**
 * `mailcraft/blocks`: first-party blocks built on the public custom-block API (ROADMAP 3-5). Opt in per editor / per
 * render with `defineBlocks([...])`; nothing here is registered globally, and importing one block does not pull in the
 * others (each is a plain object; this entry has no side effects).
 */
export { listBlock, createListBlock, listItems, LIST_ITEMS, LIST_TEXT, type ListAttrs, type ListEntry, type ListBlockOptions } from './list.js';
export { tableBlock, createTableBlock, TABLE_ROWS, TABLE_COLUMNS, TABLE_TEXT, type TableAttrs, type TableBlockOptions } from './table.js';
export { menuBlock, menuItems, MENU_ITEMS, type MenuAttrs, type MenuLink } from './menu.js';
export { socialBlock, createSocialBlock, socialItems, socialIconBaseUrl, SOCIAL_SERVICES, SOCIAL_ITEMS, type SocialAttrs, type SocialLink, type SocialService, type SocialBlockOptions } from './social.js';
export { videoBlock, createVideoBlock, VIDEO_BUTTON_TEXT, youtubeVideoId, youtubeThumbnailUrl, type VideoAttrs, type VideoBlockOptions } from './video.js';
