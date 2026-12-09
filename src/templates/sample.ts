/**
 * The demo / sample design: the "product-launch" starter template with the brand "MAPLE & CO.".
 * Lives here (not in core/defaults.ts) so that core never imports the templates. Re-exported from the main entry.
 */
import type { Design } from '../core/types.js';
import { langOf } from './kit.js';
import { productLaunch } from './starters/launch.js';

/** `locale` only picks the copy ("en" or "ja"). Links and personal data are `{{merge_tags}}`. */
export function createSampleDesign(locale: string = 'en'): Design {
  return productLaunch(langOf(locale), 'MAPLE & CO.');
}
