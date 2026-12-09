/**
 * Building blocks for the starter templates: one shared palette (light + dark), block helpers on top of the core
 * `createDesign` / `createRow` / `createBlock`, and the common header / footer.
 *
 * Colors are brand-neutral (slate + one accent per template). Every text color has at least 4.5:1 contrast with its
 * background, in light and in dark mode (checked by `tests/templates.test.ts` through `auditDesign`).
 */
import { createBlock, createDesign, createRow, FONT_FAMILIES, pad } from '../core/defaults.js';
import type { Align, Block, ButtonBlock, Design, DividerBlock, HeadingBlock, Padding, Row, SpacerBlock, TextBlock } from '../core/types.js';

export type Lang = 'en' | 'ja';
export const langOf = (locale: unknown): Lang => (typeof locale === 'string' && locale.toLowerCase().startsWith('ja') ? 'ja' : 'en');

/** Neutral palette. `dark` values are used when the reader's client is in dark mode. */
export const C = {
  page: '#eef1f5',
  content: '#ffffff',
  ink: '#111827',
  body: '#374151',
  muted: '#4b5563',
  line: '#e5e7eb',
  soft: '#f5f7fa',
  dark: {
    page: '#0b0d12',
    content: '#161a22',
    ink: '#f3f4f6',
    body: '#d1d5db',
    muted: '#a7adb9',
    line: '#2c323d',
    soft: '#1f2430',
  },
} as const;

/** Accent colors: `bg` carries white text (>= 4.5:1), `text` is readable on white, `darkText` on the dark content background. */
export interface Accent { bg: string; darkBg: string; text: string; darkText: string; tint: string; darkTint: string }
export const ACCENTS = {
  blue: { bg: '#1d4ed8', darkBg: '#2563eb', text: '#1d4ed8', darkText: '#93b4fd', tint: '#eef3ff', darkTint: '#1b2540' },
  violet: { bg: '#6d28d9', darkBg: '#7c3aed', text: '#6d28d9', darkText: '#c4b5fd', tint: '#f3efff', darkTint: '#261d3d' },
  emerald: { bg: '#047857', darkBg: '#047857', text: '#047857', darkText: '#6ee7b7', tint: '#ecfdf5', darkTint: '#13291f' },
  rose: { bg: '#be123c', darkBg: '#be123c', text: '#be123c', darkText: '#fda4af', tint: '#fff1f3', darkTint: '#33161d' },
  amber: { bg: '#b45309', darkBg: '#b45309', text: '#9a3f06', darkText: '#fcd34d', tint: '#fff7ed', darkTint: '#2e2213' },
  slate: { bg: '#1f2937', darkBg: '#374151', text: '#1f2937', darkText: '#e5e7eb', tint: '#f3f4f6', darkTint: '#232833' },
} satisfies Record<string, Accent>;


/** `<a>` that takes the color of its text block (so the block's dark-mode color applies to links too). */
export function link(href: string, text: string): string {
  return `<a href="${href}" style="color:inherit;text-decoration:underline">${text}</a>`;
}
export function P(html: string): string {
  return `<p style="margin:0">${html}</p>`;
}
/** Paragraphs separated by a blank line. */
export function paras(...html: string[]): string {
  return html.map((h, i) => `<p style="margin:${i ? '12px' : '0'} 0 0">${h}</p>`).join('');
}

type O<T> = Partial<Omit<T, 'id' | 'type'>>;
/** Drops `undefined` values (an explicit `dark: undefined` would not match the JSON Schema). */
const defined = <T extends object>(o: T): T => {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
};

export function heading(text: string, o: O<HeadingBlock> = {}): HeadingBlock {
  return defined({ ...(createBlock('heading') as HeadingBlock), text, color: C.ink, dark: { color: C.dark.ink }, padding: pad(8, 24, 8, 24), ...o });
}
export function text(html: string, o: O<TextBlock> = {}): TextBlock {
  return defined({ ...(createBlock('text') as TextBlock), html: html.startsWith('<') ? html : P(html), color: C.body, fontSize: 16, lineHeight: 1.6, dark: { color: C.dark.body }, padding: pad(6, 24, 6, 24), ...o });
}
export function button(label: string, href: string, accent: Accent, o: O<ButtonBlock> = {}): ButtonBlock {
  return defined({
    ...(createBlock('button') as ButtonBlock),
    text: label,
    href,
    backgroundColor: accent.bg,
    color: '#ffffff',
    borderRadius: 8,
    fontSize: 16,
    innerPaddingY: 14,
    innerPaddingX: 30,
    dark: accent.darkBg !== accent.bg ? { backgroundColor: accent.darkBg } : undefined,
    padding: pad(12, 24, 12, 24),
    ...o,
  });
}
export function divider(o: O<DividerBlock> = {}): DividerBlock {
  return defined({ ...(createBlock('divider') as DividerBlock), color: C.line, dark: { color: C.dark.line }, padding: pad(12, 24, 12, 24), ...o });
}
export function spacer(height: number): SpacerBlock {
  return { ...(createBlock('spacer') as SpacerBlock), height };
}

export interface RowOpts { bg?: string; darkBg?: string; padding?: Padding; stackOnMobile?: boolean }
/** A row; `cols` holds the blocks of each column. */
export function row(ratios: number[], cols: Block[][], o: RowOpts = {}): Row {
  const r = createRow(ratios);
  cols.forEach((blocks, i) => r.columns[i].blocks.push(...blocks));
  if (o.bg) r.backgroundColor = o.bg;
  if (o.darkBg) r.dark = { backgroundColor: o.darkBg };
  r.padding = o.padding ?? pad(0, 0, 0, 0);
  if (o.stackOnMobile === false) r.stackOnMobile = false;
  return r;
}

/** Empty design with the template defaults: palette, dark backgrounds, language and a font stack for it. */
export function base(lang: Lang, preheader: string): Design {
  const d = createDesign();
  d.body.backgroundColor = C.page;
  d.body.contentBackgroundColor = C.content;
  d.body.dark = { backgroundColor: C.dark.page, contentBackgroundColor: C.dark.content };
  d.body.preheader = preheader;
  d.body.lang = lang;
  d.body.fontFamily = lang === 'ja' ? `-apple-system, 'Segoe UI', ${FONT_FAMILIES['Japanese (Gothic)']}` : FONT_FAMILIES['Sans-serif'];
  return d;
}

/** Brand name as a bold text line (a text logo, not a heading: the email's h1 comes first in the outline). */
export function brandLine(brand: string, accent: Accent, align: Align = 'left'): TextBlock {
  return text(`<p style="margin:0;font-weight:700">${escText(brand)}</p>`, { fontSize: 18, align, color: accent.text, dark: { color: accent.darkText }, padding: pad(4, 24, 4, 24) });
}
const escText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Brand line at the top (text logo: no image to host). */
export function header(brand: string, accent: Accent, align: Align = 'left', tagline?: string): Row {
  const blocks: Block[] = [brandLine(brand, accent, align)];
  if (tagline) blocks.push(text(tagline, { fontSize: 14, align, color: C.muted, dark: { color: C.dark.muted }, padding: pad(0, 24, 4, 24) }));
  return row([1], [blocks], { padding: pad(24, 0, 12, 0) });
}

export interface FooterCopy {
  /** Why the reader gets this email. */
  reason: string;
  /** Link labels. */
  preferences: string;
  unsubscribe?: string;
  /** Postal address line (CAN-SPAM / 特定電子メール法: sender name + address). */
  address: string;
}
/** Footer: divider, reason, preferences / unsubscribe links and the sender address. */
export function footer(f: FooterCopy): Row {
  const links = [link('{{preferences_url}}', f.preferences), ...(f.unsubscribe ? [link('{{unsubscribe_url}}', f.unsubscribe)] : [])].join(' &middot; ');
  return row(
    [1],
    [[
      divider({ padding: pad(20, 24, 8, 24) }),
      text(paras(f.reason, links, f.address), { fontSize: 14, lineHeight: 1.6, align: 'center', color: C.muted, dark: { color: C.dark.muted }, padding: pad(8, 32, 28, 32) }),
    ]],
  );
}

/** Builder output + metadata. */
export interface TemplateCopy<T> { en: T; ja: T }
