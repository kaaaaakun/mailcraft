// @vitest-environment jsdom
/** Display conditions (ROADMAP 6-3): only the id is stored; the host's code wraps the row at render time. */
import { afterEach, describe, expect, it } from 'vitest';
import { auditDesign, createEditor, createSampleDesign, normalizeDesign, renderHtml, renderPlainText, validateDesign, type Design, type DisplayCondition, type EditorInstance } from '../src';
import { conditionCodeProblem, conditionProblems, conditionsById } from '../src/core/conditions';
import { conditionsData } from '../src/embed/backend';
import { lintEmail } from '../scripts/email-lint.mjs';

const VIP: DisplayCondition = { id: 'vip', label: 'VIP customers', before: '{% if customer.vip %}', after: '{% endif %}' };
const NEW: DisplayCondition = { id: 'new', label: 'New subscribers', before: '{% if customer.orders_count < 1 %}', after: '{% endif %}', description: 'No order yet' };
const LIST = [VIP, NEW];

/** The sample design with a condition on its second row. */
const withCondition = (cond: unknown = { id: 'vip', label: 'VIP customers' }): Design => {
  const d = createSampleDesign();
  (d.rows[1] as unknown as Record<string, unknown>).condition = cond;
  return d;
};
/** What an ESP does with the export: evaluates `{% if x %}…{% endif %}` (here: every condition false or true). */
const esp = (html: string, keep: boolean) => html.replace(/\{% if [^%]*%\}([\s\S]*?)\{% endif %\}/g, (_m, inner: string) => (keep ? inner : '')).replaceAll('<!---->', '');

describe('display conditions: core', () => {
  it('the design stores only { id, label }: code in a loaded design is dropped', () => {
    const d = normalizeDesign(withCondition({ id: 'vip', label: ' VIP ', before: '<script>alert(1)</script>', after: '-->' }));
    expect(d.rows[1].condition).toEqual({ id: 'vip', label: 'VIP' });
    const html = renderHtml(withCondition({ id: 'vip', before: '<script>alert(1)</script>' }), { displayConditions: LIST });
    expect(html).not.toContain('<script>');
    expect(html).toContain('<!--{% if customer.vip %}-->');
  });

  it('invalid row conditions are removed and reported', () => {
    for (const bad of [{ id: '' }, { id: 'a b' }, { id: 'x'.repeat(65) }, 'vip', ['vip'], { label: 'x' }]) {
      const r = validateDesign(withCondition(bad));
      expect(r.design?.rows[1].condition, JSON.stringify(bad)).toBeUndefined();
      expect(r.errors.some((e) => e.path === 'rows[1].condition'), JSON.stringify(bad)).toBe(true);
    }
    expect(validateDesign(withCondition()).errors).toEqual([]);
    expect(normalizeDesign(createSampleDesign()).rows.every((r) => !('condition' in r))).toBe(true);
  });

  it('export: the row between the code, in comments, and the HTML stays a valid table', () => {
    const html = renderHtml(withCondition(), { displayConditions: LIST });
    expect(html).toMatch(/<!--\{% if customer\.vip %\}--><tr>[\s\S]*?<\/tr><!--\{% endif %\}-->/);
    expect(html.match(/<!--\{%/g)).toHaveLength(2);
    // parsed as HTML, every row is still in the content table (text between <tr>s would be moved out of it)
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const content = doc.querySelector('table.mc-container')!;
    expect(content.querySelectorAll(':scope > tbody > tr').length).toBe(createSampleDesign().rows.length);
    expect(doc.body.textContent).not.toContain('{% if');
    // what the ESP sends: the row is gone when the condition is false, the rest is untouched
    const without = renderHtml(createSampleDesign(), { displayConditions: LIST });
    const row1 = /<table role="presentation" class="mc-container[\s\S]*?>\n([\s\S]*)\n<\/table>\n<\/td>/.exec(renderHtml({ ...createSampleDesign(), rows: [createSampleDesign().rows[1]] }))![1];
    expect(esp(html, true)).toBe(without);
    expect(esp(html, false)).toBe(without.replace(row1, ''));
  });

  it('a condition the host does not offer: no wrapper (and audit reports it)', () => {
    const html = renderHtml(withCondition({ id: 'gone', label: 'Old list' }), { displayConditions: LIST });
    expect(html).not.toContain('<!--{%');
    expect(html).toBe(renderHtml(createSampleDesign(), { displayConditions: LIST }));
    expect(renderHtml(withCondition())).not.toContain('<!--{%'); // no list at all
    const gone = withCondition({ id: 'gone', label: 'Old list' });
    const issues = auditDesign(gone, { renderOptions: { displayConditions: LIST } }).filter((i) => i.code === 'condition-unknown');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'warning', path: 'rows[1]', rowId: gone.rows[1].id });
    expect(issues[0].message).toContain('Old list');
    expect(auditDesign(withCondition(), { renderOptions: { displayConditions: LIST } }).some((i) => i.code === 'condition-unknown')).toBe(false);
    expect(auditDesign(withCondition(), { locale: 'ja' }).find((i) => i.code === 'condition-unknown')?.message).toContain('全員に送られます');
  });

  it('host code that would break out of the comment is refused', () => {
    for (const code of ['', '  ', '{% if a %}-->', '--!>', '<!-- x', '> x', '-> x', 'x -', 'a'.repeat(1001), 3, 'a -- > b', '<![CDATA[', '[if mso]>', ' [IF !mso]><!', '<![endif]', 'x [endif] y', 'a\u0000b', 'a\u001bb']) expect(conditionCodeProblem(code), JSON.stringify(code)).not.toBe('');
    expect(conditionCodeProblem('[if mso]>')).toMatch(/Outlook/);
    expect(conditionCodeProblem('a\u0000')).toMatch(/control/);
    for (const code of ['{% if a %}\n', '{%- if x -%}\t', '{% if list[0] %}']) expect(conditionCodeProblem(code), JSON.stringify(code)).toBe('');
    for (const code of ['{% if n < 3 %}', '{{#if vip}}', '*|IF:VIP|*', '%%[ IF @vip == "true" THEN ]%%', '{%- if x -%}']) expect(conditionCodeProblem(code), code).toBe('');
    const hostList = [VIP, { ...VIP }, { id: 'x y', label: 'x', before: 'a', after: 'b' }, { id: 'evil', label: 'Evil', before: '--><script>alert(1)</script><!--', after: 'b' }, { id: 'nolabel', label: '', before: 'a', after: 'b' }, null];
    const byId = conditionsById(hostList);
    const problems = conditionProblems(hostList);
    expect([...byId.keys()]).toEqual(['vip']);
    expect(problems).toHaveLength(5);
    const html = renderHtml(withCondition({ id: 'evil' }), { displayConditions: [{ id: 'evil', label: 'Evil', before: '--><script>alert(1)</script><!--', after: 'b' }] });
    expect(html).not.toContain('<script>');
  });

  it('plain text: the code on lines of their own around the row text', () => {
    const text = renderPlainText(withCondition(), { displayConditions: LIST });
    const lines = text.split('\n');
    const a = lines.indexOf('{% if customer.vip %}');
    const b = lines.indexOf('{% endif %}');
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a + 1);
    expect(lines.slice(a + 1, b).join('\n').trim()).not.toBe('');
    expect(renderPlainText(withCondition({ id: 'gone' }), { displayConditions: LIST })).toBe(renderPlainText(createSampleDesign()));
  });

  it('plain text with footnotes: a conditioned row keeps its links inline, so a false condition leaks no URL (PR #130 review M1)', () => {
    const d = createSampleDesign();
    d.rows = d.rows.slice(0, 2);
    d.rows[1].columns = [{ id: 'cv', blocks: [{ id: 'bv', type: 'text', padding: { top: 0, right: 0, bottom: 0, left: 0 }, html: '<p><a href="https://shop.test/vip-coupon-XYZ">Secret coupon</a></p>' } as never] }];
    d.rows[1].ratios = [1];
    d.rows[1].condition = { id: 'vip' };
    d.rows.push({ ...structuredClone(d.rows[1]), id: 'r-open', condition: undefined, columns: [{ id: 'co', blocks: [{ id: 'bo', type: 'text', padding: { top: 0, right: 0, bottom: 0, left: 0 }, html: '<p><a href="https://shop.test/">Hello shop</a></p>' } as never] }] });
    const text = renderPlainText(d, { displayConditions: LIST, links: 'footnotes' });
    const off = text.replace(/\{% if [^%]*%\}[\s\S]*?\{% endif %\}/g, '');
    expect(text).toContain('https://shop.test/vip-coupon-XYZ');
    expect(off).not.toContain('vip-coupon');
    expect(off).toContain('Hello shop [1]'); // the open row's footnote numbering has no hole
    expect(off).toContain('[1] https://shop.test/');
    // same for the HTML
    expect(esp(renderHtml(d, { displayConditions: LIST }), false)).not.toContain('vip-coupon');
    // an unknown condition: an ordinary row (footnotes as usual)
    d.rows[1].condition = { id: 'gone' };
    expect(renderPlainText(d, { displayConditions: LIST, links: 'footnotes' })).toContain('[1] https://shop.test/vip-coupon-XYZ');
  });

  it('email-lint: a conditioned export has the same findings as without', () => {
    const rules = (h: string) => lintEmail(h).findings.map((f) => `${f.rule}/${f.severity}`).sort();
    expect(rules(renderHtml(withCondition(), { displayConditions: LIST }))).toEqual(rules(renderHtml(createSampleDesign())));
  });

  it('embed: conditions arriving over postMessage are reduced to plain strings', () => {
    expect(conditionsData('x')).toBeUndefined();
    const got = conditionsData([{ ...VIP, extra: () => 1, label: 7 }, 'nope', { id: 'a'.repeat(100), before: 'x'.repeat(2000) }]);
    expect(got).toEqual([{ id: 'vip', label: '', before: VIP.before, after: VIP.after }, { id: 'a'.repeat(64), label: '', before: 'x'.repeat(1000), after: '' }]);
  });
});

let ed: EditorInstance | null = null;
afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });
const mount = (opts: Parameters<typeof createEditor>[1]) => { const el = document.createElement('div'); document.body.append(el); ed = createEditor(el, opts); return el; };
const selectRow = (el: HTMLElement, id: string) => { el.querySelector<HTMLElement>(`.mc-row[data-id="${id}"]`)!.click(); };

describe('display conditions: editor', () => {
  it('row panel picker: Everyone + the host conditions; a pick is one undo step; badge on the canvas', () => {
    const d = createSampleDesign();
    const rowId = d.rows[1].id;
    const el = mount({ design: d, locale: 'en', displayConditions: LIST });
    selectRow(el, rowId);
    const sel = el.querySelector<HTMLSelectElement>('.mc-panel select[data-field="row.condition"]')!;
    expect([...sel.options].map((o) => o.textContent)).toEqual(['Everyone', 'VIP customers', 'New subscribers']);
    expect(sel.value).toBe('');
    sel.value = 'new';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    expect(ed!.getDesign().rows[1].condition).toEqual({ id: 'new', label: 'New subscribers' });
    const badge = el.querySelector<HTMLElement>(`.mc-row[data-id="${rowId}"] .mc-cond-badge`)!;
    expect(badge.textContent).toBe('New subscribers');
    expect(el.querySelector(`.mc-row[data-id="${rowId}"]`)?.getAttribute('aria-label')).toContain('Only: New subscribers');
    expect(el.querySelector('.mc-panel #mc-cond-hint-' + rowId)?.textContent).toBe('No order yet');
    expect(ed!.exportHtml()).toContain('<!--{% if customer.orders_count < 1 %}-->');
    ed!.undo();
    expect(ed!.getDesign().rows[1].condition).toBeUndefined();
    expect(el.querySelector('.mc-cond-badge')).toBeNull();
  });

  it('no conditions offered: no picker; a loaded row condition the host does not offer is shown as unavailable', () => {
    const d0 = createSampleDesign();
    const el = mount({ design: d0, locale: 'en' });
    selectRow(el, d0.rows[1].id);
    expect(el.querySelector('.mc-panel select[data-field="row.condition"]')).toBeNull();
    ed!.destroy();
    const d = withCondition({ id: 'gone', label: 'Old list' });
    const el2 = mount({ design: d, locale: 'ja', displayConditions: LIST });
    const rowId = d.rows[1].id;
    expect(el2.querySelector(`.mc-row[data-id="${rowId}"] .mc-cond-badge.mc-cond-unknown`)?.textContent).toBe('Old list');
    selectRow(el2, rowId);
    const sel = el2.querySelector<HTMLSelectElement>('.mc-panel select[data-field="row.condition"]')!;
    expect(sel.value).toBe('gone');
    expect(sel.selectedOptions[0].textContent).toBe('Old list(使用不可)');
    expect(el2.querySelector('.mc-panel .mc-cond-warn')?.textContent).toContain('全員に送られます');
    expect(ed!.audit().some((i) => i.code === 'condition-unknown')).toBe(true);
    // Everyone removes it
    sel.value = '';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    expect(ed!.getDesign().rows[1].condition).toBeUndefined();
    expect(ed!.audit().some((i) => i.code === 'condition-unknown')).toBe(false);
  });

  it('setOptions({ displayConditions }) updates the badges, the export and the checks in place', () => {
    const d = withCondition({ id: 'later', label: 'Later' });
    const el = mount({ design: d, locale: 'en' });
    expect(ed!.exportHtml()).not.toContain('<!--{%');
    expect(ed!.audit().some((i) => i.code === 'condition-unknown')).toBe(true);
    ed!.setOptions({ displayConditions: [{ id: 'later', label: 'Later on', before: '{% if later %}', after: '{% endif %}' }] });
    expect(el.querySelector('.mc-cond-badge')?.textContent).toBe('Later on');
    expect(el.querySelector('.mc-cond-badge.mc-cond-unknown')).toBeNull();
    expect(ed!.exportHtml()).toContain('<!--{% if later %}-->');
    expect(ed!.audit().some((i) => i.code === 'condition-unknown')).toBe(false);
  });
});
