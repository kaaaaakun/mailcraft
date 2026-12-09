/**
 * Golden (snapshot) tests for the email exporter.
 * Each fixture design is rendered and compared with `tests/golden/__output__/<name>.html`, so any change to the exported
 * HTML shows up as a reviewable diff in the PR. After an intentional change run `npx vitest run tests/golden.test.ts -u`
 * and review the updated .html files.
 */
import { describe, expect, it } from 'vitest';
import { createSampleDesign } from '../src/core/defaults';
import { renderHtml, type RenderOptions } from '../src/core/render';
import type { Design } from '../src/core/types';
import { byteLength, htmlProblems } from './helpers/htmlCheck';

const fixtures = import.meta.glob<Design>('./golden/fixtures/*.json', { eager: true, import: 'default' });

interface Case { name: string; design: Design; opts?: RenderOptions }

const cases: Case[] = [
  { name: 'sample-en', design: createSampleDesign('en'), opts: { title: 'Maple & Co.' } },
  { name: 'sample-ja', design: createSampleDesign('ja'), opts: { title: 'Maple & Co.', lang: 'ja' } },
  { name: 'sample-en-minified', design: createSampleDesign('en'), opts: { title: 'Maple & Co.', minify: true } },
  {
    name: 'options',
    design: createSampleDesign('en'),
    opts: { title: 'RTL "test"', lang: 'ar', dir: 'rtl', preheader: 'Override <preheader>', colorScheme: 'light only', headHtml: '<link rel="stylesheet" href="https://fonts.example.com/a.css">' },
  },
  ...Object.keys(fixtures)
    .sort()
    .map((f) => ({ name: f.replace(/^.*\/|\.json$/g, ''), design: structuredClone(fixtures[f]) })),
];

/** Gmail clips the message body above ~102KB; keep the bundled designs well under it. */
const GMAIL_CLIP_BYTES = 102 * 1024;

describe('golden email output', () => {
  for (const c of cases) {
    it(c.name, async () => {
      const html = renderHtml(c.design, c.opts);
      expect(htmlProblems(html)).toEqual([]);
      expect(byteLength(html)).toBeLessThan(GMAIL_CLIP_BYTES);
      await expect(html).toMatchFileSnapshot(`./golden/__output__/${c.name}.html`);
    });
  }

  it('is deterministic (ids and random values never leak into the output)', () => {
    expect(renderHtml(createSampleDesign('en'))).toBe(renderHtml(createSampleDesign('en')));
  });
});

describe('htmlProblems (self-test)', () => {
  it('flags broken markup', () => {
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><table><tr><td>a</table></body></html>')).not.toEqual([]);
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><!--[if mso]>x</body></html>')).not.toEqual([]);
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><p a="1" a="2">x</p></body></html>')).not.toEqual([]);
  });
  it('accepts a clean document', () => {
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><!--[if mso]><table><tr><td><![endif]--><p>x</p><!--[if mso]></td></tr></table><![endif]--></body></html>')).toEqual([]);
  });
});
