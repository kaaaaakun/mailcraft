import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyMergeTagSamples, auditDesign, createDesign, createEditor, createRow, createBlock, mergeTagPattern, renderHtml, renderPlainText, resolveMergeTags, type Block, type Design, type EditorInstance } from '../src';
import { mergeTagDelims } from '../src/core/merge-tags';
import { sanitizeRichText } from '../src/core/sanitize';

// jsdom: no layout / IME. Chip editing, the typed trigger, caret movement and paste are covered in Chromium by
// tests/e2e/merge-tags-real.mjs; here: the pure helpers, the design / export contract, panel wiring and escaping.

describe('resolveMergeTags', () => {
  it('flattens lists and Unlayer-style objects with nested groups', () => {
    const r = resolveMergeTags({
      first_name: { name: 'First name', value: '{{first_name}}', sample: 'Alex' },
      shipping: { name: 'Shipping', mergeTags: { street: { name: 'Street', sample: '1 Elm' }, city: { name: 'City' } } },
    });
    expect(r).toEqual([
      { name: 'First name', value: '{{first_name}}', sample: 'Alex', group: [] },
      { name: 'Street', value: '{{street}}', sample: '1 Elm', group: ['Shipping'] },
      { name: 'City', value: '{{city}}', group: ['Shipping'] },
    ]);
    expect(resolveMergeTags([{ name: 'Last name' }, { name: 'G', mergeTags: [{ name: 'X', value: '%%x%%' }] }])).toEqual([
      { name: 'Last name', value: '{{Last_name}}', group: [] },
      { name: 'X', value: '%%x%%', group: ['G'] },
    ]);
  });

  it('derives values in the chosen syntax', () => {
    expect(resolveMergeTags({ FNAME: { name: 'First' } }, 'mailchimp')[0].value).toBe('*|FNAME|*');
    expect(resolveMergeTags({ fn: { name: 'First' } }, 'percent')[0].value).toBe('%%fn%%');
    expect(resolveMergeTags({ fn: { name: 'First' } }, { open: '[[', close: ']]' })[0].value).toBe('[[fn]]');
  });

  it('ignores junk and caps sizes (host input crosses the iframe boundary)', () => {
    expect(resolveMergeTags(null)).toEqual([]);
    expect(resolveMergeTags('x' as never)).toEqual([]);
    expect(resolveMergeTags([null, 1, { value: 'no name' }, { name: 42 }] as never)).toEqual([]);
    const many = Array.from({ length: 3000 }, (_, i) => ({ name: `t${i}` }));
    expect(resolveMergeTags(many)).toHaveLength(2000);
    expect(resolveMergeTags([{ name: 'n'.repeat(500), value: 'v'.repeat(500) }])[0]).toMatchObject({ name: 'n'.repeat(100), value: 'v'.repeat(200) });
    let deep: Record<string, unknown> = { name: 'leaf' };
    for (let i = 0; i < 20; i++) deep = { name: `g${i}`, mergeTags: [deep] };
    expect(resolveMergeTags([deep])).toEqual([]); // deeper than 6 levels
    expect(resolveMergeTags([{ name: 'a\u0000b\n', value: '{{a}}' }])[0].name).toBe('ab');
  });

  it('unsafe custom delimiters fall back to {{ }}', () => {
    expect(mergeTagDelims({ open: '<', close: '>' })).toEqual({ open: '{{', close: '}}' });
    expect(mergeTagDelims({ open: ' ', close: ' ' })).toEqual({ open: '{{', close: '}}' });
    expect(mergeTagDelims('nope' as never)).toEqual({ open: '{{', close: '}}' });
  });
});

describe('mergeTagPattern', () => {
  const all = (s: string, re: RegExp) => s.match(re) ?? [];
  it('matches tokens of the syntax plus exact host values', () => {
    const tags = resolveMergeTags([{ name: 'Name', value: '{{ name | default: "there" }}' }]);
    const re = mergeTagPattern(tags);
    expect(all('Hi {{first_name}}, {{ name | default: "there" }} and {{a}}{{b}}', re)).toEqual(['{{first_name}}', '{{ name | default: "there" }}', '{{a}}', '{{b}}']);
    expect(all('{{}} {{ x {{y}} }}', re)).toEqual(['{{y}}']);
    expect(all('a {{multi\nline}}', re)).toEqual([]);
    expect(all(`{{${'x'.repeat(81)}}}`, re)).toEqual([]);
  });
  it('other syntaxes', () => {
    expect(all('Hi *|FNAME|* *|MC:SUBJECT|*', mergeTagPattern([], 'mailchimp'))).toEqual(['*|FNAME|*', '*|MC:SUBJECT|*']);
    expect(all('%%first%% and %%=v(@x)=%%', mergeTagPattern([], 'percent'))).toEqual(['%%first%%', '%%=v(@x)=%%']);
    expect(all('[[a]] [[b]c]]', mergeTagPattern([], { open: '[[', close: ']]' }))).toEqual(['[[a]]']);
  });
});

describe('applyMergeTagSamples', () => {
  const tags = resolveMergeTags([
    { name: 'First', value: '{{first_name}}', sample: 'Alex' },
    { name: 'Evil', value: '{{x"><b>}}', sample: '<script>alert(1)</script>' },
    { name: 'No sample', value: '{{n}}' },
  ]);
  it('replaces in text and attributes, escaping the sample', () => {
    const html = '<p>Hi {{first_name}} {{n}}</p><a href="{{first_name}}">x</a><p>{{x"&gt;&lt;b&gt;}}</p><i title="{{x&quot;&gt;&lt;b&gt;}}"></i>';
    const out = applyMergeTagSamples(html, tags);
    expect(out).toContain('<p>Hi Alex {{n}}</p><a href="{{first_name}}">'); // "Alex" is not a safe URL: the tag stays
    expect(out).toContain('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
    expect(out).toContain('title="&lt;script&gt;');
    expect(out).not.toContain('<script>');
  });
  it('URL attributes: a whole-URL sample must pass safeUrl / safeImgSrc, a sample inside a URL is encoded', () => {
    const t = resolveMergeTags([
      { name: 'Evil', value: '{{evil}}', sample: 'javascript:alert(1)' },
      { name: 'Evil img', value: '{{img}}', sample: 'data:image/svg+xml,<svg onload=alert(1)>' },
      { name: 'Site', value: '{{site}}', sample: 'https://site.test' },
      { name: 'Id', value: '{{id}}', sample: 'a b&"c' },
    ]);
    const out = applyMergeTagSamples('<a href="{{evil}}">{{evil}}</a><img src="{{img}}"><a href="{{site}}">s</a><a href="https://x.test/?u={{id}}&amp;v=1">i</a>', t);
    expect(out).toContain('<a href="{{evil}}">javascript:alert(1)</a>'); // text: the sample (escaped); href: the tag stays
    expect(out).toContain('<img src="{{img}}">');
    expect(out).toContain('<a href="https://site.test">');
    expect(out).toContain('<a href="https://x.test/?u=a%20b%26%22c&amp;v=1">');
    expect(out).not.toMatch(/href="javascript|src="data:image\/svg/);
  });
});

describe('editor: chips, design and export', () => {
  let host: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
  const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
  const TAGS = [{ name: 'First name', value: '{{first_name}}', sample: 'Alex' }, { name: 'Order', mergeTags: [{ name: 'Order URL', value: '{{order_url}}' }] }];
  function design(): Design {
    const d = createDesign();
    const row = createRow([1]);
    const text = { ...createBlock('text'), html: '<p style="margin:0">Dear {{first_name}}, see <b>{{order_url}}</b>.</p>' } as Block;
    const heading = { ...createBlock('heading'), text: 'Hello {{first_name}}' } as Block;
    const button = createBlock('button');
    row.columns[0].blocks.push(heading, text, button);
    d.rows.push(row);
    return d;
  }
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); });
  afterEach(() => { ed?.destroy(); host.remove(); });
  const blocks = () => ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));

  it('renders tags as non-editable chips but keeps the design and the export untouched', () => {
    const d = design();
    ed = createEditor(host, { locale: 'en', design: d, mergeTags: TAGS });
    const chips = qa('.mc-canvas span[data-merge-tag]');
    expect(chips.map((c) => [c.dataset.mergeTag, c.getAttribute('contenteditable'), c.textContent])).toEqual([
      ['{{first_name}}', 'false', '{{first_name}}'],
      ['{{first_name}}', 'false', '{{first_name}}'],
      ['{{order_url}}', 'false', '{{order_url}}'],
    ]);
    expect(chips[0].title).toBe('Merge tag: First name');
    expect(ed.getDesign()).toEqual(structuredClone(d));
    expect(ed.exportHtml()).toBe(renderHtml(d));
    expect(ed.exportHtml()).not.toMatch(/data-merge-tag|mc-mt|contenteditable/);
  });

  it('syncing an edited text stores the tag text, never the chip markup (and survives sanitizeRichText)', () => {
    ed = createEditor(host, { locale: 'en', design: design(), mergeTags: TAGS });
    const text = blocks()[1];
    q(`.mc-block[data-id="${text.id}"]`).click();
    const el = q('[data-editable][contenteditable="true"]');
    expect(el.querySelectorAll('[data-merge-tag]')).toHaveLength(2);
    el.querySelector('p')!.append(' More.');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const html = (blocks()[1] as { html: string }).html;
    expect(html).toBe('<p style="margin:0">Dear {{first_name}}, see <b>{{order_url}}</b>. More.</p>');
    expect(sanitizeRichText(html)).toBe(html);
    expect(renderPlainText(ed.getDesign())).toContain('Dear {{first_name}}, see {{order_url}}. More.');
  });

  it('heading chips sync as plain text', () => {
    ed = createEditor(host, { locale: 'en', design: design(), mergeTags: TAGS });
    const h = blocks()[0];
    q(`.mc-block[data-id="${h.id}"]`).click();
    const el = q('[data-heading-editable][contenteditable="true"]');
    expect(el.querySelector('[data-merge-tag]')).not.toBeNull();
    el.append('!');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    expect((blocks()[0] as { text: string }).text).toBe('Hello {{first_name}}!');
  });

  it('designs without tags render exactly as before (no chips, same export)', () => {
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push(createBlock('text'), createBlock('heading'));
    d.rows.push(row);
    ed = createEditor(host, { locale: 'en', design: d, mergeTags: TAGS });
    expect(qa('[data-merge-tag]')).toHaveLength(0);
    expect(ed.exportHtml()).toBe(renderHtml(d));
  });

  it('panel { } buttons: button label / link URL / image alt + link / heading text / preheader; only with merge tags', () => {
    ed = createEditor(host, { locale: 'en', design: design() });
    q(`.mc-block[data-id="${blocks()[2].id}"]`).click();
    expect(qa('.mc-panel .mc-mt-ins')).toHaveLength(0);
    ed.setMergeTags(TAGS);
    q(`.mc-block[data-id="${blocks()[2].id}"]`).click();
    expect(qa('.mc-panel .mc-mt-ins')).toHaveLength(2);
    q(`.mc-block[data-id="${blocks()[0].id}"]`).click();
    expect(qa('.mc-panel .mc-mt-ins')).toHaveLength(1);
  });

  it('panel { } inserts the tag text at the caret (search picker, keyboard)', () => {
    ed = createEditor(host, { locale: 'en', design: design(), mergeTags: TAGS });
    const btnBlock = blocks()[2];
    q(`.mc-block[data-id="${btnBlock.id}"]`).click();
    const input = q<HTMLInputElement>('.mc-panel .mc-input-tag input');
    input.value = 'Hi !';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.setSelectionRange(3, 3);
    const b = q<HTMLButtonElement>('.mc-panel .mc-input-tag .mc-mt-ins');
    b.click();
    const pop = q('.mc-mt-pop');
    expect(pop.hidden).toBe(false);
    expect(pop.getAttribute('role')).toBe('dialog');
    expect(b.getAttribute('aria-expanded')).toBe('true');
    const search = q<HTMLInputElement>('.mc-mt-search');
    expect(document.activeElement).toBe(search);
    expect(qa('.mc-mt-opt').map((o) => o.dataset.mtValue)).toEqual(['{{first_name}}', '{{order_url}}']);
    expect(qa('.mc-mt-group').map((g) => g.getAttribute('aria-label'))).toEqual(['Order']);
    search.value = 'order';
    search.dispatchEvent(new Event('input'));
    expect(qa('.mc-mt-opt').map((o) => o.dataset.mtValue)).toEqual(['{{order_url}}']);
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(pop.hidden).toBe(true);
    expect((blocks()[2] as { text: string }).text).toBe('Hi {{order_url}}!');
    expect(b.getAttribute('aria-expanded')).toBe('false');
  });

  it('Esc in the search picker closes it and returns focus to the opener, without reaching the editor', () => {
    ed = createEditor(host, { locale: 'en', design: design(), mergeTags: TAGS });
    q(`.mc-block[data-id="${blocks()[2].id}"]`).click();
    const b = q<HTMLButtonElement>('.mc-panel .mc-mt-ins');
    b.click();
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    q('.mc-mt-search').dispatchEvent(e);
    expect(q('.mc-mt-pop').hidden).toBe(true);
    expect(document.activeElement).toBe(b);
    expect(host.querySelector('.mc-block.selected')).not.toBeNull(); // block still selected
  });

  it('hostile names / values never become markup in the picker or on the canvas', () => {
    const evil = '{{x"><img src=x onerror=alert(1)>}}';
    const d = design();
    (d.rows[0].columns[0].blocks[1] as { html: string }).html = `<p>${evil.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;
    ed = createEditor(host, { locale: 'en', design: d, mergeTags: [{ name: '<img src=x onerror=alert(2)>', value: evil }] });
    q(`.mc-block[data-id="${blocks()[2].id}"]`).click();
    q<HTMLButtonElement>('.mc-panel .mc-mt-ins').click();
    expect(host.querySelector('.mc-mt-pop img, .mc-canvas img')).toBeNull();
    expect(document.querySelector('.mc-mt-pop img')).toBeNull();
    expect(q('.mc-mt-name').textContent).toBe('<img src=x onerror=alert(2)>');
    const chip = qa('.mc-canvas span[data-merge-tag]').find((c) => c.dataset.mergeTag !== '{{first_name}}')!;
    expect(chip.dataset.mergeTag).toBe(evil);
    expect(chip.textContent).toBe(evil);
  });

  it('text toolbar item is only offered with merge tags (types getter), labels follow the locale', () => {
    ed = createEditor(host, { locale: 'ja', design: design(), mergeTags: TAGS });
    q(`.mc-block[data-id="${blocks()[2].id}"]`).click();
    expect(q('.mc-panel .mc-mt-ins').getAttribute('aria-label')).toBe('差し込みタグを挿入');
    ed.setMergeTags([]);
    q(`.mc-block[data-id="${blocks()[2].id}"]`).click();
    expect(qa('.mc-panel .mc-mt-ins')).toHaveLength(0);
    expect(qa('.mc-canvas span[data-merge-tag]')).toHaveLength(3); // tokens still shown as chips
  });

  it('mergeTagSyntax: mailchimp tokens become chips', () => {
    const d = design();
    (d.rows[0].columns[0].blocks[1] as { html: string }).html = '<p>Hi *|FNAME|*</p>';
    ed = createEditor(host, { locale: 'en', design: d, mergeTags: { FNAME: { name: 'First' } }, mergeTagSyntax: 'mailchimp' });
    expect(qa('.mc-canvas span[data-merge-tag]').map((c) => c.dataset.mergeTag)).toEqual(['*|FNAME|*']);
  });
});

describe('embed SDK passthrough', () => {
  it('mergeTags option and setMergeTags reach the editor (inline mode)', async () => {
    const { createBackend, BACKEND_METHODS } = await import('../src/embed/backend');
    expect(BACKEND_METHODS).toContain('setMergeTags');
    const host = document.createElement('div');
    document.body.append(host);
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('text'), html: '<p>Hi *|FNAME|*</p>' } as Block);
    d.rows.push(row);
    const be = createBackend(host, { design: d, locale: 'en', mergeTags: { FNAME: { name: 'First' } }, mergeTagSyntax: 'mailchimp' }, { emit: () => {}, uploadImage: async () => '' });
    expect(Array.from(host.querySelectorAll<HTMLElement>('span[data-merge-tag]')).map((c) => c.dataset.mergeTag)).toEqual(['*|FNAME|*']);
    be.handlers.setMergeTags({ mergeTags: 'garbage', syntax: 'curly' }); // tolerated: becomes an empty list
    expect(host.querySelectorAll('span[data-merge-tag]')).toHaveLength(0); // *|FNAME|* is not a {{ }} token
    be.destroy();
    host.remove();
  });
});

describe('merge-tag checks (findMergeTagProblems / auditDesign / editor fix)', () => {
  const known = ['{{first_name}}', '{{order_number}}', '{{unsubscribe_url}}'];
  it('findMergeTagProblems: unknown (with the closest known tag), unbalanced (with the completed tag), helpers left alone', async () => {
    const { findMergeTagProblems: f } = await import('../src/core/merge-tags');
    expect(f('Hi {{first_name}} {{ first_name }}', { known })).toEqual([]);
    expect(f('Hi {{frist_name}}!', { known })).toEqual([{ kind: 'unknown', text: '{{frist_name}}', index: 3, fix: '{{first_name}}' }]);
    expect(f('Hi {{coupon}}', { known })).toEqual([{ kind: 'unknown', text: '{{coupon}}', index: 3 }]);
    expect(f('Hi {{coupon}}')).toEqual([]); // no list -> no unknown check
    expect(f('Hi {{first_name}, x')).toEqual([{ kind: 'unbalanced', text: '{{first_name}', index: 3, fix: '{{first_name}}' }]);
    expect(f('Hi first_name}} x')[0]).toMatchObject({ text: 'first_name}}', fix: '{{first_name}}' });
    expect(f('Hi {first_name}} x')[0]).toMatchObject({ text: '{first_name}}', fix: '{{first_name}}' });
    expect(f('<p>{{first_name</p>')[0]).toMatchObject({ text: '{{first_name', fix: '{{first_name}}' });
    expect(f('a {{ b')[0]).toMatchObject({ kind: 'unbalanced', text: '{{' }); // no obvious fix
    expect(f('{{#if vip}}x{{/if}} {{ name | upcase }}', { known })).toEqual([]);
    expect(f('Hi *|FNAME', { syntax: 'mailchimp' })[0]).toMatchObject({ fix: '*|FNAME|*' });
    expect(f('*|IF:VIP|*x*|END:IF|*', { known: ['*|FNAME|*'], syntax: 'mailchimp' })).toEqual([]);
    expect(f('Hi %%first, more', { syntax: 'percent' })).toEqual([{ kind: 'unbalanced', text: '%%first', index: 3, fix: '%%first%%' }]);
    expect(f('It is 100%% sure', { syntax: 'percent' })).toEqual([]);
  });

  it('auditDesign reports them per field with a one-step fix; the subject has no fix', () => {
    const d = createDesign();
    d.body.preheader = 'Hi {{first_name}';
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('text'), html: '<p>Dear {{frist_name}}, see <a href="https://x.test/?o={{order_numbr}}">order</a></p>' } as Block);
    row.columns[0].blocks.push({ ...createBlock('button'), text: 'Hi {{coupon}}', href: '{{unsubscribe_url}' } as Block);
    d.rows.push(row);
    const issues = auditDesign(d, { mergeTags: known, subject: 'For {{first_name}' }).filter((i) => i.code.startsWith('merge-tag'));
    expect(issues.map((i) => [i.code, i.path, i.fix?.field ?? null, i.fix?.find ?? null, i.fix?.replace ?? null])).toEqual([
      ['merge-tag-unbalanced', 'subject', null, null, null],
      ['merge-tag-unbalanced', 'body.preheader', 'preheader', '{{first_name}', '{{first_name}}'],
      ['merge-tag-unknown', 'rows[0].columns[0].blocks[0]', 'html', '{{frist_name}}', '{{first_name}}'],
      ['merge-tag-unknown', 'rows[0].columns[0].blocks[0]', 'html', '{{order_numbr}}', '{{order_number}}'],
      ['merge-tag-unknown', 'rows[0].columns[0].blocks[1]', null, null, null],
      ['merge-tag-unbalanced', 'rows[0].columns[0].blocks[1]', 'href', '{{unsubscribe_url}', '{{unsubscribe_url}}'],
    ]);
    expect(issues[2].message).toContain('{{frist_name}}');
    // the editor's option shape works too; without a list only unbalanced ones are reported
    expect(auditDesign(d, { mergeTags: [{ name: 'First', value: '{{first_name}}' }] }).some((i) => i.code === 'merge-tag-unknown')).toBe(true);
    expect(auditDesign(d).some((i) => i.code === 'merge-tag-unknown')).toBe(false);
    expect(auditDesign(d, { locale: 'ja' }).find((i) => i.code === 'merge-tag-unbalanced')!.message).toContain('差し込みタグ');
  });

  it('editor: checks use the editor merge tags; "Change to …" applies the fix as one undo step', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('text'), html: '<p>Dear {{frist_name}}</p>' } as Block);
    d.rows.push(row);
    const ed = createEditor(host, { design: d, locale: 'en', mergeTags: [{ name: 'First', value: '{{first_name}}' }] });
    expect(ed.audit().find((i) => i.code === 'merge-tag-unknown')?.fix?.replace).toBe('{{first_name}}');
    host.querySelector<HTMLButtonElement>('[data-checks-badge]')!.click();
    const apply = host.querySelector<HTMLButtonElement>('.mc-ck-apply[data-fix="merge-tag-unknown"]')!;
    expect(apply.textContent).toBe('Change to {{first_name}}');
    apply.click();
    const html = () => (ed.getDesign().rows[0].columns[0].blocks[0] as { html: string }).html;
    expect(html()).toBe('<p>Dear {{first_name}}</p>');
    expect(host.querySelector('.mc-ck-apply')).toBeNull(); // list re-rendered, the issue is gone
    ed.undo();
    expect(html()).toBe('<p>Dear {{frist_name}}</p>');
    // a list change re-runs the checks
    ed.setMergeTags([{ name: 'Frist', value: '{{frist_name}}' }]);
    expect(ed.audit().some((i) => i.code === 'merge-tag-unknown')).toBe(false);
    ed.destroy();
    host.remove();
  });

  it('button labels on the canvas show chips; the export keeps the tag text', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('button'), text: 'Hi {{first_name}}', href: 'https://x.test' } as Block);
    d.rows.push(row);
    const ed = createEditor(host, { design: d, locale: 'en', mergeTags: [{ name: 'First', value: '{{first_name}}' }] });
    const chips = host.querySelectorAll<HTMLElement>('.mc-canvas a span[data-merge-tag]');
    expect(Array.from(chips).map((c) => [c.dataset.mergeTag, c.getAttribute('contenteditable'), c.getAttribute('aria-label')])).toEqual([['{{first_name}}', 'false', 'Merge tag: First']]);
    expect(ed.exportHtml()).toContain('Hi {{first_name}}');
    expect(ed.exportHtml()).not.toContain('data-merge-tag');
    ed.destroy();
    host.remove();
  });
});

describe('preview samples in URLs with every syntax', () => {
  it('whole tag / leading base-URL tag get the sample; javascript: samples never land in an href', () => {
    const tags = resolveMergeTags([
      { name: 'U', value: '*|UNSUB|*', sample: 'https://x.test/u' },
      { name: 'J', value: '*|J|*', sample: 'javascript:alert(1)' },
      { name: 'S', value: '*|S|*', sample: 'a b' },
    ], 'mailchimp');
    const s = (h: string) => applyMergeTagSamples(h, tags);
    expect(s('<a href="*|UNSUB|*">u</a>')).toBe('<a href="https://x.test/u">u</a>');
    expect(s('<a href="*|UNSUB|*/x?q=*|S|*">u</a>')).toBe('<a href="https://x.test/u/x?q=a%20b">u</a>');
    expect(s('<a href="https://e.test/?q=*|S|*">u</a>')).toBe('<a href="https://e.test/?q=a%20b">u</a>');
    for (const h of ['<a href="*|J|*">j</a>', '<a href="*|J|*/x">j</a>']) expect(s(h)).toBe(h);
    // end to end: the exporter keeps the Mailchimp href, the preview substitutes it
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('button'), text: 'Unsubscribe', href: '*|UNSUB|*' } as Block);
    d.rows.push(row);
    const html = renderHtml(d);
    expect(html).toContain('href="*|UNSUB|*"');
    expect(s(html)).toContain('href="https://x.test/u"');
  });
});

describe('merge-tag fixes apply where the problem is (#89 review M1) and stay fast (m2)', () => {
  const run = (html: string) => {
    const host = document.createElement('div');
    document.body.append(host);
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('text'), html } as Block);
    d.rows.push(row);
    const ed = createEditor(host, { design: d, locale: 'en', mergeTags: [{ name: 'First', value: '{{first_name}}' }] });
    host.querySelector<HTMLButtonElement>('[data-checks-badge]')!.click();
    host.querySelector<HTMLButtonElement>('.mc-ck-apply')!.click();
    const out = (ed.getDesign().rows[0].columns[0].blocks[0] as { html: string }).html;
    ed.destroy();
    host.remove();
    return out;
  };
  it('a correct earlier use of the same tag is left alone', () => {
    expect(run('<p>Hi {{first_name}}, bye {{first_name}</p>')).toBe('<p>Hi {{first_name}}, bye {{first_name}}</p>');
    expect(run('<p>Hi {{first_name}}, bye first_name}}</p>')).toBe('<p>Hi {{first_name}}, bye {{first_name}}</p>');
    expect(run('<p>{{frist_name}} and {{first_name}} and {{frist_name}}</p>')).toBe('<p>{{first_name}} and {{first_name}} and {{frist_name}}</p>');
  });
  it('a fix whose text moved is a no-op', () => {
    const issues = auditDesign((() => { const d = createDesign(); d.body.preheader = 'Hi {{first_name}'; return d; })(), { mergeTags: ['{{first_name}}'] });
    expect(issues.find((i) => i.code === 'merge-tag-unbalanced')?.fix).toEqual({ field: 'preheader', find: '{{first_name}', at: 3, replace: '{{first_name}}' });
  });
  it('a stale list (content edited since the check ran) changes nothing and refreshes the list', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('text'), html: '<p>Hi {{first_name}</p>' } as Block);
    d.rows.push(row);
    const ed = createEditor(host, { design: d, locale: 'en', mergeTags: [{ name: 'First', value: '{{first_name}}' }] });
    const id = ed.getDesign().rows[0].columns[0].blocks[0].id;
    host.querySelector<HTMLElement>(`.mc-block[data-id="${id}"]`)!.click();
    host.querySelector<HTMLButtonElement>('[data-checks-badge]')!.click();
    const btn = host.querySelector<HTMLButtonElement>('.mc-ck-apply')!;
    // the author edits the text before the list re-runs (debounced): the old find text is still at the old offset
    const el = host.querySelector<HTMLElement>(`.mc-block[data-id="${id}"] [data-editable]`)!;
    el.innerHTML = '<p>Hi {{first_name}}</p>'; // (fixed by hand: the old fix would make it {{first_name}}})
    expect(el.isContentEditable || el.getAttribute('contenteditable')).toBeTruthy();
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const before = (ed.getDesign().rows[0].columns[0].blocks[0] as { html: string }).html;
    btn.click();
    expect((ed.getDesign().rows[0].columns[0].blocks[0] as { html: string }).html).toBe(before);
    expect(document.body.textContent).toContain('the list is updated');
    ed.destroy();
    host.remove();
  });
  it('urlRejection says why a URL is dropped, and link-unsupported reports it (en / ja)', async () => {
    const { urlRejection } = await import('../src/core/safe');
    const cases: [string, string][] = [
      ['{{#if a}}https://ok{{else}}javascript:alert(1){{/if}}', 'scheme'], ['{{x}}javascript:alert(1)', 'scheme'],
      ['{{x}}//evil.example', 'host'], ['/{{x}}/evil.example', 'host'], ['{{x}} y', 'chars'], ['{{x}}\\y', 'chars'],
      ['{{#if a}}https://a', 'helpers-unbalanced'], ['{{else}}https://a', 'helpers-unbalanced'], ['*|IF:A|*https://a', 'helpers-unbalanced'],
      ['{{#a}}{{/a}}{{#b}}{{/b}}{{#c}}{{/c}}{{#d}}{{/d}}{{#e}}{{/e}}https://x', 'helpers-too-many'], ['[unsubscribe]', 'unsupported'],
      ['https://ok.test/{{x}}', ''], ['{{site}}/{{lang}}/page', ''],
    ];
    for (const [u, why] of cases) expect(urlRejection(u), u).toBe(why);
    const d = createDesign();
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('button'), text: 'Go', href: '{{#if a}}https://ok{{else}}javascript:alert(1){{/if}}' } as Block);
    row.columns[0].blocks.push({ ...createBlock('text'), html: '<p><a href="/{{x}}/evil.example">t</a></p>' } as Block);
    d.rows.push(row);
    for (const locale of ['en', 'ja'] as const) {
      const issues = auditDesign(d, { locale }).filter((i) => i.code === 'link-unsupported');
      expect(issues.map((i) => i.params?.reason)).toEqual(['scheme', 'host']);
      expect(issues[0].message).toContain(locale === 'en' ? 'a scheme other than' : 'スキーム');
      expect(issues[1].message).toContain('//host');
    }
  });
  it('caps merge-tag issues for the whole design', () => {
    const d = createDesign();
    const row = createRow([1]);
    for (let i = 0; i < 10; i++) row.columns[0].blocks.push({ ...createBlock('text'), html: `<p>${Array.from({ length: 40 }, (_, j) => `{{u${i}_${j}}}`).join(' ')}</p>` } as Block);
    d.rows.push(row);
    expect(auditDesign(d, { mergeTags: ['{{first_name}}'] }).filter((i) => i.code === 'merge-tag-unknown')).toHaveLength(200);
  });
  it('block helpers: every branch is checked on its own (#89 review N1)', async () => {
    const { safeUrl, safeImgSrc } = await import('../src/core/safe');
    const unsafe = [
      '{{#if a}}https://ok{{else}}javascript:alert(1){{/if}}', '{{#if a}}/ok{{else}}javascript:alert(1){{/if}}',
      '{{~#if a~}}https://ok{{~else~}}javascript:alert(1){{~/if~}}', '{{#x}}https://a{{/x}}{{^x}}javascript:alert(1){{/x}}',
      '{{#if a}}{{x}}/ok{{else}}//evil.example{{/if}}', '{{#if a}}{{x}}.ok{{else}}//evil.example{{/if}}', '{{#if a}}{{x}}&ok{{else}}//evil.example{{/if}}',
      '{{#if a}}{{x}}%20{{else}}//evil.example{{/if}}', '{{#if a}}{{x}}&#47;{{else}}//evil.example{{/if}}',
      '/{{#if a}}ok{{/if}}/evil.example', '/{{x}}/evil.example', '{{#each l}}/{{/each}}evil.example', '{{#if a}}{{x}}{{else}}//evil.example{{/if}}',
      '{{#if a}}https://a{{else if b}}javascript:x{{/if}}', '{{^}}javascript:x', '{{#if a}}https://a', '{{/if}}https://a', '{{#if a}}https://a{{/unless}}',
      '{{#a}}{{/a}}{{#b}}{{/b}}{{#c}}{{/c}}{{#d}}{{/d}}{{#e}}{{/e}}https://x', // (more than 4 blocks)
      '*|IF:VIP|**|X|*/ok*|ELSE:|*//evil.example*|END:IF|*', '*|IF:VIP|*https://a*|ELSE:|*javascript:x*|END:IF|*', '/*|IF:A|*x*|END:IF|*/evil.example',
    ];
    for (const u of unsafe) expect([safeUrl(u), safeImgSrc(u)], u).toEqual(['', '']);
    for (const u of ['{{#if vip}}https://a{{else}}https://b{{/if}}', '{{#if a}}https://a{{else if b}}https://b{{else}}https://c{{/if}}', 'https://a/{{#if b}}x{{/if}}', '{{#unless a}}https://a{{/unless}}', '*|IF:VIP|*https://a*|ELSE:|*https://b*|END:IF|*', '/a/{{x}}', '{{site}}/x/{{y}}', '{{site}}/{{lang}}/page', '{{a}}/{{b}}/c', '{{site}}/{{#each l}}{{x}}/{{/each}}']) {
      expect(safeUrl(u), u).toBe(u);
    }
  });
  it('caps the problems per field and stays fast on long / many unknown tags', async () => {
    const { findMergeTagProblems: f, MAX_TAG_PROBLEMS } = await import('../src/core/merge-tags');
    expect(f('{{'.repeat(50000))).toHaveLength(MAX_TAG_PROBLEMS);
    const known = Array.from({ length: 50 }, (_, i) => `{{${'k'.repeat(70)}_${i}}}`);
    const fields = Array.from({ length: 1000 }, (_, i) => `<p>Hi {{${'u'.repeat(76)}${i % 20}}} and {{first_name}} and {{${'k'.repeat(70)}_${i % 50}}}</p>`);
    for (const v of fields) f(v, { known }); // (warm up: JIT)
    const t0 = performance.now();
    for (const v of fields) f(v, { known });
    const ms = performance.now() - t0;
    expect(ms, `1000 fields x 50 known tags: ${ms.toFixed(1)} ms`).toBeLessThan(250); // (~2-8 ms in a production build; generous for CI / jsdom)
  });
});
