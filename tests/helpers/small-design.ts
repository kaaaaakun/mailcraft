import { createSampleDesign } from '../../src';
import type { Design } from '../../src/core/types';

/**
 * A 3-row slice of the sample design (text; heading + text + button; a 1:2 row with heading | text + button), for editor tests
 * that need "some blocks" but not the whole sample. Every canvas re-render in jsdom costs ~0.2 ms per element, and the full
 * sample renders ~1,000 canvas elements, so a test that changes the design a few times spends seconds just re-rendering it
 * (and timed out under parallel load). This slice renders about half of that.
 */
export function smallDesign(): Design {
  const d = createSampleDesign();
  d.rows = [d.rows[0], d.rows[1], d.rows[4]];
  return d;
}
