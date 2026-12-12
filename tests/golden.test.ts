/**
 * Golden (snapshot) tests for the email exporter.
 * Each fixture design is rendered and compared with `tests/golden/__output__/<name>.html`, so any change to the exported
 * HTML shows up as a reviewable diff in the PR. After an intentional change run `npx vitest run tests/golden.test.ts -u`
 * and review `git diff tests/golden/__output__` before committing.
 *
 * The stored files are `pretty(html)`: a newline is inserted before every `<tr` and every `<!--[if` so that diffs are
 * per row / per conditional block instead of one huge line. The mapping is injective (remove exactly one newline before
 * each of those tokens to get the exact output back, see `unpretty` in tests/e2e/export-shots.mjs), so the comparison is
 * still byte-exact; the product output itself is not changed.
 */
import { describe, expect, it } from 'vitest';
import { createSampleDesign } from '../src/templates/sample';
import { createFromTemplate, starterPatterns } from '../src/templates';
import { base } from '../src/templates/kit';
import { renderHtml, type RenderOptions } from '../src/core/render';
import type { Design } from '../src/core/types';
import { byteLength, htmlProblems } from './helpers/htmlCheck';

const fixtures = import.meta.glob<Design>('./golden/fixtures/*.json', { eager: true, import: 'default' });

interface Case { name: string; design: Design; opts?: RenderOptions }

export const pretty = (html: string) => html.replace(/<tr|<!--\[if/g, (m) => `\n${m}`);
const unpretty = (s: string) => s.replace(/\n(?=<tr|<!--\[if)/g, '');

/** Every starter pattern stacked in one email (ROADMAP 4-2): their exported HTML is reviewed like the templates'. */
const allPatterns = (lang: 'en' | 'ja'): Design => {
  const d = base(lang, lang === 'ja' ? 'すべてのパターンを並べたプレビューです。' : 'Every starter pattern, one after the other.');
  for (const p of starterPatterns) d.rows.push(...p.create({ locale: lang }));
  return d;
};

const cases: Case[] = [
  { name: 'sample-en', design: createSampleDesign('en'), opts: { title: 'Maple & Co.' } },
  { name: 'sample-ja', design: createSampleDesign('ja'), opts: { title: 'Maple & Co.', lang: 'ja' } },
  // Starter templates (src/templates): one marketing email in English, one transactional email in Japanese.
  { name: 'template-welcome-en', design: createFromTemplate('welcome', { locale: 'en' })!, opts: { title: 'Welcome' } },
  { name: 'template-order-receipt-ja', design: createFromTemplate('order-receipt', { locale: 'ja' })!, opts: { title: 'ご注文の確認' } },
  { name: 'patterns-en', design: allPatterns('en'), opts: { title: 'Patterns' } },
  { name: 'patterns-ja', design: allPatterns('ja'), opts: { title: 'パターン' } },
  // Display conditions (ROADMAP 6-3): the second row for VIPs only, in Liquid; a condition the host does not offer is left out.
  {
    name: 'display-conditions',
    design: ((d) => { d.rows[1].condition = { id: 'vip', label: 'VIP' }; d.rows[3].condition = { id: 'gone' }; return d; })(createSampleDesign('en')),
    opts: { title: 'Conditions', displayConditions: [{ id: 'vip', label: 'VIP', before: '{% if customer.vip %}', after: '{% endif %}' }] },
  },
  { name: 'sample-en-minified', design: createSampleDesign('en'), opts: { title: 'Maple & Co.', minify: true } },
  {
    name: 'options',
    design: createSampleDesign('en'),
    opts: { title: 'RTL "test"', lang: 'ar', dir: 'rtl', preheader: 'Override <preheader>', colorScheme: 'light only', headHtml: '<link rel="stylesheet" href="https://fonts.example.com/a.css">' },
  },
  ...Object.keys(fixtures)
    .sort()
    .map((f) => ({ name: f.replace(/^.*\/|\.json$/g, ''), design: structuredClone(fixtures[f]) })),
  // Block-level dark colors + uncolored Custom HTML, with dark support forced on: text / links must stay readable.
  { name: 'dark-partial-forced', design: structuredClone(fixtures['./golden/fixtures/dark-partial.json']), opts: { colorScheme: 'light dark' } },
  // The html block of `blocks.json` (class, <style>, MSO comment) emitted verbatim.
  { name: 'blocks-trusted-html', design: structuredClone(fixtures['./golden/fixtures/blocks.json']), opts: { trustedHtml: true } },
];

/** Gmail clips the message body above ~102KB; keep the bundled designs well under it. */
const GMAIL_CLIP_BYTES = 102 * 1024;

describe('golden email output', () => {
  for (const c of cases) {
    it(c.name, async () => {
      const html = renderHtml(c.design, c.opts);
      expect(htmlProblems(html)).toEqual([]);
      expect(byteLength(html)).toBeLessThan(GMAIL_CLIP_BYTES);
      expect(unpretty(pretty(html))).toBe(html);
      await expect(pretty(html)).toMatchFileSnapshot(`./golden/__output__/${c.name}.html`);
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
  it('checks the Outlook view of conditional comments', () => {
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><!--[if mso]><table><tr><td><![endif]--><p>x</p></body></html>')).toEqual(['outlook view: unbalanced <table> (+1)', 'outlook view: unbalanced <tr> (+1)', 'outlook view: unbalanced <td> (+1)']);
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><!--[if mso]><v:roundrect><w:anchorlock/></v:roundrect><![endif]--></body></html>')).toEqual([]);
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><!--[if mso]><div/><![endif]--></body></html>')).toEqual(['outlook view: unbalanced <div> (+1)']);
  });
  it('accepts a clean document', () => {
    expect(htmlProblems('<!DOCTYPE html><html><head><title>x</title></head><body><!--[if mso]><table><tr><td><![endif]--><p>x</p><!--[if mso]></td></tr></table><![endif]--></body></html>')).toEqual([]);
  });
});
