/** What docs/requirements/table-block.md does not say about "mailcraft/table": markup, options, size. The rest: table-block.spec.test.ts. */
import { describe, expect, it } from 'vitest';
import { lintEmail } from '../scripts/email-lint.mjs';
import { auditDesign, createDesign, createRow, defineBlocks, renderHtml, renderPlainText, type Design } from '../src';
import { createTableBlock, TABLE_TEXT, tableBlock } from '../src/blocks';

const blocks = defineBlocks([tableBlock]);
const withTable = (attrs: Record<string, unknown> = {}, body: Partial<Design['body']> = {}): Design => {
  const d = createDesign();
  Object.assign(d.body, body);
  const r = createRow([1]);
  r.columns[0].blocks.push({ id: 't1', type: 'mailcraft/table', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs: attrs as never });
  d.rows.push(r);
  return d;
};
const table = (d: Design) => /<table role="table" width="100%" cellpadding="\d+" [^>]*table-layout[\s\S]*?<\/table>/.exec(renderHtml(d, { blocks }))?.[0] ?? '';
const text = (cells: string[][]) => renderPlainText(withTable({ cells }), { blocks }).split('\n').slice(0, -1);

describe('mailcraft/table', () => {
  it('markup', async () => {
    await expect(table(withTable()) + '\n').toMatchFileSnapshot('./golden/__blocks__/table-default.html');
    await expect(table(withTable({ header: false, borderColor: '', fontSize: 18, cellPadding: 4, cells: [['<b>One</b> & {{ name }}', 'Two'], ['Three']] })) + '\n').toMatchFileSnapshot('./golden/__blocks__/table-styled.html');
  });

  it('email-lint: no findings, with and without the optional colors', () => {
    for (const attrs of [{}, { headerBackground: '', borderColor: '' }, { header: false }]) expect(lintEmail(renderHtml(withTable(attrs, { dark: { contentBackgroundColor: '#000000' } }), { blocks, title: 'x' })).findings).toEqual([]);
  });

  it('a full table of short texts stays far below the size where Gmail cuts an email (102 KB)', () => {
    const cells = Array.from({ length: 50 }, () => Array.from({ length: 6 }, () => '12,345'));
    expect(table(withTable({ cells })).length).toBeLessThan(40_000);
  });

  it('plain text: empty cells at either end, line breaks in a cell, and a tag in a row that is wrapped', () => {
    expect(text([['', 'b', ''], ['a\n b', '  ', 'c']])).toEqual([' / b /', 'a b /  / c']);
    const wrapped = text([['word '.repeat(14), '{{ user.first_name }}', '', 'end']]);
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.join('\n')).toContain('{{ user.first_name }} /  / end');
  });

  it('a row of invisible characters only (pasted from a web page) counts as empty', () => {
    expect(text([['a'], ['\u200b'], ['b']])).toEqual(['a', 'b']);
  });

  it('dark mode: the cells take the light text color, the header keeps its own', () => {
    const html = renderHtml(withTable({}, { dark: { contentBackgroundColor: '#000000' } }), { blocks });
    const light = [...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(' ')).filter((c) => html.includes(`.${c}{color:#ffffff !important;}`));
    expect(light, 'the wrapper turns the text white').toHaveLength(1);
    expect(table(withTable())).not.toMatch(/<td[^>]*[;"]color:/);
  });

  it('audit: the header is compared with its own background, over the email\'s when it lets that through', () => {
    const said = (attrs: Record<string, unknown>, dark?: string) => auditDesign(withTable(attrs, { contentBackgroundColor: '#ffffff', ...(dark ? { dark: { contentBackgroundColor: dark } } : {}) }), { blocks }).filter((i) => i.code === 'block-custom').map((i) => i.message);
    expect(said({ headerColor: '#777777', headerBackground: '#ffffff' }, '#000000')).toEqual([expect.stringContaining('#777777 is hard to read on its background (contrast 4.47:1, needs 4.5:1)')]);
    expect(said({ headerColor: '#202124', headerBackground: 'rgba(255,255,255,0.1)' }, '#000000')).toEqual([expect.stringContaining('hard to read in dark mode')]);
    expect(said({ header: false, headerColor: '#ffffff' })).toEqual([]);
  });

  it('audit: a text only past the limits leaves the email without a table, which is said also when the notice about the limits is off', () => {
    const cells = [...Array.from({ length: 50 }, () => ['']), ['x']];
    const said = (reg: typeof blocks) => auditDesign(withTable({ cells }), { blocks: reg }).filter((i) => i.code === 'block-custom').map((i) => i.message);
    expect(said(blocks)).toEqual([expect.stringContaining('no text within its 50 rows and 6 columns'), expect.stringContaining('are not in the email')]);
    expect(said(defineBlocks([createTableBlock({ overLimitNotice: false })]))).toEqual([expect.stringContaining('no text within')]);
  });

  it('createTableBlock({ cells }): the cells of a new block', () => {
    const reg = defineBlocks([createTableBlock({ cells: TABLE_TEXT.ja })]);
    expect(reg.get('mailcraft/table')!.create('x').attrs.cells).toEqual(TABLE_TEXT.ja);
  });
});
