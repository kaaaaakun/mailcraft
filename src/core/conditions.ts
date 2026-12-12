/**
 * Display conditions (ROADMAP 6-3): a row is sent only to some recipients, e.g. VIP customers.
 *
 *   design:  row.condition = { id: 'vip', label: 'VIP customers' }         (only the id and a label to show)
 *   host:    displayConditions: [{ id: 'vip', label: 'VIP customers', before: '{% if customer.vip %}', after: '{% endif %}' }]
 *   export:  <!--{% if customer.vip %}--><tr>…the row…</tr><!--{% endif %}-->
 *
 * Security: `before` / `after` are template code that the ESP runs, so they are never stored in the design. A loaded or
 * imported design only names a condition; its code comes from the host's list when the email is rendered. A design
 * that names a condition the host does not know is rendered without one (and `auditDesign` reports `condition-unknown`).
 *
 * Placement: the code goes inside HTML comments between the rows. Template engines (Liquid, Handlebars, Jinja,
 * Mailchimp `*|IF:|*`, AMPscript) run before the HTML is parsed and see the code wherever it is, so a false condition
 * removes the row; the HTML stays valid in every case (text between `<tr>`s would be moved out of the table by an HTML
 * parser), and previews / the editor simply show every row.
 *
 * Fail-open: if something removes the HTML comments before the template engine runs (a minifier / inliner, or the ESP
 * itself: Marketo strips every comment when a template is approved), the condition is gone and EVERY recipient gets the
 * row. Test-send to a recipient who does not match before relying on a condition (README "Display conditions").
 */
import type { Row } from './types.js';

/** One condition the host offers (`EditorOptions.displayConditions`, `RenderOptions.displayConditions`). */
export interface DisplayCondition {
  /** Stable id stored in the design (`row.condition.id`): letters, digits, `_ : . -`, at most 64 characters. */
  id: string;
  /** Name shown in the editor (row panel, canvas badge). */
  label: string;
  /** Template code before the row, e.g. `{% if customer.vip %}` / `*|IF:VIP|*` / `{{#if vip}}`. */
  before: string;
  /** Template code after the row, e.g. `{% endif %}` / `*|END:IF|*` / `{{/if}}`. */
  after: string;
  /** Optional longer explanation (shown under the picker). */
  description?: string;
}

/** What a row stores: the condition's id, and its label at the time it was picked (shown when the host no longer has it). */
export interface RowCondition {
  id: string;
  label?: string;
}

/** Size limits of a condition (also applied to a list that arrives over postMessage, embed/backend.ts). */
export const CONDITION_LIMITS = { id: 64, label: 120, code: 1000, description: 500, count: 200 } as const;
export const CONDITION_ID_RE = /^[A-Za-z0-9_:.-]{1,64}$/;

/**
 * Code that cannot go in an HTML comment, with the reason (conservative: real template code never needs any of these).
 * - `--` (ends a comment in old SGML-style parsers; `-->` / `--!>` in every parser), `<!` (nested markup), a leading `>` /
 *   `->` (`<!-->` / `<!--->` are whole comments), a trailing `-` (`--->`);
 * - an Outlook conditional-comment lookalike (`[if mso]>` / `<![endif]`): Word would read the comment as a condition;
 * - control characters other than tab / CR / LF.
 */
const CODE_RULES: [RegExp, string][] = [
  [/--|<!|^-?>|-$/, 'would end the HTML comment it is placed in (--, <!, a leading > / -> or a trailing -)'],
  [/^\s*\[if\b|\[endif\]/i, 'looks like an Outlook conditional comment ([if …] / [endif])'],
  // eslint-disable-next-line no-control-regex -- the point of the rule
  [/[\0-\x08\x0b\x0c\x0e-\x1f]/, 'contains a control character'],
];

/**
 * Why `code` cannot be used as a condition's `before` / `after`, or '' when it can (for host diagnostics; the renderer
 * just leaves such a condition out).
 */
export function conditionCodeProblem(code: unknown): string {
  if (typeof code !== 'string' || !code.trim()) return 'empty';
  if (code.length > CONDITION_LIMITS.code) return `longer than ${CONDITION_LIMITS.code} characters`;
  for (const [re, why] of CODE_RULES) if (re.test(code)) return why;
  return '';
}
/** The same rules without the messages (what the renderer needs; the messages stay out of render-only bundles). */
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const BAD_CODE = /--|<!|^-?>|-$|^\s*\[if\b|\[endif\]|[\0-\x08\x0b\x0c\x0e-\x1f]/i;
const codeOk = (code: unknown): code is string => typeof code === 'string' && !!code.trim() && code.length <= CONDITION_LIMITS.code && !BAD_CODE.test(code);

/**
 * The host's usable conditions by id: a valid id, a label, and code that can be placed in a comment (see
 * `conditionProblems` for why one is left out). The first of two with the same id wins.
 */
export function conditionsById(list: unknown): Map<string, DisplayCondition> {
  const byId = new Map<string, DisplayCondition>();
  if (Array.isArray(list)) for (const c of list as unknown[]) {
    const { id, label, before, after, description } = (c ?? {}) as Partial<Record<keyof DisplayCondition, unknown>>;
    if (typeof id === 'string' && CONDITION_ID_RE.test(id) && !byId.has(id) && typeof label === 'string' && label.trim() && codeOk(before) && codeOk(after)) {
      byId.set(id, { id, label: label.trim().slice(0, CONDITION_LIMITS.label), before, after, ...(typeof description === 'string' ? { description: description.slice(0, CONDITION_LIMITS.description) } : {}) });
    }
  }
  return byId;
}

/** Why each condition of `list` that `conditionsById` leaves out is unusable (empty when every one is fine). */
export function conditionProblems(list: unknown): string[] {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return ['displayConditions must be an array'];
  const seen = new Set<string>();
  const out: string[] = [];
  (list as unknown[]).forEach((c, i) => {
    const at = `displayConditions[${i}]`;
    if (typeof c !== 'object' || c === null) { out.push(`${at}: not an object`); return; }
    const { id, label, before, after } = c as Partial<Record<keyof DisplayCondition, unknown>>;
    if (typeof id !== 'string' || !CONDITION_ID_RE.test(id)) { out.push(`${at}: invalid id`); return; }
    if (seen.has(id)) { out.push(`${at}: duplicate id "${id}"`); return; }
    seen.add(id);
    if (typeof label !== 'string' || !label.trim()) out.push(`${at} (${id}): missing label`);
    for (const [k, v] of [['before', before], ['after', after]] as const) { const p = conditionCodeProblem(v); if (p) out.push(`${at} (${id}).${k}: ${p}`); }
  });
  return out;
}

/** `row.condition` from JSON (validate.ts): `{ id, label? }` or nothing. */
export function normalizeRowCondition(raw: unknown, onError: (message: string) => void): RowCondition | undefined {
  if (raw === undefined || raw === null) return undefined;
  const { id, label } = (typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !CONDITION_ID_RE.test(id)) { onError('invalid; removed'); return undefined; }
  const l = typeof label === 'string' ? label.trim().slice(0, CONDITION_LIMITS.label) : '';
  return { id, ...(l ? { label: l } : {}) };
}

/** The host's condition of a row, or undefined (no condition, or one the host does not offer). */
export function conditionOf(row: Pick<Row, 'condition'>, byId: Map<string, DisplayCondition>): DisplayCondition | undefined {
  return row.condition ? byId.get(row.condition.id) : undefined;
}

/** A rendered row (`<tr>…</tr>`) inside its condition's code, in comments (see the top of this file). */
export const wrapRowHtml = (html: string, c: DisplayCondition | undefined): string => (c ? `<!--${c.before}-->${html}<!--${c.after}-->` : html);
