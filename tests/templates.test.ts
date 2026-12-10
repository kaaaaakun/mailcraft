/**
 * Starter templates (src/templates, roadmap Phase 4): every template, in every language, is a valid, exportable,
 * accessible design: validation, HTML problems, size, merge tags, links, font sizes, WCAG contrast (light + dark) and a
 * clean pre-send audit (`auditDesign`: no errors, no warnings, no infos).
 */
import { describe, expect, it } from 'vitest';
import { createFromTemplate, createSampleDesign, getStarterTemplate, starterPatterns, starterTemplates, TEMPLATE_MERGE_TAGS, type StarterTemplateId } from '../src/templates';
import { renderHtml } from '../src/core/render';
import { validateDesign } from '../src/core/validate';
import { contrastRatio, parseColor } from '../src/core/color';
import { auditDesign } from '../src/core/audit';
import type { Block, Design, Row } from '../src/core/types';
import { byteLength, htmlProblems } from './helpers/htmlCheck';

const LOCALES = ['en', 'ja'] as const;
const all = () => starterTemplates.flatMap((t) => LOCALES.map((locale) => ({ t, locale, d: t.create({ locale }) })));
const blocksOf = (d: Design) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => ({ r, b }))));

describe('starter templates: registry', () => {
  it('has the 8 templates with unique ids, names, descriptions and categories', () => {
    expect(starterTemplates.map((t) => t.id)).toEqual(['welcome', 'newsletter', 'product-launch', 'sale-coupon', 'event-invitation', 'order-receipt', 'password-reset', 're-engagement']);
    for (const t of starterTemplates) {
      for (const l of LOCALES) {
        expect(t.name[l].length, t.id).toBeGreaterThan(2);
        expect(t.description[l].length, t.id).toBeGreaterThan(10);
      }
      expect(t.tags.length).toBeGreaterThan(1);
    }
    expect(Object.isFrozen(starterTemplates)).toBe(true);
    expect(getStarterTemplate('welcome')?.category).toBe('onboarding');
    expect(createFromTemplate('nope')).toBeNull();
    const id: StarterTemplateId = 'order-receipt'; // the id union gives completion
    expect(getStarterTemplate(id)?.transactional).toBe(true);
  });

  it('returns a fresh design with new ids on every call; brand option; unknown locale falls back to English', () => {
    const a = createFromTemplate('welcome')!;
    const b = createFromTemplate('welcome')!;
    expect(a.rows[0].id).not.toBe(b.rows[0].id);
    a.rows.pop();
    expect(createFromTemplate('welcome')!.rows.length).toBe(b.rows.length);
    expect(JSON.stringify(createFromTemplate('welcome', { brand: 'Acme' }))).toContain('>Acme</p>');
    expect(renderHtml(createFromTemplate('welcome', { brand: 'A&B <i>x</i>' })!)).toContain('A&amp;B &lt;i&gt;x&lt;/i&gt;');
    expect(renderHtml(createFromTemplate('welcome', { locale: 'fr' })!)).toBe(renderHtml(createFromTemplate('welcome', { locale: 'en' })!));
    expect(createFromTemplate('welcome', { locale: 'ja-JP' })!.body.lang).toBe('ja');
  });
});

describe('starter templates: every template and language', () => {
  for (const { t, locale, d } of all()) {
    it(`${t.id} (${locale})`, () => {
      // valid as-is (normalizing changes nothing)
      const v = validateDesign(d);
      expect(v.errors, JSON.stringify(v.errors)).toEqual([]);
      expect(v.design).toEqual(d);

      // exports cleanly, well under Gmail's clipping limit
      const html = renderHtml(d, { title: t.name[locale] });
      expect(htmlProblems(html)).toEqual([]);
      expect(byteLength(html)).toBeLessThan(60 * 1024);
      expect(html).toContain('<meta name="color-scheme" content="light dark">');

      // preheader, language, no placeholder domains, no lorem, links are merge tags
      expect(d.body.preheader.length).toBeGreaterThan(20);
      expect(d.body.lang).toBe(locale);
      const json = JSON.stringify(d);
      expect(json).not.toMatch(/example\.(com|net|org)|lorem|href=\\"#\\"/i);
      for (const m of json.matchAll(/href=\\"([^"\\]*)/g)) expect(m[1], 'link').toMatch(/^\{\{[a-z_]+\}\}/);

      // the declared merge tags are exactly the ones used, and every one is documented
      const used = new Set([...json.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/g)].map((m) => m[1]));
      expect([...used].sort()).toEqual([...t.mergeTags].sort());
      for (const tag of used) expect(Object.keys(TEMPLATE_MERGE_TAGS), tag).toContain(tag);

      // footer: preferences link always; unsubscribe link for marketing email; sender address
      expect(json).toContain('{{preferences_url}}');
      expect(json).toContain('{{company_address}}');
      expect(json.includes('{{unsubscribe_url}}')).toBe(!t.transactional);

      // accessibility: one h1, readable font sizes, alt text on any image, button labels
      const bs = blocksOf(d);
      expect(bs.filter(({ b }) => b.type === 'heading' && b.level === 1)).toHaveLength(1);
      // heading outline: starts with the h1, never skips a level (h1 -> h3)
      const levels = bs.flatMap(({ b }) => (b.type === 'heading' ? [b.level] : []));
      expect(levels[0]).toBe(1);
      levels.forEach((l, i) => i && expect(l, `outline ${levels.join('')}`).toBeLessThanOrEqual(levels[i - 1] + 1));
      for (const { b } of bs) {
        if ('fontSize' in b) expect(b.fontSize, `${b.type} font size`).toBeGreaterThanOrEqual(14);
        if (b.type === 'image') expect(b.alt.trim()).not.toBe('');
        if (b.type === 'button') expect(b.text.trim().length).toBeGreaterThan(1);
      }
      for (const m of json.matchAll(/font-size:(\d+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(14);

      // the pre-send checklist finds nothing (transactional email has no unsubscribe link by design)
      const issues = auditDesign(d, { subject: t.name[locale], disable: t.transactional ? { 'unsubscribe-missing': true } : {} });
      expect(issues.map((i) => `${i.severity} ${i.code} ${i.path}`)).toEqual([]);
      if (t.transactional) expect(auditDesign(d).map((i) => i.code)).toEqual([]); // the preferences link counts as one

      // WCAG contrast of every text / heading / button label, light and dark (>= 4.5:1, 3:1 for large text)
      for (const mode of ['light', 'dark'] as const) for (const { r, b } of bs) checkContrast(d, r, b, mode);
    });
  }
});

function checkContrast(d: Design, r: Row, b: Block, mode: 'light' | 'dark') {
  const dark = mode === 'dark';
  const bg = (dark && r.dark?.backgroundColor) || r.backgroundColor || (dark && d.body.dark?.contentBackgroundColor) || d.body.contentBackgroundColor;
  let fg: string | undefined;
  let back = bg;
  let large = false;
  if (b.type === 'text') {
    fg = (dark && b.dark?.color) || b.color;
    large = b.fontSize >= 24;
  } else if (b.type === 'heading') {
    fg = (dark && b.dark?.color) || b.color;
    large = b.fontSize >= 19; // bold
  } else if (b.type === 'button') {
    fg = (dark && b.dark?.color) || b.color;
    back = (dark && b.dark?.backgroundColor) || b.backgroundColor;
    large = b.fontSize >= 24; // weight 600 is not bold for WCAG
  } else return;
  expect(parseColor(fg), `${b.type} color ${fg}`).not.toBeNull();
  const ratio = contrastRatio(fg, back);
  expect(ratio, `${mode} ${b.type} ${fg} on ${back}`).toBeGreaterThanOrEqual(large ? 3 : 4.5);
}

describe('merge tags and the sample', () => {
  it('every documented merge tag is used by some template or starter pattern, with en / ja descriptions and an example', () => {
    const used = new Set([...starterTemplates.flatMap((t) => [...t.mergeTags]), ...starterPatterns.flatMap((p) => [...p.mergeTags])]);
    for (const [k, v] of Object.entries(TEMPLATE_MERGE_TAGS)) {
      expect(used.has(k as never), k).toBe(true);
      expect(v.description.en && v.description.ja && v.example).toBeTruthy();
    }
  });

  it('createSampleDesign is the product-launch template with the MAPLE & CO. brand (also exported from the main entry)', async () => {
    const main = await import('../src');
    expect(main.createSampleDesign).toBe(createSampleDesign);
    expect(renderHtml(createSampleDesign('ja'))).toBe(renderHtml(createFromTemplate('product-launch', { locale: 'ja', brand: 'MAPLE & CO.' })!));
  });
});
