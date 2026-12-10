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
interface Sampled { value: string; sample: string }
function samplesInText(html: string, list: Sampled[]): string {
  let out = html;
  for (const t of list) {
    const safe = htmlEsc(t.sample);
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
 * escaped. In `href` / `src` it is URL-encoded unless it is the whole URL or its start (the base URL), and the result must pass `safeUrl` /
 * `safeImgSrc` again — a sample such as `javascript:…` leaves the tag in place instead.
 */
export function applyMergeTagSamples(html: string, tags: ResolvedMergeTag[]): string {
  const list: Sampled[] = tags.flatMap((t) => (t.sample === undefined ? [] : [{ value: t.value, sample: t.sample }])).sort((a, b) => b.value.length - a.value.length);
  if (!list.length) return html;
  let out = '';
  let last = 0;
  for (const m of html.matchAll(URL_ATTR)) {
    out += samplesInText(html.slice(last, m.index), list);
    const raw = decodeAttr(m[3]);
    let url: string;
    const whole = list.find((t) => t.value === raw.trim());
    if (whole) url = whole.sample;
    else {
      // a leading tag (`{{site_url}}/blog`) is the base URL: its sample goes in as is; any other tag is a URL part (encoded)
      const lead = list.find((t) => raw.trimStart().startsWith(t.value));
      let rest = lead ? raw.trimStart().slice(lead.value.length) : raw;
      for (const t of list) rest = rest.split(t.value).join(encodeURIComponent(t.sample));
      url = lead ? lead.sample + rest : rest;
    }
    const ok = m[2].toLowerCase() === 'src' ? safeImgSrc(url) : safeUrl(url);
    out += m[1] + (ok && url !== raw ? htmlEsc(ok) : m[3]) + m[4];
    last = m.index + m[0].length;
  }
  return out + samplesInText(html.slice(last), list);
}

/** A merge-tag problem in one string (`findMergeTagProblems`). */
export interface MergeTagProblem {
  /** `unknown`: a well-formed tag that is not in the list; `unbalanced`: an opening delimiter without its close or the reverse. */
  kind: 'unknown' | 'unbalanced';
  /** The text as written (the tag, or the broken piece such as `{{first_name}` / `first_name}}`). */
  text: string;
  /** Where `text` starts in the string. */
  index: number;
  /** Suggested replacement for `text` (the closest known tag / the completed tag), when there is one. */
  fix?: string;
}

const NAME_CHAR = /[\p{L}\p{N}_.-]/u;
const SIMPLE_INNER = /^\s*[\p{L}\p{N}_.-]+\s*$/u;
const keyOf = (inner: string) => inner.trim().toLowerCase();

/** Edit distance (small strings only: tag keys are capped at 80 characters). */
/** Edit distance, or `max + 1` as soon as it is known to exceed `max` (length gap, or a whole DP row above it). */
function distance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < low) low = cur[j];
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** At most this many problems per field (a pathological `'{{'.repeat(50000)` must not flood the Checks list). */
export const MAX_TAG_PROBLEMS = 50;
/** Per `known` list: the known keys, the token pattern and the closest known tag per unknown key (memo). */
interface Prepared { open: string; close: string; keys: Map<string, string>; tokens: RegExp; suggest: Map<string, string | null> }
const prepCache = new WeakMap<readonly string[], Prepared>();
const noList = new Map<string, Prepared>();

/**
 * Merge-tag problems in one field (pre-send checks): tags in the syntax that are not in `known` (only "simple" tags such
 * as `{{first_name}}`; helpers / filters / conditionals like `{{#if x}}`, `{{ x | upcase }}`, `*|IF:X|*`, `%%=v(@x)=%%` are
 * left alone), and delimiters without their partner (`{{first_name}`, `first_name}}`, a lone `*|FNAME`). Pure.
 */
export function findMergeTagProblems(value: string, opts: { known?: readonly string[]; syntax?: MergeTagSyntax } = {}): MergeTagProblem[] {
  if (typeof value !== 'string' || value.length > 200_000) return [];
  const { open, close } = mergeTagDelims(opts.syntax);
  // (no delimiter character at all: nothing to report; most fields)
  if (!value.includes(open[0]) && !value.includes(close[close.length - 1])) return [];
  const out: MergeTagProblem[] = [];
  const inner = (tok: string) => tok.slice(open.length, tok.length - close.length);
  // (per `known` list and syntax: built once, the audit calls this for every field with the same list)
  const prep = (): Prepared => {
    const known = (opts.known ?? []).filter((k) => typeof k === 'string' && k.startsWith(open) && k.endsWith(close) && k.length > open.length + close.length);
    return { open, close, keys: new Map(known.map((k) => [keyOf(inner(k)), k])), tokens: mergeTagPattern([], opts.syntax), suggest: new Map() };
  };
  let p = opts.known ? prepCache.get(opts.known) : noList.get(open + '\u0000' + close);
  if (p?.open !== open || p.close !== close) { p = prep(); if (opts.known) prepCache.set(opts.known, p); else noList.set(open + '\u0000' + close, p); }
  const knownKeys = p.keys;
  const memo = p.suggest;
  // 1. well-formed tags: unknown ones
  const tokens = p.tokens;
  tokens.lastIndex = 0;
  let masked = '';
  let last = 0;
  for (let m = tokens.exec(value); m; m = tokens.exec(value)) {
    masked += value.slice(last, m.index) + ' '.repeat(m[0].length);
    last = m.index + m[0].length;
    const body = inner(m[0]);
    if (!knownKeys.size || !SIMPLE_INNER.test(body) || knownKeys.has(keyOf(body))) continue;
    const key = keyOf(body);
    let best = memo.get(key);
    if (best === undefined) {
      const max = Math.max(1, Math.min(3, Math.floor(key.length / 3)));
      let bestD = max + 1;
      best = null;
      for (const [k, v] of knownKeys) {
        const d = distance(key, k, bestD - 1);
        if (d < bestD) { bestD = d; best = v; if (d <= 1) break; }
      }
      memo.set(key, best);
    }
    out.push({ kind: 'unknown', text: m[0], index: m.index, ...(best !== null ? { fix: best } : {}) });
    if (out.length >= MAX_TAG_PROBLEMS) return out;
  }
  masked += value.slice(last);
  // 2. what is left of the delimiters: unbalanced
  const nameAfter = (i: number) => { let j = i; while (j < masked.length && j - i < 80 && (NAME_CHAR.test(masked[j]) || (masked[j] === ' ' && j > i && NAME_CHAR.test(masked[j + 1] ?? '')))) j++; return j; };
  const nameBefore = (i: number) => { let j = i; while (j > 0 && i - j < 80 && NAME_CHAR.test(masked[j - 1])) j--; return j; };
  const partialAfter = (i: number) => { for (let n = close.length - 1; n > 0; n--) if (masked.startsWith(close.slice(0, n), i)) return n; return 0; };
  const partialBefore = (i: number) => { for (let n = open.length - 1; n > 0; n--) if (masked.slice(Math.max(0, i - n), i) === open.slice(open.length - n)) return n; return 0; };
  const same = open === close;
  const seen = new Set<number>();
  for (let i = masked.indexOf(open); i >= 0; i = masked.indexOf(open, i + open.length)) {
    const end = nameAfter(i + open.length);
    const named = /[\p{L}_]/u.test(value.slice(i + open.length, end)); // (a name, not just digits: `100%% sure` is not a tag)
    if (same && !named) continue;
    const p = partialAfter(end);
    const text = value.slice(i, end + p);
    out.push({ kind: 'unbalanced', text, index: i, ...(named ? { fix: open + value.slice(i + open.length, end) + close } : {}) });
    seen.add(i);
    if (out.length >= MAX_TAG_PROBLEMS) return out.sort((a, b) => a.index - b.index);
  }
  for (let i = masked.indexOf(close); i >= 0; i = masked.indexOf(close, i + close.length)) {
    if (seen.has(i)) continue;
    const start = nameBefore(i);
    const named = /[\p{L}_]/u.test(value.slice(start, i));
    if (same && !named) continue; // (`100%% sure`: not a tag)
    const p = named ? partialBefore(start) : 0;
    out.push({ kind: 'unbalanced', text: value.slice(start - p, i + close.length), index: start - p, ...(named ? { fix: open + value.slice(start, i) + close } : {}) });
    if (out.length >= MAX_TAG_PROBLEMS) break;
  }
  return out.sort((a, b) => a.index - b.index);
}
