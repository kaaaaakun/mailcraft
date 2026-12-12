import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { createSampleDesign } from '../src/templates/sample';
import { duplicateBlock, findBlock, insertBlock, moveBlock, moveRow, setRowLayout } from '../src/core/ops';
import { renderHtml, safeUrl } from '../src/core/render';
import { safeImgSrc } from '../src/core/safe';
import { EditorStore } from '../src/core/store';

describe('renderHtml', () => {
  it('produces a table-based document with inline styles', () => {
    const html = renderHtml(createSampleDesign(), { title: 'T' });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<title>T</title>');
    expect(html).toContain('role="presentation"');
    expect(html).toContain('autumn collection');
    expect(html).toContain('max-width:192px'); // 1:1:1 row: (600 - 2*12 padding) / 3, hybrid column
  });

  it('computes column widths from ratios', () => {
    const d = createDesign();
    const r = createRow([1, 2]);
    d.rows.push(r);
    const html = renderHtml(d);
    expect(html).toContain('max-width:200px');
    expect(html).toContain('max-width:400px');
    expect(html).toContain('<td width="200" valign="top" style="width:200px;">'); // Outlook ghost cell
    r.stackOnMobile = false;
    const fixed = renderHtml(d);
    expect(fixed).toContain('width="33.33%"');
    expect(fixed).toContain('width="66.67%"');
  });

  it('escapes user text and blocks unsafe URLs', () => {
    const d = createDesign();
    const row = createRow([1]);
    const btn = createBlock('button');
    if (btn.type === 'button') { btn.text = '<script>alert(1)</script>'; btn.href = 'javascript:alert(1)'; }
    row.columns[0].blocks.push(btn);
    d.rows.push(row);
    const html = renderHtml(d);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('javascript:');
  });

  it('rejects non-image data URLs and omits empty images', () => {
    const d = createDesign();
    const row = createRow([1]);
    const img = createBlock('image');
    if (img.type === 'image') img.src = 'data:text/html;base64,PHNjcmlwdD4=';
    row.columns[0].blocks.push(img);
    d.rows.push(row);
    expect(renderHtml(d)).not.toContain('<img');
  });

  it('adds a hidden preheader only when set', () => {
    const d = createDesign();
    expect(renderHtml(d)).not.toContain('display:none');
    d.body.preheader = 'Hi';
    expect(renderHtml(d)).toContain('display:none');
  });

  it('safeUrl allows merge tags and mailto', () => {
    expect(safeUrl('{{unsubscribe_url}}')).toBe('{{unsubscribe_url}}');
    expect(safeUrl('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(safeUrl('  JavaScript:1')).toBe('');
  });

  it('safeUrl allows sms: (with a body) like tel:, and rejects lookalikes', () => {
    for (const u of ['sms:+81312345678', 'SMS:+1555', 'sms:+1555?&body=Hi%20there', 'sms:+1555;+1666?body=x', 'sms:{{phone}}', 'sms:%%phone%%'])
      expect(safeUrl(u), u).toBe(u);
    for (const u of ['smsto:+1', 'sms+javascript:alert(1)', 'xsms:+1', '{{x}}sms:+1']) expect(safeUrl(u), u).toBe('');
    // the sanitizer keeps it on rich-text links; the plain text does not repeat a number that is already the link text
    expect(renderHtml({ rows: [{ id: 'r', ratios: [1], columns: [{ id: 'c', blocks: [{ id: 't', type: 'text', html: '<p><a href="sms:+1555?&amp;body=Hi">Text us</a></p>' }] }] }] } as never)).toContain('href="sms:+1555?&amp;body=Hi"');
  });

  it('safeUrl / safeImgSrc accept root-relative paths but not protocol-relative or backslash forms', () => {
    expect(safeUrl('/path?a=1')).toBe('/path?a=1');
    expect(safeImgSrc('/img/a.png')).toBe('/img/a.png');
    for (const u of ['//evil.example/x', '/\\evil.example', '/\t/evil.example', ' //evil.example']) {
      expect(safeUrl(u), u).toBe('');
      expect(safeImgSrc(u), u).toBe('');
    }
  });
});

describe('ops', () => {
  const setup = () => {
    const d = createDesign();
    const row = createRow([1, 1]);
    const [a, b, c] = [createBlock('text'), createBlock('text'), createBlock('text')];
    row.columns[0].blocks.push(a, b, c);
    d.rows.push(row);
    return { d, row, a, b, c };
  };

  it('moves within the same column, accounting for removal shift', () => {
    const { d, row, a, b, c } = setup();
    moveBlock(d, a.id, row.columns[0].id, 3); // to the very end
    expect(row.columns[0].blocks.map((x) => x.id)).toEqual([b.id, c.id, a.id]);
  });

  it('moves across columns', () => {
    const { d, row, a } = setup();
    moveBlock(d, a.id, row.columns[1].id, 0);
    expect(row.columns[1].blocks[0].id).toBe(a.id);
    expect(row.columns[0].blocks).toHaveLength(2);
  });

  it('duplicates with fresh ids', () => {
    const { d, a } = setup();
    const copy = duplicateBlock(d, a.id)!;
    expect(copy.id).not.toBe(a.id);
    expect(findBlock(d, copy.id)!.index).toBe(1);
  });

  it('moves rows', () => {
    const { d, row } = setup();
    const r2 = createRow([1]);
    d.rows.push(r2);
    moveRow(d, row.id, 2);
    expect(d.rows.map((r) => r.id)).toEqual([r2.id, row.id]);
  });

  it('keeps blocks when shrinking a layout', () => {
    const { row } = setup();
    insertBlock({ version: 1, body: createDesign().body, rows: [row] }, row.columns[1].id, 0, createBlock('divider'));
    setRowLayout(row, [1]);
    expect(row.columns).toHaveLength(1);
    expect(row.columns[0].blocks).toHaveLength(4);
  });
});

describe('EditorStore', () => {
  it('supports undo/redo', () => {
    const s = new EditorStore(createDesign());
    s.change((d) => d.rows.push(createRow([1])));
    expect(s.design.rows).toHaveLength(1);
    s.undo();
    expect(s.design.rows).toHaveLength(0);
    s.redo();
    expect(s.design.rows).toHaveLength(1);
  });

  it('coalesces changes with the same key into one undo step', () => {
    const s = new EditorStore(createDesign());
    for (const w of [300, 400, 500]) s.change((d) => { d.body.contentWidth = w; }, { coalesceKey: 'w' });
    s.undo();
    expect(s.design.body.contentWidth).toBe(600);
    expect(s.canUndo).toBe(false);
  });
});
