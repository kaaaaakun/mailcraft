import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditDesign, createBlock, createRow, createEditor, createMailcraft, createSampleDesign, locales, renderPlainText, type AuditIssue, type Design, type EditorInstance, type EditorOptions } from '../src';
import { AUDIT_CODES } from '../src/core/audit';
import { contrastRatio } from '../src/core/color';
import { resolveTheme } from '../src/editor/theme';
import { AUDIT_DEBOUNCE_MS } from '../src/editor/checks';
import { PLAIN_TEXT_WIDTHS } from '../src/editor/preview';
import { en } from '../src/i18n/en';
import { ja } from '../src/i18n/ja';

/** Sample design with a few known problems: an image without alt, a button without link, no preheader. */
function flawed(): Design {
  const d = createSampleDesign();
  d.body.preheader = '';
  const blocks = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
  const row = createRow([1]);
  const img = createBlock('image');
  if (img.type === 'image') { img.src = 'https://img.example.com/hero.png'; img.alt = ''; }
  row.columns[0].blocks.push(img);
  d.rows.splice(1, 0, row);
  const btn = blocks.find((b) => b.type === 'button');
  if (btn?.type === 'button') btn.href = '';
  return d;
}

describe('theme: status colors', () => {
  const panelOf = (t: ReturnType<typeof resolveTheme>) => t.vars['--mc-panel'];
  for (const [name, input] of [['light', {}], ['dark', { mode: 'dark' }], ['dark brand', { mode: 'dark', brand: { normal: '#334155' } }], ['light brand', { brand: { normal: '#f5f0e8' } }]] as const) {
    it(`${name}: ink >= 4.5:1 on panel and soft surface; text on the solid fill >= 4.5:1`, () => {
      const t = resolveTheme(input as never);
      for (const k of ['danger', 'warning', 'success']) {
        const v = (s: string) => t.vars[`--mc-${k}${s}`];
        expect(contrastRatio(v('-ink'), panelOf(t)), `${k} ink/panel`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(v('-ink'), v('-soft')), `${k} ink/soft`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(v('-contrast'), v('')), `${k} contrast/solid`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

describe('i18n: fix hints exist for every audit code', () => {
  it('en / ja have a ckFix-<code> hint for each code', () => {
    for (const code of AUDIT_CODES) {
      expect((en as Record<string, string>)[`ckFix-${code}`], code).toBeTruthy();
      expect((ja as Record<string, string>)[`ckFix-${code}`], code).toBeTruthy();
    }
  });
});

describe('editor checks', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s);
  const qa = <T extends HTMLElement = HTMLElement>(s: string) => Array.from(el.querySelectorAll<T>(s));
  const mount = (o: EditorOptions = {}) => { ed = createEditor(el, { design: flawed(), locale: 'en', ...o }); };
  const badge = () => q<HTMLButtonElement>('[data-checks-badge]')!;

  beforeEach(() => { localStorage.clear(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => { vi.useRealTimers(); ed?.destroy(); el.remove(); });

  it('editor.audit() equals auditDesign with the editor locale and options; per-call overrides win', () => {
    mount({ locale: 'ja', audit: { disable: { 'image-alt-missing': true } } });
    const d = ed.getDesign();
    expect(ed.audit()).toEqual(auditDesign(d, { locale: 'ja', disable: { 'image-alt-missing': true } }));
    expect(ed.audit({ locale: 'en', subject: '' }).some((i) => i.code === 'subject-missing')).toBe(true);
    expect(ed.audit().some((i) => i.code === 'subject-missing')).toBe(false); // no subject configured -> skipped
  });

  it('badge shows counts and opens the preview on the Checks tab', () => {
    mount();
    const issues = ed.audit();
    const errors = issues.filter((i) => i.severity === 'error').length;
    expect(errors).toBeGreaterThan(0);
    expect(badge().dataset.level).toBe('error');
    expect(badge().dataset.errors).toBe(String(errors));
    expect(badge().getAttribute('aria-label')).toContain(`Errors: ${errors},`);
    badge().click();
    expect(q('.mc-pv')).not.toBeNull();
    expect(q('.mc-pv [data-tab="checks"]')!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(q('.mc-pv [data-tab="checks"]'));
    expect(qa('.mc-ck-group').map((g) => g.dataset.severity)).toEqual(['error', 'warning', 'info'].filter((s) => issues.some((i) => i.severity === s)));
    expect(qa('.mc-ck-item')).toHaveLength(issues.length);
  });

  it('messages are rendered as text only (user content with markup stays inert)', () => {
    const d = flawed();
    const t = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'text')!;
    if (t.type === 'text') t.html = '<p>see <a href="">&lt;img src=x onerror=alert(1)&gt;</a></p>';
    ed = createEditor(el, { design: d, locale: 'en' });
    badge().click();
    const item = qa('.mc-ck-item').find((i) => i.dataset.code === 'link-empty')!;
    expect(item.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(q('.mc-ck img')).toBeNull();
  });

  it('clicking an issue closes the preview, selects its block and focuses it', () => {
    mount();
    badge().click();
    const issue = ed.audit().find((i) => i.code === 'button-link-missing')!;
    const item = qa<HTMLButtonElement>('.mc-ck-item').find((i) => i.dataset.code === 'button-link-missing')!;
    expect(item.tagName).toBe('BUTTON');
    item.click();
    expect(q('.mc-pv')).toBeNull();
    const sel = q('.mc-block.selected')!;
    expect(sel.dataset.id).toBe(issue.blockId);
    expect(document.activeElement).toBe(sel);
  });

  it('preheader issue goes to the Body settings; whole-email issues are not clickable', () => {
    mount({ audit: { subject: '' } });
    badge().click();
    const sub = qa('.mc-ck-item').find((i) => i.dataset.code === 'subject-missing')!;
    expect(sub.tagName).toBe('DIV');
    expect(sub.textContent).toContain(en['ckFix-subject-missing']);
    qa<HTMLButtonElement>('.mc-ck-item').find((i) => i.dataset.code === 'preheader-missing')!.click();
    expect(q('.mc-panel')!.dataset.view).toBe('body');
    expect(document.activeElement?.getAttribute('data-field')).toBe('body.preheader'); // stable hook, not label text
  });

  it('re-runs live (debounced) after edits and calls onAudit; the first call comes after createEditor returns', async () => {
    vi.useFakeTimers();
    const seen: AuditIssue[][] = [];
    let edInside: unknown = 'unset';
    ed = createEditor(el, { design: flawed(), locale: 'en', onAudit: (i) => { seen.push(i); if (edInside === 'unset') edInside = typeof ed?.audit; } });
    expect(seen).toHaveLength(0); // deferred
    await Promise.resolve();
    expect(seen).toHaveLength(1);
    expect(edInside).toBe('function'); // the instance is usable inside the first callback
    const before = Number(badge().dataset.errors);
    const d = ed.getDesign();
    const btn = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'button');
    if (btn?.type === 'button') btn.href = 'https://shop.test/';
    ed.loadDesign(d);
    expect(Number(badge().dataset.errors)).toBe(before); // not yet: debounced
    vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS + 10);
    expect(Number(badge().dataset.errors)).toBe(before - 1);
    expect(seen).toHaveLength(2);
    vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS * 3);
    expect(seen).toHaveLength(2); // selection changes alone (same design) do not re-run
    ed.audit(); // without overrides and nothing changed: cached result, no notification
    expect(seen).toHaveLength(2);
    ed.audit({ subject: 'x' }); // with overrides: a one-off result, never notifies
    ed.audit({ locale: 'ja', subject: '' });
    expect(seen).toHaveLength(2);
    const d2 = ed.getDesign();
    d2.body.preheader = 'Fresh arrivals';
    ed.loadDesign(d2);
    expect(ed.audit().some((i) => i.code === 'preheader-missing')).toBe(false); // query runs the pending change now
    expect(seen).toHaveLength(3); // ... and notifies once because the result changed
    vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS * 2);
    expect(seen).toHaveLength(3); // the debounced run finds nothing new
  });

  it('after destroy(): a pending debounced run never fires, audit() returns the last result without re-auditing', async () => {
    vi.useFakeTimers();
    const seen: AuditIssue[][] = [];
    const e = createEditor(el, { design: flawed(), locale: 'en', onAudit: (i) => seen.push(i) });
    await Promise.resolve();
    expect(seen).toHaveLength(1);
    const last = e.audit();
    const d = e.getDesign();
    d.body.preheader = 'Fresh arrivals';
    e.loadDesign(d); // schedules the debounced run
    e.destroy();
    vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS * 3);
    expect(seen).toHaveLength(1);
    expect(e.audit()).toEqual(last); // (the pending change is not audited any more)
    expect(seen).toHaveLength(1);
  });

  it('onAudit that changes the design and calls audit() still ends with the final result delivered', async () => {
    vi.useFakeTimers();
    const seen: AuditIssue[][] = [];
    let fixed = false;
    ed = createEditor(el, {
      design: flawed(), locale: 'en',
      onAudit: (issues) => {
        seen.push(issues);
        if (!fixed && issues.some((i) => i.code === 'preheader-missing')) {
          fixed = true; // the host auto-fills the preheader, then reads the checks again
          const d = ed.getDesign(); d.body.preheader = 'Fresh arrivals'; ed.loadDesign(d);
          expect(ed.audit().some((i) => i.code === 'preheader-missing')).toBe(false);
        }
      },
    });
    await Promise.resolve(); await Promise.resolve();
    expect(seen).toHaveLength(2); // initial result, then the follow-up with the host's change
    expect(seen[1].some((i) => i.code === 'preheader-missing')).toBe(false);
    vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS * 2);
    expect(seen).toHaveLength(2); // nothing stale left behind
  });

  it('a host that changes the result on every call: 3 follow-ups, then at most one notification per debounce', async () => {
    vi.useFakeTimers();
    let calls = 0;
    ed = createEditor(el, {
      design: flawed(), locale: 'en',
      onAudit: () => {
        calls++;
        const d = ed.getDesign(); d.body.preheader = d.body.preheader ? '' : 'x'; ed.loadDesign(d); ed.audit(); // flips every time
      },
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(calls).toBe(4); // 1 + 3 microtask follow-ups
    for (let k = 1; k <= 3; k++) {
      vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS - 1);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(calls).toBe(4 + k - 1); // throttled: nothing before the debounce elapses
      vi.advanceTimersByTime(1);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(calls).toBe(4 + k); // ... then exactly one
    }
  });

  for (const steps of [4, 6, 10]) {
    it(`a host that auto-fixes in ${steps} steps (each changing the result) gets the final result delivered`, async () => {
      vi.useFakeTimers();
      const seen: AuditIssue[][] = [];
      let done = 0;
      ed = createEditor(el, {
        design: flawed(), locale: 'en',
        onAudit: (issues) => {
          seen.push(issues);
          if (done < steps) { done++; const d = ed.getDesign(); d.body.preheader = d.body.preheader ? '' : 'Fresh arrivals'; ed.loadDesign(d); ed.audit(); }
        },
      });
      for (let r = 0; r < steps + 2; r++) { for (let i = 0; i < 10; i++) await Promise.resolve(); vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS); }
      expect(done).toBe(steps);
      expect(seen).toHaveLength(steps + 1);
      const final = seen[seen.length - 1];
      expect(final).toEqual(ed.audit());
      expect(final.some((i) => i.code === 'preheader-missing')).toBe(steps % 2 === 0); // flawed() starts without a preheader
      vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS * 3);
      expect(seen).toHaveLength(steps + 1);
    });
  }

  it("README pattern: onAudit may call editor.audit() (no recursion, one call per change)", async () => {
    vi.useFakeTimers();
    const sendBtn = document.createElement('button');
    let calls = 0;
    ed = createEditor(el, {
      design: flawed(), locale: 'en',
      onAudit: () => { calls++; if (calls > 50) throw new Error('recursion'); sendBtn.disabled = ed.audit().some((i) => i.severity === 'error'); },
    });
    await Promise.resolve();
    expect(calls).toBe(1);
    expect(sendBtn.disabled).toBe(true);
    const d = ed.getDesign();
    const btn = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'button');
    if (btn?.type === 'button') btn.href = 'https://shop.test/';
    ed.loadDesign(d);
    vi.advanceTimersByTime(AUDIT_DEBOUNCE_MS + 10);
    expect(calls).toBe(2);
    expect(sendBtn.disabled).toBe(false);
    ed.audit();
    expect(calls).toBe(2);
  });

  it('a function subject is polled: badge + onAudit follow the host field without a design edit', async () => {
    vi.useFakeTimers();
    let subject = '';
    const seen: AuditIssue[][] = [];
    mount({ audit: { subject: () => subject }, onAudit: (i) => seen.push(i) });
    await Promise.resolve();
    const has = () => seen[seen.length - 1].some((i) => i.code === 'subject-missing');
    expect(has()).toBe(true);
    const warnings = Number(badge().dataset.warnings);
    subject = 'Autumn sale';
    vi.advanceTimersByTime(1100);
    expect(has()).toBe(false);
    expect(Number(badge().dataset.warnings)).toBe(warnings - 1);
  });

  it('subject: undefined in audit() overrides keeps the configured subject; "" checks an empty one', () => {
    mount({ audit: { subject: '' } });
    expect(ed.audit({ subject: undefined }).some((i) => i.code === 'subject-missing')).toBe(true);
    expect(ed.audit({ locale: 'ja', subject: undefined }).some((i) => i.code === 'subject-missing')).toBe(true);
  });

  it('subject as a function is read on every run; locale switch relocalizes', () => {
    let subject = '';
    mount({ audit: { subject: () => subject } });
    expect(ed.audit().some((i) => i.code === 'subject-missing')).toBe(true);
    subject = 'Autumn';
    expect(ed.audit().some((i) => i.code === 'subject-missing')).toBe(false);
    ed.setLocale('ja');
    expect(badge().getAttribute('aria-label')).toContain('送信前チェック');
  });

  it('audit: false hides the badge and the Checks tab, audit() still works', () => {
    mount({ audit: false });
    expect(q('[data-checks-badge]')).toBeNull();
    q<HTMLButtonElement>('[data-action="preview"]')!.click();
    expect(q('.mc-pv [data-tab="checks"]')).toBeNull();
    expect(q('.mc-pv [data-tab="text"]')).not.toBeNull();
    expect(ed.audit().length).toBeGreaterThan(0);
  });

  it('shows the empty state when nothing is wrong', () => {
    const d = createSampleDesign();
    mount({ audit: { disable: Object.fromEntries(AUDIT_CODES.map((c) => [c, true])) } });
    ed.loadDesign(d);
    ed.audit();
    badge().click();
    expect(q('.mc-ck-empty')!.textContent).toContain(en.ckNone);
    expect(badge().dataset.level).toBe('ok');
  });
});

describe('preview: plain text tab', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s);
  beforeEach(() => { localStorage.clear(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => { ed?.destroy(); el.remove(); });

  it('shows renderPlainText with the chosen width (remembered), keyboard tabs, and copies the text', async () => {
    ed = createEditor(el, { design: createSampleDesign(), locale: 'en' });
    q<HTMLButtonElement>('[data-action="preview"]')!.click();
    q<HTMLButtonElement>('.mc-pv [data-tab="html"]')!.focus();
    q('.mc-pv [role="tablist"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(q('.mc-pv [data-tab="text"]')!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(q('.mc-pv [data-tab="text"]'));
    expect(q('.mc-pv-text')!.textContent).toBe(renderPlainText(ed.getDesign(), { width: 78 }));
    const sel = q<HTMLSelectElement>('[data-action="wrap"]')!;
    expect(Array.from(sel.options).map((o) => Number(o.value))).toEqual([...PLAIN_TEXT_WIDTHS]);
    sel.value = '0';
    sel.dispatchEvent(new Event('change'));
    expect(q('.mc-pv-text')!.textContent).toBe(renderPlainText(ed.getDesign(), { width: 0 }));
    expect(JSON.parse(localStorage.getItem('mailcraft:preview')!).wrap).toBe(0);
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    q<HTMLButtonElement>('[data-action="copy"]')!.click();
    await Promise.resolve(); await Promise.resolve();
    expect(write).toHaveBeenCalledWith(renderPlainText(ed.getDesign(), { width: 0 }));
    expect(q('.mc-pv-copystate')!.textContent).toBe(en.pvCopied);
    q('.mc-pv [role="tablist"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(q('.mc-pv [data-tab="checks"]')!.getAttribute('aria-selected')).toBe('true');
    expect(locales.ja.pvTabText).toBeTruthy();
  });
});

describe('embed SDK: audit() passthrough', () => {
  it('returns issues + counts and only passes allow-listed options', async () => {
    const box = document.createElement('div');
    document.body.append(box);
    const inst = createMailcraft({ container: box, design: flawed(), locale: 'en' } as never);
    await inst.ready;
    const r = await inst.audit({ subject: '', disable: { 'image-alt-missing': true, bogus: true } as never, placeholders: ['x', 1 as never] });
    expect(r.issues.some((i) => i.code === 'subject-missing')).toBe(true);
    expect(r.issues.some((i) => i.code === 'image-alt-missing')).toBe(false);
    expect(r.counts.error).toBe(r.issues.filter((i) => i.severity === 'error').length);
    const plain = await inst.audit();
    expect(plain.issues.some((i) => i.code === 'subject-missing')).toBe(false);
    inst.destroy();
    box.remove();
  });
});
