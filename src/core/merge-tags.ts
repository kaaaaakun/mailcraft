import { safeImgSrc, safeUrl } from './safe.js';

/**
 * Merge tags (personalization placeholders such as `{{first_name}}`, Mailchimp `*|FNAME|*`, `%%first_name%%`): the host's
 * list, normalized, and the patterns the editor uses to show them as chips. Pure (no DOM), so the preview / SDK can reuse it.
 *
 * The design stores a merge tag as its plain text (`{{first_name}}`) inside the text / heading / button / URL fields, so the
 * exported HTML and plain text contain exactly what the ESP expects and designs without tags are unaffected. The canvas only
 * decorates that text (editor/merge-tags.ts).
 */

/** One merge tag, or a group of them (`mergeTags`). Same shape as Unlayer's `mergeTags` entries. */
export interface MergeTag {
  /** Label shown in the picker (e.g. "First name"). */
  name: string;
  /** The text inserted, exactly as the ESP expects it (e.g. `{{first_name}}`). Default: the key / name in the chosen syntax. */
  value?: string;
  /** Example value shown in the preview instead of the tag (e.g. "Alex"). */
  sample?: string;
  /** Nested tags: this entry is a group. */
  mergeTags?: MergeTagsInput;
}
/** A list, or an object keyed by tag key (Unlayer style: `{ first_name: { name: 'First name', value: '{{first_name}}' } }`). */
export type MergeTagsInput = MergeTag[] | Record<string, MergeTag>;

/** Delimiters of the default value (`{{key}}`) and of the typed trigger in the editor. */
export type MergeTagSyntax = 'curly' | 'mailchimp' | 'percent' | { open: string; close: string };

export interface ResolvedMergeTag {
  name: string;
  value: string;
  sample?: string;
  /** Names of the enclosing groups, outermost first. */
  group: string[];
}

const PRESETS = { curly: { open: '{{', close: '}}' }, mailchimp: { open: '*|', close: '|*' }, percent: { open: '%%', close: '%%' } } as const;

export function mergeTagDelims(syntax?: MergeTagSyntax): { open: string; close: string } {
  if (typeof syntax === 'object' && syntax && typeof syntax.open === 'string' && typeof syntax.close === 'string') {
    const open = syntax.open.slice(0, 8);
    const close = syntax.close.slice(0, 8);
    // (nothing that could start markup; an empty delimiter would match everywhere)
    if (open.trim() && close.trim() && !/[<>&"'\s]/.test(open + close)) return { open, close };
  }
  return PRESETS[typeof syntax === 'string' && syntax in PRESETS ? syntax : 'curly'];
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : ''); // eslint-disable-line no-control-regex

/** Flatten the host's (possibly nested) list. Invalid entries are skipped; at most 2000 tags, 6 levels. */
export function resolveMergeTags(input: unknown, syntax?: MergeTagSyntax): ResolvedMergeTag[] {
  const { open, close } = mergeTagDelims(syntax);
  const out: ResolvedMergeTag[] = [];
  const walk = (list: unknown, group: string[]) => {
    if (!list || typeof list !== 'object' || group.length > 6) return;
    const entries: [string | null, unknown][] = Array.isArray(list) ? list.map((v) => [null, v]) : Object.entries(list);
    for (const [key, raw] of entries) {
      if (out.length >= 2000) return;
      if (!raw || typeof raw !== 'object') continue;
      const e = raw as Record<string, unknown>;
      const name = str(e.name, 100) || str(key, 100);
      if (!name) continue;
      if (e.mergeTags && typeof e.mergeTags === 'object') { walk(e.mergeTags, [...group, name]); continue; }
      const base = str(key, 100) || name.replace(/\s+/g, '_');
      const value = str(e.value, 200) || `${open}${base}${close}`;
      const sample = str(e.sample, 500);
      out.push({ name, value, ...(sample ? { sample } : {}), group });
    }
  };
  walk(input, []);
  return out;
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Global regex of the merge tags shown as chips: any token in the chosen syntax (`{{ anything }}` up to 80 characters on one
 * line, without the delimiter characters inside) plus the exact values of the host's tags (custom forms such as `{{ name | default: "there" }}`).
 */
export function mergeTagPattern(tags: ResolvedMergeTag[], syntax?: MergeTagSyntax): RegExp {
  const { open, close } = mergeTagDelims(syntax);
  const stop = [...new Set(open + close)].map((c) => (/[\]\\^-]/.test(c) ? `\\${c}` : c)).join('');
  const generic = `${reEsc(open)}[^\\n${stop}]{1,80}${reEsc(close)}`;
  const exact = [...new Set(tags.map((t) => t.value))].sort((a, b) => b.length - a.length).map(reEsc);
  return new RegExp([...exact, generic].join('|'), 'g');
}

const htmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Text / non-URL parts: every form a value can take (fully escaped, text-escaped, raw) becomes the escaped sample. */
function samplesInText(html: string, list: ResolvedMergeTag[]): string {
  let out = html;
  for (const t of list) {
    const safe = htmlEsc(t.sample!);
    const forms = [htmlEsc(t.value), t.value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), t.value];
    for (const f of new Set(forms)) out = out.split(f).join(safe);
  }
  return out;
}

const decodeAttr = (v: string) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** `href` / `src` attributes (as the exporter writes them: double-quoted). */
const URL_ATTR = /(\s(href|src)\s*=\s*")([^"]*)(")/gi;

/**
 * Replace every tag that has a `sample` with it, in exported HTML (for previews only). The sample is always inserted
 * escaped. In `href` / `src` it is URL-encoded unless it is the whole URL, and the result must pass `safeUrl` /
 * `safeImgSrc` again — a sample such as `javascript:…` leaves the tag in place instead.
 */
export function applyMergeTagSamples(html: string, tags: ResolvedMergeTag[]): string {
  const list = [...tags].filter((t) => t.sample !== undefined).sort((a, b) => b.value.length - a.value.length);
  if (!list.length) return html;
  let out = '';
  let last = 0;
  for (const m of html.matchAll(URL_ATTR)) {
    out += samplesInText(html.slice(last, m.index), list);
    const raw = decodeAttr(m[3]);
    let url = raw;
    const whole = list.find((t) => t.value === raw.trim());
    if (whole) url = whole.sample!;
    else for (const t of list) url = url.split(t.value).join(encodeURIComponent(t.sample!));
    const ok = m[2].toLowerCase() === 'src' ? safeImgSrc(url) : safeUrl(url);
    out += m[1] + (ok && url !== raw ? htmlEsc(ok) : m[3]) + m[4];
    last = m.index! + m[0].length;
  }
  return out + samplesInText(html.slice(last), list);
}
