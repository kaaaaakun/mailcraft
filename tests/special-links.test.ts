import { describe, expect, it } from 'vitest';
import { auditDesign, createBlock, createDesign, createEditor, createRow, defineBlocks, normalizeSpecialLinks, type Block, type Design } from '../src';
import { menuBlock } from '../src/blocks';
import { specialLinkKey } from '../src/core/special-links';
import { EditorStore } from '../src/core/store';
import { renderPanel } from '../src/editor/panel';
import { createI18n } from '../src/i18n';

const UNSUB = { label: { en: 'Unsubscribe', ja: '配信停止' }, url: '{{unsubscribe_url}}', unsubscribe: true, required: true };
const PREFS = { label: 'Preferences', url: '{{preferences_url}}', required: true };

function design(blocks: Block[]): Design {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push(...blocks);
  d.rows.push(r);
  return d;
}
const text = (html: string) => ({ ...createBlock('text'), html }) as Block;
const button = (href: string) => ({ ...createBlock('button'), text: 'Shop now', href }) as Block;

describe('special links (6-2): normalizeSpecialLinks', () => {
  it('keeps labelled entries whose URL passes safeUrl unchanged; drops the rest; at most 20, first of a URL wins', () => {
    const list = normalizeSpecialLinks([
      UNSUB,
      { label: '  View in browser ', url: ' https://example.com/view?id={{id}} ' },
      { label: 'Bad', url: 'javascript:alert(1)' },
      { label: 'Data', url: 'data:text/html,x' },
      { label: 'Hash', url: '#' },
      { label: '', url: 'https://example.com' },
      { label: { en: '', ja: 7 }, url: 'https://example.com/a' },
      { label: 'Dup', url: '{{unsubscribe_url}}' },
      { label: 'x'.repeat(81), url: 'https://example.com/b' },
      null, 'str', { url: 'https://example.com/c' },
      { label: { ja: '設定' }, url: '{{preferences_url}}', required: 'yes', unsubscribe: 1 },
    ]);
    expect(list).toEqual([
      UNSUB,
      { label: 'View in browser', url: 'https://example.com/view?id={{id}}' },
      { label: { ja: '設定' }, url: '{{preferences_url}}' },
    ]);
    expect(normalizeSpecialLinks(Array.from({ length: 30 }, (_, i) => ({ label: `L${i}`, url: `https://example.com/${i}` })))).toHaveLength(20);
    expect(normalizeSpecialLinks(undefined)).toEqual([]);
  });
});

describe('special links: pre-send checks', () => {
  const codes = (d: Design, locale = 'en') => auditDesign(d, { specialLinks: [UNSUB, PREFS], locale }).filter((i) => i.code === 'link-required-missing' || i.code === 'unsubscribe-missing');
  it('a required link nobody links to is reported (en / ja, with its label); text links, buttons and image links count', () => {
    const none = codes(design([text('<p>Hello</p>')]));
    expect(none.map((i) => [i.code, i.params.label, i.severity])).toEqual([
      ['unsubscribe-missing', undefined, 'warning'],
      ['link-required-missing', 'Unsubscribe', 'warning'],
      ['link-required-missing', 'Preferences', 'warning'],
    ]);
    expect(none[1].message).toBe('No "Unsubscribe" link ({{unsubscribe_url}}). Your setup requires it in every email: add it from the link suggestions.');
    expect(codes(design([text('<p>Hello</p>')]), 'ja')[1].message).toContain('「配信停止」のリンク({{unsubscribe_url}})がありません');
    expect(codes(design([text('<p>Bye: <a href="{{unsubscribe_url}}">leave</a></p>'), button('{{preferences_url}}')]))).toEqual([]);
    const img = { ...createBlock('image'), src: 'https://example.com/a.png', alt: 'Settings', href: '{{preferences_url}}' } as Block;
    expect(codes(design([text('<p><a href="{{unsubscribe_url}}">x</a></p>'), img]))).toEqual([]);
  });
  it('an `unsubscribe` special link counts as the unsubscribe link even when neither its URL nor its text looks like one', () => {
    const esp = [{ label: 'Opt out', url: '[[LEAVE]]', unsubscribe: true }];
    const d = design([text('<p><a href="https://example.com/x">x</a></p>')]);
    expect(normalizeSpecialLinks(esp)).toEqual([]); // ([[LEAVE]] is not a URL safeUrl keeps: such entries are ignored)
    const ok = [{ label: 'Bye', url: 'https://esp.example/l/abc', unsubscribe: true }];
    const d2 = design([text('<p><a href="https://esp.example/l/abc">Bye</a></p>')]);
    expect(auditDesign(d2, {}).some((i) => i.code === 'unsubscribe-missing')).toBe(true);
    expect(auditDesign(d2, { specialLinks: ok }).some((i) => i.code === 'unsubscribe-missing')).toBe(false);
    expect(auditDesign(d, { specialLinks: ok }).some((i) => i.code === 'unsubscribe-missing')).toBe(true);
  });
  it('an empty email reports nothing; disable works', () => {
    expect(codes(createDesign())).toEqual([]);
    expect(auditDesign(design([text('<p>Hi</p>')]), { specialLinks: [PREFS], disable: { 'link-required-missing': true } }).some((i) => i.code === 'link-required-missing')).toBe(false);
  });
});

describe('special links: panel and editor', () => {
  it('a button\'s link field offers them; a click sets the href (one change)', () => {
    const btn = button('https://example.com');
    const store = new EditorStore(design([btn]));
    store.select({ kind: 'block', id: btn.id });
    const ctx = { store, i18n: createI18n('ja'), upload: async () => ({ ok: false }) as never, collapsed: new Set<string>(), specialLinks: normalizeSpecialLinks([UNSUB, PREFS]) };
    const el = renderPanel(ctx, 'props');
    const chips = [...el.querySelectorAll<HTMLButtonElement>('.mc-sl-chip')];
    expect(chips.map((c) => [c.textContent, c.title, c.getAttribute('aria-pressed')])).toEqual([['配信停止', '{{unsubscribe_url}}', 'false'], ['Preferences', '{{preferences_url}}', 'false']]);
    expect(el.querySelector('.mc-sl')!.getAttribute('aria-label')).toBe('特殊リンク');
    chips[1].click();
    expect(store.design.rows[0].columns[0].blocks[0]).toMatchObject({ href: '{{preferences_url}}' });
    expect(chips[1].getAttribute('aria-pressed')).toBe('true');
    expect(renderPanel({ ...ctx, specialLinks: [] }, 'props').querySelector('.mc-sl')).toBeNull();
  });
  it('the editor\'s checks use EditorOptions.specialLinks', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const ed = createEditor(host, { design: design([text('<p>Hello</p>')]), specialLinks: [PREFS] });
    expect(ed.audit().some((i) => i.code === 'link-required-missing')).toBe(true);
    ed.destroy();
    host.remove();
  });
});

describe('special links: #125 review (plugin blocks, other ESP syntaxes, spacing in tags, hostile input)', () => {
  const missing = (d: Design, links: unknown[], blocks?: ReturnType<typeof defineBlocks>) =>
    auditDesign(d, { specialLinks: links as never, ...(blocks ? { blocks } : {}) }).filter((i) => i.code === 'link-required-missing' || i.code === 'unsubscribe-missing').map((i) => i.code);
  it('M1: a registered plugin block\'s url attribute counts (menu item); an unregistered one does not (not exported)', () => {
    const d = design([text('<p>Hi</p>')]);
    d.rows[0].columns[0].blocks.push({ id: 'm1', type: 'mailcraft/menu', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { label1: 'Bye', url1: '{{unsubscribe_url}}' } } as never);
    expect(missing(d, [UNSUB], defineBlocks([menuBlock]))).toEqual([]);
    expect(missing(d, [UNSUB])).toEqual(['unsubscribe-missing', 'link-required-missing']); // (m2: not loaded = not in the export)
    // the v2 menu (#133): its `links` list
    const d2 = design([text('<p>Hi</p>')]);
    d2.rows[0].columns[0].blocks.push({ id: 'm2', type: 'mailcraft/menu', v: 2, padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { links: [{ label: 'Shop', url: '#' }, { label: 'Bye', url: '{{unsubscribe_url}}' }] } } as never);
    expect(missing(d2, [UNSUB], defineBlocks([menuBlock]))).toEqual([]);
    expect(missing(d2, [UNSUB])).toEqual(['unsubscribe-missing', 'link-required-missing']);
  });
  it('m1: only url-typed attributes are links: a string attribute holding the tag does not satisfy a required link', () => {
    const PREFS = { label: 'Prefs', url: '{{prefs}}', required: true };
    const req = (d: Design, blocks?: ReturnType<typeof defineBlocks>) => missing(d, [PREFS], blocks).filter((c) => c === 'link-required-missing');
    const reg = defineBlocks([{ type: 'acme/note', title: 'Note', attributes: { label: { type: 'string', default: '' } },
      render: (a: { label: string }, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => c.html`<p>${a.label}</p>` }] as never);
    const d = design([text('<p>Hi</p>')]);
    d.rows[0].columns[0].blocks.push({ id: 'n1', type: 'acme/note', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { label: '{{prefs}}' } } as never);
    expect(req(d, reg)).toEqual(['link-required-missing']);
    expect(req(d)).toEqual(['link-required-missing']);
    // a url field inside list items counts
    const list = defineBlocks([{ type: 'acme/links', title: 'Links', attributes: { items: { type: 'list', item: { label: { type: 'string', default: '' }, url: { type: 'url', default: '' } }, default: [] } },
      render: (_a: unknown, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => c.html`<p>x</p>` }] as never);
    const d2 = design([text('<p>Hi</p>')]);
    d2.rows[0].columns[0].blocks.push({ id: 'l1', type: 'acme/links', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { items: [{ label: '{{other}}', url: '#' }, { label: 'P', url: '{{prefs}}' }] } } as never);
    expect(req(d2, list)).toEqual([]);
    expect(req(d2)).toEqual(['link-required-missing']); // (m2)
  });
  it('M1: a link a plugin writes in its own markup counts', () => {
    const footer = defineBlocks([{ type: 'acme/footer', title: 'Footer', attributes: { note: { type: 'string', default: '' } },
      render: (_a: unknown, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => c.html`<p><a href="{{unsubscribe_url}}">Unsubscribe</a></p>` }] as never);
    const d = design([text('<p>Hi</p>')]);
    d.rows[0].columns[0].blocks.push({ id: 'f1', type: 'acme/footer', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { note: '' } } as never);
    expect(missing(d, [UNSUB], footer)).toEqual([]);
    expect(missing(design([text('<p>Hi</p>')]), [UNSUB], footer)).toEqual(['unsubscribe-missing', 'link-required-missing']);
  });
  it('m1: Mailchimp *|UNSUB|*, %%…%% and {{{…}}} special links are kept (#89) and matched', () => {
    const esp = [
      { label: 'Unsubscribe', url: '*|UNSUB|*', required: true, unsubscribe: true },
      { label: 'View', url: '%%view_email_url%%', required: true },
      { label: 'Prefs', url: '{{{preferences}}}', required: true },
    ];
    expect(normalizeSpecialLinks(esp).map((l) => l.url)).toEqual(['*|UNSUB|*', '%%view_email_url%%', '{{{preferences}}}']);
    const d = design([text('<p><a href="*|UNSUB|*">a</a> <a href="%%view_email_url%%">b</a></p>'), button('{{{preferences}}}')]);
    expect(missing(d, esp)).toEqual([]);
    expect(missing(design([text('<p><a href="*|UNSUB|*">a</a></p>')]), esp)).toEqual(['link-required-missing', 'link-required-missing']);
  });
  it('nit: spacing inside a tag does not matter for matching', () => {
    expect(specialLinkKey(' {{ unsubscribe_url }} ')).toBe('{{unsubscribe_url}}');
    expect(specialLinkKey('*| UNSUB |*')).toBe('*|UNSUB|*');
    expect(specialLinkKey('{{{ x }}}/a?b={{ y }}')).toBe('{{{x}}}/a?b={{y}}');
    expect(missing(design([text('<p><a href="{{ unsubscribe_url }}">x</a></p>')]), [UNSUB])).toEqual([]);
    expect(normalizeSpecialLinks([UNSUB, { label: 'Dup', url: '{{ unsubscribe_url }}' }])).toHaveLength(1);
  });
  it('nit: throwing getters are skipped; only the first 200 entries are looked at', () => {
    const evil = { get url(): string { throw new Error('x'); }, label: 'E' };
    expect(normalizeSpecialLinks([evil, PREFS])).toEqual([PREFS]);
    const many = [...Array.from({ length: 200 }, () => ({ label: '', url: '' })), PREFS];
    expect(normalizeSpecialLinks(many)).toEqual([]);
  });
});
