// @vitest-environment jsdom
// The image URL that "does nothing" (owner report: a Wikipedia article URL was pasted as the image URL): the reason is
// now shown under the field and on the canvas, a few typing slips are fixed, and the checks report images that did
// not load. Root cause of the silence: the canvas rendered an image the export drops as an empty block, and the panel
// showed an uploaded image as the text "(uploaded image)", which typing then turned into "(uploaded image)https://…".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { destroyLiveEditors } from './setup/editor-registry';
import { auditDesign, createBlock, createDesign, createEditor, createRow, type Design, type EditorInstance, type ImageBlock } from '../src';
import { fixImageUrl, imageUrlIssue } from '../src/core/image-url';
import { safeImgSrc } from '../src/core/safe';

const WIKI = 'https://ja.wikipedia.org/wiki/%E3%83%9A%E3%83%B3%E3%82%AE%E3%83%B3#/media/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:African_Penguin_at_Boulders_Beach_1.jpg';

describe('fixImageUrl', () => {
  it.each([
    ['https://picsum.photos/600/300', 'https://picsum.photos/600/300', []],
    ['  https://a.test/x.png \n', 'https://a.test/x.png', []],
    ['www.example.com/a.png', 'https://www.example.com/a.png', ['scheme']],
    ['picsum.photos/600/300', 'https://picsum.photos/600/300', ['scheme']],
    ['//cdn.example.com/a.png', 'https://cdn.example.com/a.png', ['scheme']],
    ['ｈｔｔｐｓ：／／ｅｘａｍｐｌｅ．ｃｏｍ/ａ.png', 'https://example.com/ａ.png', ['width']], // the path is kept as typed
    ['https://a.test/my photo.png', 'https://a.test/my%20photo.png', ['space']],
    ['{{hero_url}}', '{{hero_url}}', []],
    ['https://a.test/{{id}}.png', 'https://a.test/{{id}}.png', []],
    ['/img/a.png', '/img/a.png', []],
    ['javascript:alert(1)', 'javascript:alert(1)', []], // not made usable: kept as typed, the reason is shown
    ['not a url', 'not a url', []],
    // the owner's report (#139): a Wikipedia MediaViewer link -> the image through Special:FilePath
    [WIKI, 'https://ja.wikipedia.org/wiki/Special:FilePath/African_Penguin_at_Boulders_Beach_1.jpg?width=1200', ['wikimedia']],
    ['ja.m.wikipedia.org/wiki/ファイル:A b.png', 'https://ja.wikipedia.org/wiki/Special:FilePath/A_b.png?width=1200', ['scheme', 'wikimedia']],
    ['https://commons.wikimedia.org/wiki/File:X.svg', 'https://commons.wikimedia.org/wiki/Special:FilePath/X.svg?width=1200', ['wikimedia']],
    ['https://en.wikipedia.org/wiki/Penguin', 'https://en.wikipedia.org/wiki/Penguin', []], // an article: kept, warned
    // merge tags are filled in later: never converted (PR #139 review m1)
    ['https://ja.wikipedia.org/wiki/X#/media/File:{{photo}}.jpg', 'https://ja.wikipedia.org/wiki/X#/media/File:{{photo}}.jpg', []],
    ['https://commons.wikimedia.org/wiki/File:*|IMG|*.png', 'https://commons.wikimedia.org/wiki/File:*|IMG|*.png', []],
  ])('%j -> %j %j', (raw, value, fixes) => {
    expect(fixImageUrl(raw)).toEqual({ value, fixes });
  });
  it('every fixed value passes safeImgSrc', () => {
    for (const raw of ['www.example.com/a.png', '//cdn.example.com/a.png', 'ｈｔｔｐｓ：／／example.com/a.png', 'https://a.test/a b.png']) {
      const { value } = fixImageUrl(raw);
      expect(safeImgSrc(value)).toBe(value);
    }
  });
  it('does not touch a data URL', () => {
    const d = 'data:image/png;base64,iVBORw0KGgo=';
    expect(fixImageUrl(d)).toEqual({ value: d, fixes: [] });
  });
});

describe('imageUrlIssue', () => {
  it.each([
    ['', null],
    ['https://picsum.photos/600/300', null],
    ['https://upload.wikimedia.org/wikipedia/commons/b/b1/African_Penguin_at_Boulders_Beach_1.jpg', null],
    ['https://ja.wikipedia.org/wiki/Special:FilePath/A.jpg', null],
    [WIKI, 'webPage'],
    ['https://en.wikipedia.org/wiki/Penguin', 'webPage'],
    ['https://example.com/gallery/photo.html', 'webPage'],
    ['https://www.google.com/search?q=penguin', 'webPage'],
    ['javascript:alert(1)', 'scheme'],
    ['ftp://a.test/a.png', 'scheme'],
    ['www.example.com/a.png', 'invalid'],
    ['(uploaded image)https://a.test/a.png', 'invalid'],
    ['{{hero_url}}', 'mergeTag'],
    ['*|IMG|*', 'mergeTag'],
  ])('%j -> %j', (src, issue) => {
    expect(imageUrlIssue(src)).toBe(issue);
  });
});

describe('auditDesign: image-not-loaded', () => {
  const design = (src: string): Design => {
    const d = createDesign();
    const r = createRow([1]);
    const b = createBlock('image') as ImageBlock;
    b.src = src; b.alt = 'x';
    r.columns[0].blocks.push(b);
    d.rows.push(r);
    return d;
  };
  it('a warning for an image the editor could not load, nothing otherwise', () => {
    const codes = (d: Design, unloadedImages?: string[]) => auditDesign(d, { unloadedImages }).filter((i) => i.code === 'image-not-loaded');
    expect(codes(design(WIKI))).toEqual([]);
    const got = codes(design(WIKI), [WIKI]);
    expect(got).toHaveLength(1);
    expect(got[0].severity).toBe('warning');
    expect(codes(design('https://a.test/ok.png'), [WIKI])).toEqual([]);
    expect(auditDesign(design(WIKI), { unloadedImages: [WIKI], locale: 'ja' }).find((i) => i.code === 'image-not-loaded')!.message).toContain('読み込めませんでした');
  });
});

describe('editor: image URL field and canvas', () => {
  let ed: EditorInstance | null = null;
  afterEach(() => { ed = null; destroyLiveEditors(); document.body.replaceChildren(); });
  const open = (src: string, locale = 'en') => {
    const d = createDesign();
    const r = createRow([1]);
    const b = createBlock('image') as ImageBlock;
    b.src = src;
    r.columns[0].blocks.push(b);
    d.rows.push(r);
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { design: d, locale });
    el.querySelector<HTMLElement>('.mc-block')!.click();
    return { el, id: b.id, src: () => (ed!.getDesign().rows[0].columns[0].blocks[0] as { src: string }).src };
  };
  const input = (el: HTMLElement) => el.querySelector<HTMLInputElement>('.mc-panel input[data-image-url]')!;
  const msgs = (el: HTMLElement) => Array.from(el.querySelectorAll('.mc-panel .mc-imgurl-msg p')).map((p) => [(p as HTMLElement).dataset.kind, p.textContent]);
  const type = (i: HTMLInputElement, v: string) => { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
  const commit = (i: HTMLInputElement) => i.dispatchEvent(new Event('change', { bubbles: true }));

  it('an uploaded image: the field is empty (placeholder), typing replaces the image instead of appending to a label', () => {
    const { el, src } = open('data:image/png;base64,iVBORw0KGgo=');
    const i = input(el);
    expect(i.value).toBe('');
    expect(i.placeholder).toMatch(/uploaded image/);
    type(i, 'https://picsum.photos/600/300'); commit(i);
    expect(src()).toBe('https://picsum.photos/600/300');
  });
  it('a web page: kept as typed, a warning under the field, aria-describedby', () => {
    const { el, src } = open('', 'ja');
    const i = input(el);
    const page = 'https://ja.wikipedia.org/wiki/%E3%83%9A%E3%83%B3%E3%82%AE%E3%83%B3';
    type(i, page); commit(i);
    expect(src()).toBe(page);
    expect(i.value).toBe(page);
    expect(msgs(el)).toEqual([['warn', expect.stringContaining('Web ページのようです')]]);
    expect(i.getAttribute('aria-describedby')).toBe(el.querySelector('.mc-panel .mc-imgurl-msg')!.id);
  });
  it("the owner's Wikipedia image link: converted, the new URL shown in the field, the change said (#139)", () => {
    const { el, src } = open('', 'ja');
    const i = input(el);
    type(i, WIKI); commit(i);
    const direct = 'https://ja.wikipedia.org/wiki/Special:FilePath/African_Penguin_at_Boulders_Beach_1.jpg?width=1200';
    expect(src()).toBe(direct);
    expect(i.value).toBe(direct);
    expect(msgs(el)).toEqual([['info', expect.stringContaining('Wikipedia')]]);
  });
  it('a URL the export drops: an error under the field and a note on the canvas (not an empty block)', () => {
    const { el, src } = open('');
    const i = input(el);
    type(i, 'javascript:alert(1)'); commit(i);
    expect(src()).toBe('javascript:alert(1)');
    expect(msgs(el)).toEqual([['error', expect.stringContaining('https://')]]);
    expect(i.getAttribute('aria-invalid')).toBe('true');
    const note = el.querySelector('.mc-block .mc-img-note');
    expect(note?.getAttribute('data-img-note')).toBe('bad');
    expect(note?.textContent).toContain('javascript:alert(1)');
  });
  it('a missing https:// is added on commit (Enter), with an info line', () => {
    const { el, src } = open('');
    const i = input(el);
    type(i, 'www.example.com/a.png');
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(src()).toBe('https://www.example.com/a.png');
    expect(i.value).toBe('https://www.example.com/a.png');
    expect(msgs(el)).toEqual([['info', expect.stringContaining('https://')]]);
  });
  it('a merge tag: an info note in the panel and on the canvas', () => {
    const { el } = open('{{hero_url}}');
    expect(msgs(el)).toEqual([['info', expect.stringContaining('merge tag')]]);
    expect(el.querySelector('.mc-block .mc-img-note')?.getAttribute('data-img-note')).toBe('merge');
  });
  it('typing clears the message until the next commit', () => {
    const { el } = open('javascript:x');
    const i = input(el);
    expect(msgs(el)).toHaveLength(1);
    type(i, 'https://a.test/a.png');
    expect(msgs(el)).toHaveLength(0);
    expect(i.hasAttribute('aria-invalid')).toBe(false);
  });
});

describe('plugin image URL fields (`image: true`)', () => {
  afterEach(() => { destroyLiveEditors(); document.body.replaceChildren(); });
  it('the same inline reason as the image block field; other url fields unchanged', async () => {
    const { defineBlocks } = await import('../src');
    const card = defineBlocks([{
      type: 'acme/card', title: 'Card',
      attributes: { image: { type: 'url', default: '' }, href: { type: 'url', default: '' } },
      panel: [{ id: 's', title: 'S', fields: [{ kind: 'url', key: 'image', label: 'Image URL', image: true }, { kind: 'url', key: 'href', label: 'Link' }] }],
      render: (a, c) => c.html`<p>${a.image}</p>`,
    }]);
    const d = createDesign();
    const r = createRow([1]);
    r.columns[0].blocks.push({ id: 'c1', type: 'acme/card', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: {} } as never);
    d.rows.push(r);
    const el = document.createElement('div');
    document.body.append(el);
    const e = createEditor(el, { design: d, blocks: card, locale: 'ja' });
    el.querySelector<HTMLElement>('.mc-block')!.click();
    const img = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="image"]')!;
    img.value = 'www.example.com/a.png'; img.dispatchEvent(new Event('input', { bubbles: true })); img.dispatchEvent(new Event('change', { bubbles: true }));
    expect((e.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: { image: string } }).attrs.image).toBe('https://www.example.com/a.png');
    const box = el.querySelector('.mc-panel .mc-imgurl-msg')!;
    expect(img.getAttribute('aria-describedby')).toContain(box.id);
    expect(box.textContent).toContain('https://');
    img.value = 'javascript:alert(1)'; img.dispatchEvent(new Event('input', { bubbles: true })); img.dispatchEvent(new Event('change', { bubbles: true }));
    expect(box.querySelector('[data-kind="error"]')).not.toBeNull();
    expect(img.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelectorAll('.mc-panel .mc-imgurl-msg p')).toHaveLength(1); // nothing under the plain link field
  });
});

describe('plugin / HTML images (PR #140 review M3)', () => {
  it('ctx.image with a src the export drops: a canvas-only marker (the export is unchanged)', async () => {
    const { defineBlocks, renderHtml } = await import('../src');
    const reg = defineBlocks([{ type: 'acme/pic', title: 'Pic', attributes: { photo: { type: 'string', default: '' } }, render: (a, c) => c.html`<p>cap</p>${c.image({ src: a.photo, alt: 'p' })}` }]);
    const blk = { id: 'p1', type: 'acme/pic', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { photo: 'javascript:alert(1)' } } as never;
    const canvas = reg.get('acme/pic')!.html(blk, undefined);
    expect(canvas).toContain('data-mc-img-bad="javascript:alert(1)"');
    const d = createDesign(); const r = createRow([1]); r.columns[0].blocks.push(blk); d.rows.push(r);
    const out = renderHtml(d, { blocks: reg });
    expect(out).not.toContain('data-mc-img-bad');
    expect(out).not.toContain('javascript:');
  });
  it('the editor canvas shows the "bad URL" note for it', async () => {
    const { defineBlocks } = await import('../src');
    const reg = defineBlocks([{ type: 'acme/pic', title: 'Pic', attributes: { photo: { type: 'string', default: '' } }, render: (a, c) => c.html`<p>cap</p>${c.image({ src: a.photo, alt: 'p' })}` }]);
    const d = createDesign(); const r = createRow([1]);
    r.columns[0].blocks.push({ id: 'p1', type: 'acme/pic', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { photo: 'javascript:alert(1)' } } as never);
    d.rows.push(r);
    const el = document.createElement('div'); document.body.append(el);
    createEditor(el, { design: d, blocks: reg });
    const note = el.querySelector('.mc-block .mc-img-note');
    expect(note?.getAttribute('data-img-note')).toBe('bad');
    expect(note?.getAttribute('role')).toBe('note');
    destroyLiveEditors(); document.body.replaceChildren();
  });
  it('image-not-loaded also for plugin and custom HTML images', async () => {
    const { defineBlocks } = await import('../src');
    const reg = defineBlocks([{ type: 'acme/pic', title: 'Pic', attributes: { photo: { type: 'url', default: '' } }, render: (a, c) => c.image({ src: a.photo, alt: 'p' }) }]);
    const d = createDesign(); const r = createRow([1]);
    r.columns[0].blocks.push({ id: 'p1', type: 'acme/pic', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { photo: 'https://a.test/p.png?x=1&y=2' } } as never);
    const html = createBlock('html') as { html: string } & ReturnType<typeof createBlock>;
    html.html = '<p>x</p><img src="https://a.test/h.png" alt="h">';
    r.columns[0].blocks.push(html);
    d.rows.push(r);
    const got = auditDesign(d, { blocks: reg, unloadedImages: ['https://a.test/p.png?x=1&y=2', 'https://a.test/h.png'] }).filter((i) => i.code === 'image-not-loaded');
    expect(got.map((i) => i.blockId)).toEqual(['p1', html.id]);
    expect(auditDesign(d, { blocks: reg }).some((i) => i.code === 'image-not-loaded')).toBe(false);
  });
});

describe('plugin url fields without `image: true` (PR #140 review M3)', () => {
  afterEach(() => { destroyLiveEditors(); document.body.replaceChildren(); });
  const setup = async (photo: string) => {
    const { defineBlocks } = await import('../src');
    const reg = defineBlocks([{ type: 'acme/pic', title: 'Pic', attributes: { photo: { type: 'url', default: '' } },
      panel: [{ id: 's', title: 'S', fields: [{ kind: 'url', key: 'photo', label: 'Photo' }] }],
      render: (a, c) => c.html`<p>cap</p>${c.image({ src: a.photo, alt: 'p' })}` }]);
    const d = createDesign(); const r = createRow([1]);
    r.columns[0].blocks.push({ id: 'p1', type: 'acme/pic', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { photo } } as never);
    d.rows.push(r);
    const el = document.createElement('div'); document.body.append(el);
    createEditor(el, { design: d, blocks: reg });
    el.querySelector<HTMLElement>('.mc-block')!.click();
    return el;
  };
  it('a stored value the definition drops: error under the field and a note on the canvas', async () => {
    const el = await setup('javascript:alert(1)');
    expect(el.querySelector('.mc-panel .mc-imgurl-msg [data-kind="error"]')).not.toBeNull();
    expect(el.querySelector('.mc-block .mc-img-note')?.getAttribute('data-img-note')).toBe('url');
  });
  it('typed + committed: error under the field and the canvas note; a good URL clears both', async () => {
    const el = await setup('');
    const i = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="photo"]')!;
    i.value = 'javascript:alert(1)'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }));
    expect(el.querySelector('.mc-panel .mc-imgurl-msg [data-kind="error"]')).not.toBeNull();
    expect(i.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('.mc-block .mc-img-note')?.getAttribute('data-img-note')).toBe('url');
    i.value = 'https://a.test/p.png'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }));
    expect(el.querySelector('.mc-panel .mc-imgurl-msg [data-kind="error"]')).toBeNull();
    expect(el.querySelector('.mc-block .mc-img-note[data-img-note="url"]')).toBeNull();
  });
});

describe('image URL field and content locking (#137)', () => {
  afterEach(() => { destroyLiveEditors(); document.body.replaceChildren(); });
  const frozen = async (edit: 'none' | 'content') => {
    const { normalizeDesign } = await import('../src');
    const d = normalizeDesign({ version: 1, body: {}, rows: [{ id: 'r', columns: [{ id: 'c', blocks: [{ id: 'img', type: 'image', src: 'https://a.test/old.png', alt: '', widthPercent: 40, lock: { edit } }] }] }] });
    const el = document.createElement('div'); document.body.append(el);
    const ed = createEditor(el, { locale: 'en', design: d });
    el.querySelector<HTMLElement>('.mc-block[data-id="img"]')!.click();
    return { el, ed };
  };
  // stage 2 (PR #143): the field is disabled and described by the lock note; input that reaches it anyway (a script,
  // assistive tech) is ignored by the field itself: nothing stored, converted or probed, no second "locked" notice
  it('a frozen image: the field is disabled and takes no input: no write, no image error, nothing announced', async () => {
    const { el, ed } = await frozen('none');
    const live = el.querySelector('.mc-live')!;
    const i = el.querySelector<HTMLInputElement>('.mc-panel input[data-image-url]')!;
    expect(i.matches(':disabled')).toBe(true);
    expect(i.getAttribute('aria-describedby')).toMatch(/mc-imgurl-\S+ mc-lock-note-/);
    i.value = 'example.com/x.png'; // would be auto-fixed to https:// on commit
    i.dispatchEvent(new Event('input', { bubbles: true }));
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    i.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 1700)); // past the panel's announcement cap
    expect((ed.getDesign().rows[0].columns[0].blocks[0] as ImageBlock).src).toBe('https://a.test/old.png');
    expect(el.querySelector('.mc-notice')?.textContent ?? '').not.toMatch(/locked/i); // the store was never asked
    expect(el.querySelector('.mc-panel .mc-imgurl-msg p')).toBeNull();
    expect(live.textContent).not.toMatch(/image|URL|https|locked/i);
  });
  it('a content-only image: the URL is still editable (and fixed)', async () => {
    const { el, ed } = await frozen('content');
    const i = el.querySelector<HTMLInputElement>('.mc-panel input[data-image-url]')!;
    i.value = 'example.com/x.png';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    i.dispatchEvent(new Event('change', { bubbles: true }));
    const b = ed.getDesign().rows[0].columns[0].blocks[0] as ImageBlock;
    expect(b.src).toBe('https://example.com/x.png');
    expect(b.widthPercent).toBe(40);
  });
});

describe('debounced image URL write and plugin fields (PR #140 review, round 2)', () => {
  afterEach(() => { destroyLiveEditors(); document.body.replaceChildren(); vi.useRealTimers(); });
  const mk = () => {
    const d = createDesign(); const r = createRow([1]); const b = createBlock('image') as ImageBlock;
    b.id = 'img'; b.src = 'https://a.test/old.png'; r.columns[0].blocks.push(b); d.rows.push(r);
    const el = document.createElement('div'); document.body.append(el);
    const ed = createEditor(el, { locale: 'en', design: d });
    el.querySelector<HTMLElement>('.mc-block[data-id="img"]')!.click();
    const i = el.querySelector<HTMLInputElement>('.mc-panel input[data-image-url]')!;
    const src = () => (ed.getDesign().rows[0].columns[0].blocks[0] as ImageBlock).src;
    return { el, ed, i, src, d };
  };
  const type = (i: HTMLInputElement, v: string) => { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
  it('stored after typing stops; on Enter right away', () => {
    vi.useFakeTimers();
    const { i, src } = mk();
    type(i, 'https://a.test/new.png');
    expect(src()).toBe('https://a.test/old.png');
    vi.advanceTimersByTime(600);
    expect(src()).toBe('https://a.test/new.png');
    type(i, 'https://a.test/n2.png');
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(src()).toBe('https://a.test/n2.png');
  });
  it('a pending value never overwrites loadDesign / undo / another change', () => {
    vi.useFakeTimers();
    const { ed, i, src, d } = mk();
    type(i, 'https://a.test/typed.png');
    const other = structuredClone(d); (other.rows[0].columns[0].blocks[0] as ImageBlock).src = 'https://a.test/loaded.png';
    ed.loadDesign(other);
    vi.advanceTimersByTime(600);
    expect(src()).toBe('https://a.test/loaded.png');
  });
  it('undo within the delay: the typed value does not come back', () => {
    vi.useFakeTimers();
    const { ed, el, src } = mk();
    const i1 = el.querySelector<HTMLInputElement>('.mc-panel input[data-image-url]')!;
    type(i1, 'https://a.test/a.png'); vi.advanceTimersByTime(600);
    expect(src()).toBe('https://a.test/a.png');
    const i2 = el.querySelector<HTMLInputElement>('.mc-panel input[data-image-url]')!;
    type(i2, 'https://a.test/b.png');
    ed.undo();
    vi.advanceTimersByTime(600);
    expect(src()).toBe('https://a.test/old.png');
  });
  const plugin = async (image: boolean) => {
    const { defineBlocks } = await import('../src');
    const reg = defineBlocks([{ type: 'acme/pic', title: 'Pic', attributes: { photo: { type: 'url', default: '' } },
      panel: [{ id: 's', title: 'S', fields: [{ kind: 'url', key: 'photo', label: 'Photo', ...(image ? { image: true } : {}) }] }],
      render: (a, c) => c.html`<p>cap</p>${c.image({ src: a.photo, alt: 'p' })}` }]);
    const d = createDesign(); const r = createRow([1]);
    r.columns[0].blocks.push({ id: 'p1', type: 'acme/pic', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { photo: '' } } as never);
    d.rows.push(r);
    const el = document.createElement('div'); document.body.append(el);
    createEditor(el, { locale: 'en', design: d, blocks: reg });
    el.querySelector<HTMLElement>('.mc-block')!.click();
    return { el, i: el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="photo"]')! };
  };
  it('image: true field with a value the definition drops: the canvas note too', async () => {
    const { el, i } = await plugin(true);
    type(i, 'javascript:alert(1)'); i.dispatchEvent(new Event('change', { bubbles: true }));
    expect(el.querySelector('.mc-panel .mc-imgurl-msg [data-kind="error"]')).not.toBeNull();
    expect(el.querySelector('.mc-block .mc-img-note')?.getAttribute('data-img-note')).toBe('url');
  });
  it('url field without image: true: Enter then change announce once', async () => {
    const { el, i } = await plugin(false);
    const said: string[] = [];
    // one record per write of the live region (several writes in one task come in one callback)
    new MutationObserver((recs) => { for (const r of recs) if (r.addedNodes.length) said.push(r.addedNodes[0].textContent ?? ''); }).observe(el.querySelector('.mc-live')!, { childList: true, characterData: true, subtree: true });
    type(i, 'javascript:alert(1)');
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    i.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    expect(said.filter(Boolean)).toHaveLength(1);
  });
});

describe('the Wikipedia link is stored converted before any commit (PR #139 review M1)', () => {
  afterEach(() => { destroyLiveEditors(); document.body.replaceChildren(); vi.useRealTimers(); });
  const DIRECT = 'https://ja.wikipedia.org/wiki/Special:FilePath/African_Penguin_at_Boulders_Beach_1.jpg?width=1200';
  it('image block: paste and wait -> the converted URL is stored; the commit adds no undo step and says it once', () => {
    vi.useFakeTimers();
    const d = createDesign(); const r = createRow([1]); const b = createBlock('image') as ImageBlock;
    b.id = 'img'; b.src = 'https://a.test/old.png'; r.columns[0].blocks.push(b); d.rows.push(r);
    const el = document.createElement('div'); document.body.append(el);
    const ed = createEditor(el, { locale: 'en', design: d });
    el.querySelector<HTMLElement>('.mc-block[data-id="img"]')!.click();
    const i = el.querySelector<HTMLInputElement>('.mc-panel input[data-image-url]')!;
    const src = () => (ed.getDesign().rows[0].columns[0].blocks[0] as ImageBlock).src;
    i.value = WIKI; i.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(600);
    expect(src()).toBe(DIRECT);
    expect(el.querySelector('.mc-block img')?.getAttribute('src')).toBe(DIRECT);
    const steps = ed.getHistory().entries.length;
    i.dispatchEvent(new Event('change', { bubbles: true }));
    expect(src()).toBe(DIRECT);
    expect(i.value).toBe(DIRECT);
    expect(ed.getHistory().entries.length).toBe(steps);
    expect(Array.from(el.querySelectorAll('.mc-panel .mc-imgurl-msg p')).map((p) => (p as HTMLElement).dataset.kind)).toEqual(['info']);
  });
  it('plugin image: true field: stored converted on input (the canvas never gets the article URL)', async () => {
    const { defineBlocks } = await import('../src');
    const reg = defineBlocks([{ type: 'acme/pic', title: 'Pic', attributes: { photo: { type: 'url', default: '' } },
      panel: [{ id: 's', title: 'S', fields: [{ kind: 'url', key: 'photo', label: 'Photo', image: true }] }],
      render: (a, c) => c.image({ src: a.photo, alt: 'p' }) }]);
    const d = createDesign(); const r = createRow([1]);
    r.columns[0].blocks.push({ id: 'p1', type: 'acme/pic', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { photo: '' } } as never);
    d.rows.push(r);
    const el = document.createElement('div'); document.body.append(el);
    const ed = createEditor(el, { locale: 'en', design: d, blocks: reg });
    el.querySelector<HTMLElement>('.mc-block')!.click();
    const i = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="photo"]')!;
    i.value = WIKI; i.dispatchEvent(new Event('input', { bubbles: true }));
    const photo = () => (ed.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: { photo: string } }).attrs.photo;
    expect(photo()).toBe(DIRECT);
    expect(el.querySelector('.mc-block img')?.getAttribute('src')).toBe(DIRECT);
    i.dispatchEvent(new Event('change', { bubbles: true }));
    expect(i.value).toBe(DIRECT);
    expect(Array.from(el.querySelectorAll('.mc-panel .mc-imgurl-msg p')).map((p) => (p as HTMLElement).dataset.kind)).toEqual(['info']);
  });
});
