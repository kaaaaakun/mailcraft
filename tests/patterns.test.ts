/**
 * Starter patterns (src/templates/patterns.ts, ROADMAP 4-2 step 2): every pattern, in every language, gives valid rows
 * that export cleanly and pass the pre-send checks inside an email (no errors, warnings or infos), with WCAG contrast in
 * light and dark mode on the pattern's own row backgrounds (so it does not depend on the email around it).
 */
import { describe, expect, it } from 'vitest';
import { getStarterPattern, starterPatterns, TEMPLATE_MERGE_TAGS, starterTemplates } from '../src/templates';
import { base, footer, heading, row } from '../src/templates/kit';
import { renderHtml } from '../src/core/render';
import { validateDesign } from '../src/core/validate';
import { contrastRatio, parseColor } from '../src/core/color';
import { auditDesign } from '../src/core/audit';
import type { Block, Design, Row } from '../src/core/types';
import { byteLength, htmlProblems } from './helpers/htmlCheck';

const LOCALES = ['en', 'ja'] as const;
const blocksOf = (rows: Row[]) => rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => ({ r, b }))));
const ids = (rows: Row[]) => rows.flatMap((r) => [r.id, ...r.columns.flatMap((c) => [c.id, ...c.blocks.map((b) => b.id)])]);

/** The pattern inside a minimal email: an h1 first (unless the pattern has one) and a footer (unless it is one). */
export function inEmail(rows: Row[], locale: 'en' | 'ja'): Design {
  const d = base(locale, locale === 'ja' ? 'パターンの確認用のプレビューテキストです。' : 'A preview text long enough for the checks.');
  const hasH1 = blocksOf(rows).some(({ b }) => b.type === 'heading' && b.level === 1);
  const json = JSON.stringify(rows);
  if (!hasH1) d.rows.push(row([1], [[heading(locale === 'ja' ? 'メールの見出し' : 'Email title', { level: 1 })]], { padding: { top: 16, right: 0, bottom: 8, left: 0 } }));
  d.rows.push(...rows);
  if (!json.includes('{{unsubscribe_url}}')) d.rows.push(footer({ reason: 'Why you get this.', preferences: 'Preferences', unsubscribe: 'Unsubscribe', address: '{{company_name}} &middot; {{company_address}}' }));
  return d;
}

describe('starter patterns: registry', () => {
  it('has the 8 patterns with unique ids, names, descriptions, categories and tags', () => {
    expect(starterPatterns.map((p) => p.id)).toEqual(['hero', 'features-3', 'testimonial', 'cta-band', 'product-grid', 'section-break', 'order-summary', 'footer-social']);
    for (const p of starterPatterns) {
      for (const l of LOCALES) {
        expect(p.name[l].length, p.id).toBeGreaterThan(1);
        expect(p.description[l].length, p.id).toBeGreaterThan(10);
      }
      expect(p.tags.length).toBeGreaterThan(2);
    }
    expect(Object.isFrozen(starterPatterns)).toBe(true);
    expect(getStarterPattern('hero')?.category).toBe('header');
    expect(getStarterPattern('nope')).toBeUndefined();
  });

  it('create() gives fresh rows with new ids each time; unknown locales fall back to English', () => {
    const a = getStarterPattern('product-grid')!.create();
    const b = getStarterPattern('product-grid')!.create();
    expect(ids(a).some((id) => ids(b).includes(id))).toBe(false);
    expect(JSON.stringify(getStarterPattern('hero')!.create({ locale: 'fr' })).replace(/"id":"[^"]+"/g, '')).toBe(JSON.stringify(getStarterPattern('hero')!.create({ locale: 'en' })).replace(/"id":"[^"]+"/g, ''));
    expect(JSON.stringify(getStarterPattern('hero')!.create({ locale: 'ja-JP' }))).toContain('ひとつの場所');
  });

  it('every documented merge tag is used by a template or a pattern', () => {
    const used = new Set([...starterTemplates.flatMap((t) => [...t.mergeTags]), ...starterPatterns.flatMap((p) => [...p.mergeTags])]);
    for (const k of Object.keys(TEMPLATE_MERGE_TAGS)) expect(used.has(k as never), k).toBe(true);
  });
});

describe('starter patterns: every pattern and language', () => {
  for (const p of starterPatterns) {
    for (const locale of LOCALES) {
      it(`${p.id} (${locale})`, () => {
        const rows = p.create({ locale });
        expect(rows.length).toBeGreaterThan(0);
        const d = inEmail(rows, locale);

        // valid as-is
        const v = validateDesign(d);
        expect(v.errors, JSON.stringify(v.errors)).toEqual([]);
        expect(v.design).toEqual(d);

        // exports cleanly and small
        const html = renderHtml(d, { title: p.name[locale] });
        expect(htmlProblems(html)).toEqual([]);
        expect(byteLength(renderHtml({ ...d, rows }))).toBeLessThan(30 * 1024);

        // merge tags: exactly the declared ones, all documented; links are merge tags; no placeholders
        const json = JSON.stringify(rows);
        const used = new Set([...json.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/g)].map((m) => m[1]));
        expect([...used].sort()).toEqual([...p.mergeTags].sort());
        for (const tag of used) expect(Object.keys(TEMPLATE_MERGE_TAGS), tag).toContain(tag);
        expect(json).not.toMatch(/example\.(com|net|org)|lorem|href=\\"#\\"/i);
        for (const m of json.matchAll(/href=\\"([^"\\]*)/g)) expect(m[1], 'link').toMatch(/^\{\{[a-z_]+\}\}/);

        // every row has its own background in light and dark mode (independent of the email's body colors)
        for (const r of rows) {
          expect(r.backgroundColor, `${p.id} row bg`).toBeTruthy();
          expect(r.dark?.backgroundColor, `${p.id} row dark bg`).toBeTruthy();
        }

        // readable sizes, heading levels at most h1 for the hero, h2/h3 elsewhere
        for (const { b } of blocksOf(rows)) {
          if ('fontSize' in b) expect(b.fontSize, `${b.type} font size`).toBeGreaterThanOrEqual(14);
          if (b.type === 'heading') expect(b.level).toBe(p.id === 'hero' ? 1 : b.level === 3 ? 3 : 2);
          if (b.type === 'button') expect(b.text.trim().length).toBeGreaterThan(1);
        }
        for (const m of json.matchAll(/font-size:(\d+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(14);

        // pre-send checks inside an email: nothing
        const issues = auditDesign(d, { subject: p.name[locale] });
        expect(issues.map((i) => `${i.severity} ${i.code} ${i.path}`)).toEqual([]);

        // WCAG contrast on the pattern's own backgrounds, light and dark
        for (const mode of ['light', 'dark'] as const) for (const { r, b } of blocksOf(rows)) checkContrast(r, b, mode);
      });
    }
  }
});

function checkContrast(r: Row, b: Block, mode: 'light' | 'dark') {
  const dark = mode === 'dark';
  const bg = ((dark && r.dark?.backgroundColor) || r.backgroundColor)!;
  let fg: string | undefined;
  let back = bg;
  let large = false;
  if (b.type === 'text') { fg = (dark && b.dark?.color) || b.color; large = b.fontSize >= 24; }
  else if (b.type === 'heading') { fg = (dark && b.dark?.color) || b.color; large = b.fontSize >= 19; }
  else if (b.type === 'button') { fg = (dark && b.dark?.color) || b.color; back = (dark && b.dark?.backgroundColor) || b.backgroundColor; large = b.fontSize >= 24; }
  else if (b.type === 'divider') { const c = (dark && b.dark?.color) || b.color; expect(parseColor(c)).not.toBeNull(); return; }
  else return;
  expect(parseColor(fg), `${b.type} color ${fg}`).not.toBeNull();
  const ratio = contrastRatio(fg, back);
  expect(ratio, `${mode} ${b.type} ${fg} on ${back}`).toBeGreaterThanOrEqual(large ? 3 : 4.5);
}
