import { describe, expect, it } from 'vitest';
import { auditDesign, createBlock, createDesign, createEditor, createRow, normalizeSpecialLinks, type Block, type Design } from '../src';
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
    expect(none.map((i) => [i.code, i.params?.label, i.severity])).toEqual([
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
