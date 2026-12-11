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
 * parser), and previews / the editor simply show every row. Do not run the export through a tool that strips comments.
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

export const CONDITION_ID_RE = /^[A-Za-z0-9_:.-]{1,64}$/;
const CODE_MAX = 1000;
const LABEL_MAX = 120;

/** `code` can be put in an HTML comment: it must not end it early (`-->`, `--!>`, a leading `>` / `->`, a trailing `-`) or
 * open markup in it (`<!-`); `<` alone (`{% if n < 3 %}`) is fine. At most 1000 characters. */
const codeOk = (code: unknown): code is string =>
  typeof code === 'string' && !!code.trim() && code.length <= CODE_MAX && !/-->|--!>|<!-|^-?>|-$/.test(code);

/**
 * Why `code` cannot be used as a condition's `before` / `after`, or '' when it can (for host diagnostics; the renderer
 * just leaves such a condition out).
 */
export function conditionCodeProblem(code: unknown): string {
  if (typeof code !== 'string' || !code.trim()) return 'empty';
  if (code.length > CODE_MAX) return `longer than ${CODE_MAX} characters`;
  return codeOk(code) ? '' : 'would end the HTML comment it is placed in (-->, --!>, <!-, a leading > / -> or a trailing -)';
}

/**
 * The host's usable conditions by id: a valid id, a label, and code that can be placed in a comment (see
 * `conditionProblems` for why one is left out). The first of two with the same id wins.
 */
export function conditionsById(list: unknown): Map<string, DisplayCondition> {
  const byId = new Map<string, DisplayCondition>();
  if (Array.isArray(list)) for (const c of list as unknown[]) {
    const { id, label, before, after, description } = (c ?? {}) as Partial<Record<keyof DisplayCondition, unknown>>;
    if (typeof id === 'string' && CONDITION_ID_RE.test(id) && !byId.has(id) && typeof label === 'string' && label.trim() && codeOk(before) && codeOk(after)) {
      byId.set(id, { id, label: label.trim().slice(0, LABEL_MAX), before, after, ...(typeof description === 'string' && description.trim() ? { description: description.trim() } : {}) });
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
  if (label !== undefined && typeof label !== 'string') onError('label: not a string; removed');
  const l = typeof label === 'string' ? label.trim().slice(0, LABEL_MAX) : '';
  return { id, ...(l ? { label: l } : {}) };
}

/** The host's condition of a row, or undefined (no condition, or one the host does not offer). */
export function conditionOf(row: Pick<Row, 'condition'>, byId: Map<string, DisplayCondition>): DisplayCondition | undefined {
  return row.condition ? byId.get(row.condition.id) : undefined;
}

/** A rendered row (`<tr>…</tr>`) inside its condition's code, in comments (see the top of this file). */
export const wrapRowHtml = (html: string, c: DisplayCondition | undefined): string => (c ? `<!--${c.before}-->${html}<!--${c.after}-->` : html);
