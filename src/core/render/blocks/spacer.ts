import type { SpacerBlock } from '../../types.js';

export const renderSpacer = (b: SpacerBlock): string =>
  `<div style="height:${b.height}px;line-height:${b.height}px;font-size:0;">&nbsp;</div>`;
