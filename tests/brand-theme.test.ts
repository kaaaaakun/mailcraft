import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEditor, darkTheme, defaultTheme, deriveTheme, checkContrast, mergeThemeInput, type MailcraftTheme, type ResolvedTheme } from '../src';
import { contrastRatio, parseColor } from '../src/editor/color';
import { applyTheme } from '../src/editor/theme';
import { destroyLiveEditors } from './setup/editor-registry';

afterEach(destroyLiveEditors); // editors left alive keep timers that can fire after the jsdom teardown

/** Sizes written by the editor's scripts, not by the theme. */
const SET_BY_SCRIPT = ['sheet-h', 'ck-sticky-top', 'gl-ts', 'right-w', 'lv-depth', 'pv-min', 'left-w'].map((k) => `--mc-${k}`);

const BRANDS: Array<[string, string, string]> = [
  ['#4f46e5', '#0ea5e9', '#475467'], // indigo
  ['#10b981', '#f59e0b', '#44403c'], // green
  ['#ff6b4a', '#7c3aed', '#52525b'], // coral
  ['#111827', '#6b7280', '#374151'], // mono
  ['#facc15', '#22d3ee', '#475467'], // very light primary
  ['#7f1d1d', '#1e3a8a', '#0f172a'], // very dark
  ['#ffffff', '#000000', '#808080'], // extremes
];

describe('deriveTheme', () => {
  it('without brand/accent returns the plain presets (legacy)', () => {
    const l = deriveTheme({});
    expect(l).toMatchObject({ mode: 'light', accent: defaultTheme.accent, panel: defaultTheme.panel, text: defaultTheme.text });
    expect(l.vars['--mc-secondary']).toBeUndefined();
    const d = deriveTheme({ mode: 'dark' });
    expect(d).toMatchObject({ accent: darkTheme.accent, panel: darkTheme.panel, accentContrast: darkTheme.accentContrast });
  });

  it('derives a tinted neutral scale from `normal`, in light and dark', () => {
    const l = deriveTheme({ brand: { primary: '#4f46e5', normal: '#475467' } });
    const d = deriveTheme({ mode: 'dark', brand: { primary: '#4f46e5', normal: '#475467' } });
    expect(parseColor(l.panel)).not.toBeNull();
    expect(l.panel).not.toBe(defaultTheme.panel);
    expect(contrastRatio(l.text, l.panel)).toBeGreaterThan(10);
    expect(contrastRatio(d.text, d.panel)).toBeGreaterThan(10);
    expect(l.palette.normal).toBe('#475467');
    // dark surfaces are darker than light ones
    expect(contrastRatio(d.background, '#000000')).toBeLessThan(contrastRatio(l.background, '#000000'));
  });

  it('explicit legacy keys override derived values', () => {
    const t = deriveTheme({ brand: { normal: '#475467' }, panel: '#fafafa', text: '#111111' });
    expect(t.panel).toBe('#fafafa');
    expect(t.vars['--mc-panel']).toBe('#fafafa');
    expect(t.text).toBe('#111111');
  });

  it('secondary defaults to primary; accent is an alias of primary', () => {
    const t = deriveTheme({ brand: { primary: '#ff0066' } });
    expect(t.palette.secondary).toBe(t.palette.primary);
    const a = deriveTheme({ accent: '#7c3aed' });
    expect(a.accent).toBe('#7c3aed');
    expect(a.accentContrast).toBe('#ffffff');
    const both = deriveTheme({ accent: '#111111', brand: { primary: '#ff0066' } });
    expect(both.accent).toBe('#ff0066');
  });

  it('computes an AA accentContrast for a custom accent and warns for an explicit bad one', () => {
    expect(deriveTheme({ accent: '#ffee00' }).accentContrast).toBe('#000000');
    const bad = deriveTheme({ accent: '#ffee00', accentContrast: '#ffffff' });
    expect(bad.warnings.some((w) => w.code === 'onPrimary')).toBe(true);
  });

  it('warns when the primary is invisible on the panel (white primary, light mode)', () => {
    const t = deriveTheme({ brand: { primary: '#ffffff', normal: '#475467' } });
    expect(t.warnings.some((w) => w.code === 'primaryOnPanel')).toBe(true);
  });

  it('AA contrast holds for generated pairs across a grid of brand colors (light and dark)', () => {
    for (const mode of ['light', 'dark'] as const) {
      for (const [primary, secondary, normal] of BRANDS) {
        const t = deriveTheme({ mode, brand: { primary, secondary, normal } });
        const tag = `${mode} ${primary}/${secondary}/${normal}`;
        const v = t.vars;
        const check = (fg: string, bg: string, min: number, what: string) => expect(contrastRatio(fg, bg), `${tag}: ${what}`).toBeGreaterThanOrEqual(min - 0.01);
        check(v['--mc-accent-contrast'], v['--mc-accent'], 4.5, 'onPrimary');
        check(v['--mc-secondary-contrast'], v['--mc-secondary'], 4.5, 'onSecondary');
        check(v['--mc-text'], v['--mc-panel'], 7, 'text/panel');
        check(v['--mc-text'], v['--mc-bg'], 7, 'text/bg');
        check(v['--mc-muted'], v['--mc-panel'], 4.5, 'muted/panel');
        check(v['--mc-muted'], v['--mc-bg'], 4.5, 'muted/bg');
        check(v['--mc-text'], v['--mc-accent-soft'], 7, 'text/primarySoft');
        check(v['--mc-text'], v['--mc-secondary-soft'], 7, 'text/secondarySoft');
        check(v['--mc-accent-ink'], v['--mc-accent-soft'], 4.5, 'primaryInk/soft');
        check(v['--mc-secondary-ink'], v['--mc-secondary-soft'], 4.5, 'secondaryInk/soft');
        check(v['--mc-accent-contrast'], v['--mc-accent-hover'], 4.5, 'onPrimary/hover');
        if (mode === 'dark') {
          check(v['--mc-accent'], v['--mc-panel'], 4.5, 'primary/panel (dark)');
          check(v['--mc-secondary'], v['--mc-panel'], 4.5, 'secondary/panel (dark)');
        }
      }
    }
  });

  // docs/requirements/non-functional.md NFR-6: the look without any theme option. The surfaces are the ones in base.css
  // (soft accent 12 %, input 3 %, hover tint 6 %), so every text token is checked on every surface it may sit on.
  it('AA contrast holds for the text colors of the default themes on every surface', async () => {
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(p: string, e: string): string };
    const css = fs.readFileSync('src/editor/styles/base.css', 'utf8');
    const share = (token: string) => Number(new RegExp(`--mc-${token}:color-mix\\(in srgb,var\\(--mc-(?:accent|text)\\) (\\d+)%`).exec(css)![1]) / 100;
    for (const mode of ['light', 'dark'] as const) {
      const { vars: v } = deriveTheme({ mode });
      const rgb = (k: string) => parseColor(v[`--mc-${k}`])!;
      const over = (top: string, under: ReturnType<typeof rgb>, p: number) => { const t = rgb(top), at = (c: 'r' | 'g' | 'b') => under[c] * (1 - p) + t[c] * p; return { r: at('r'), g: at('g'), b: at('b') }; };
      const surfaces = { panel: rgb('panel'), bg: rgb('bg'), soft: over('accent', rgb('panel'), share('accent-soft')), input: over('text', rgb('panel'), share('input')) };
      for (const [name, plain] of Object.entries(surfaces)) for (const [state, bg] of [['', plain], [' hovered', over('text', plain, share('hover'))]] as const) {
        for (const ink of ['text', 'muted', 'accent-ink']) expect(contrastRatio(v[`--mc-${ink}`], bg), `${mode}: ${ink} on ${name}${state}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(v['--mc-accent-contrast'], v['--mc-accent']), `${mode}: on the accent`).toBeGreaterThanOrEqual(4.5);
      // base.css holds the light preset until a theme is applied
      if (mode === 'light') expect(css).toContain(`--mc-muted:${v['--mc-muted']};`);
    }
    // a host's own accent stays verbatim as text, too, and the preset ink is not put on surfaces it was not chosen for
    for (const own of [{ accent: '#e11d48' }, { accent: 'oklch(60% 0.2 30)' }, { panel: '#181818', background: '#101010', text: '#eeeeee' }, { mode: 'dark', panel: '#ffffff' }, { background: '#101010' }, { text: '#000000' }, { accentSoft: '#1e3a8a' }] as Partial<MailcraftTheme>[]) {
      expect(deriveTheme(own).vars['--mc-accent-ink'], JSON.stringify(own)).toBeUndefined();
    }
    // a host that changes only the surfaces gets the easier gray of the two, so none got harder to read than before
    const before = { light: '#6b7280', dark: '#9aa3b2' };
    for (const own of [{ panel: '#181818' }, { panel: '#181818', background: '#101010', text: '#eeeeee' }, { background: '#101010' }, { mode: 'dark', panel: '#ffffff' }, { panel: '#e8eef8' }] as Partial<MailcraftTheme>[]) {
      const { vars: v } = deriveTheme(own);
      const worst = (gray: string) => Math.min(...['panel', 'bg'].map((k) => contrastRatio(gray, parseColor(v[`--mc-${k}`])!)));
      expect(worst(v['--mc-muted']), JSON.stringify(own)).toBe(Math.max(worst(before[own.mode ?? 'light']), worst(deriveTheme({ mode: own.mode }).vars['--mc-muted'])));
    }
    expect(deriveTheme({ panel: '#181818', muted: '#abcdef' }).vars['--mc-muted']).toBe('#abcdef');
    // ... also when switching at runtime: nothing of the preset ink stays behind, and it comes back with the preset
    const root = document.createElement('div'), ink = () => root.style.getPropertyValue('--mc-accent-ink');
    const applied = (t: Partial<MailcraftTheme>) => { applyTheme(root, t as MailcraftTheme); return ink(); };
    const first = applied({ mode: 'light' });
    expect(first).not.toBe('');
    expect(applied({ mode: 'light', accent: '#e11d48' })).toBe('');
    expect(applied({ mode: 'light' })).toBe(first);
  });

  it('the style sheets use only theme variables that exist', async () => {
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(p: string, e: string): string; readdirSync(p: string): string[] };
    const dir = 'src/editor/styles/';
    const css = fs.readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(dir + f, 'utf8')).join('\n');
    const known = new Set([...css.matchAll(/(--mc-[\w-]+)\s*:/g)].map((m) => m[1]).concat(Object.keys(deriveTheme({ brand: { primary: '#4f46e5' } }).vars), SET_BY_SCRIPT));
    expect([...new Set([...css.matchAll(/var\((--mc-[\w-]+)/g)].map((m) => m[1]))].filter((v) => !known.has(v))).toEqual([]);
  });

  it('exposes the palette with tints and never throws on garbage', () => {
    const p = deriveTheme({ brand: { primary: '#4f46e5', secondary: '#0ea5e9', normal: '#475467' } }).palette;
    expect(p.primary).toBe('#4f46e5');
    expect(p.secondary).toBe('#0ea5e9');
    for (const k of ['soft', 'hover', 'active', 'ink', 'contrast', 'line'] as const) expect(p.tints.primary[k]).toBeTruthy();
    expect(() => deriveTheme({ brand: { primary: 'nope' as string, normal: 5 as unknown as string }, accent: 12 as unknown as string, radius: NaN, mode: 'x' as 'dark' })).not.toThrow();
    expect(deriveTheme({ brand: { primary: 'nope' } }).accent).toBe(defaultTheme.accent);
  });

  it('checkContrast is exported from the package entry', () => {
    expect(checkContrast('#000', '#fff')!.ratio).toBeCloseTo(21, 5);
  });
});

describe('mergeThemeInput', () => {
  it('accumulates brand keys partially and ignores invalid values (keeps the previous one)', () => {
    let t: Partial<MailcraftTheme> = mergeThemeInput({}, { brand: { primary: '#112233' } });
    t = mergeThemeInput(t, { brand: { secondary: 'rgb(1,2,3)' } });
    t = mergeThemeInput(t, { brand: { primary: 'banana', normal: '#445566' } });
    expect(t.brand).toEqual({ primary: '#112233', secondary: 'rgb(1,2,3)', normal: '#445566' });
    t = mergeThemeInput(t, { brand: { secondary: undefined } });
    expect(t.brand).toEqual({ primary: '#112233', normal: '#445566' });
  });
  it('last write wins between accent and brand.primary; an unsafe accent keeps the old one', () => {
    let t = mergeThemeInput({}, { brand: { primary: '#112233' } });
    t = mergeThemeInput(t, { accent: '#445566' });
    expect(deriveTheme(t).accent).toBe('#445566');
    t = mergeThemeInput(t, { brand: { primary: '#778899' } });
    expect(t.accent).toBeUndefined();
    t = mergeThemeInput(t, { accent: 'red;color:blue' });
    expect(t.brand?.primary).toBe('#778899');
  });
  it('ignores bad mode and radius, never throws on null', () => {
    const t = mergeThemeInput({ mode: 'dark', radius: 4 }, { mode: 'sepia' as 'dark', radius: Infinity });
    expect(t).toMatchObject({ mode: 'dark', radius: 4 });
    expect(() => mergeThemeInput({}, null)).not.toThrow();
  });
});

describe('editor integration', () => {
  let el: HTMLElement;
  beforeEach(() => { el = document.createElement('div'); document.body.append(el); });
  const root = () => el.querySelector<HTMLElement>('.mc-root')!;
  const v = (n: string) => root().style.getPropertyValue(n);

  it('applies derived CSS variables from brand colors', () => {
    createEditor(el, { theme: { brand: { primary: '#4f46e5', secondary: '#0ea5e9', normal: '#475467' } } });
    expect(v('--mc-accent')).toBe('#4f46e5');
    expect(v('--mc-secondary')).toBe('#0ea5e9');
    expect(v('--mc-accent-contrast')).toBe('#ffffff');
    expect(v('--mc-panel')).toMatch(/^#[0-9a-f]{6}$/);
    expect(v('--mc-accent-soft')).toMatch(/^#[0-9a-f]{6}$/);
    expect(v('--mc-icon')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('setTheme accumulates brand colors and survives a light/dark switch', () => {
    const ed = createEditor(el);
    ed.setTheme({ brand: { primary: '#10b981' } });
    ed.setTheme({ brand: { normal: '#44403c' } });
    ed.setTheme({ brand: { primary: 'not-a-color' } });
    const light = v('--mc-panel');
    expect(ed.getBrandPalette().normal).toBe('#44403c');
    ed.setTheme({ mode: 'dark' });
    expect(root().dataset.mcMode).toBe('dark');
    expect(v('--mc-panel')).not.toBe(light);
    expect(ed.getTheme().brand.primary).not.toBe('#ffffff');
    expect(ed.getTheme().vars['--mc-accent']).toBe(v('--mc-accent'));
    expect(contrastRatio(v('--mc-accent'), v('--mc-panel'))).toBeGreaterThanOrEqual(4.5);
  });

  it('accent still works as an alias and removes stale brand variables when brand is cleared', () => {
    const ed = createEditor(el, { theme: { accent: '#ff0066' } });
    expect(v('--mc-accent')).toBe('#ff0066');
    expect(v('--mc-secondary')).toBe(''); // falls back to the accent in CSS
    ed.setTheme({ brand: { secondary: '#00aa88' } });
    expect(v('--mc-secondary')).toBe('#00aa88');
    ed.setTheme({ brand: undefined });
    expect(v('--mc-secondary')).toBe('');
    expect(v('--mc-accent')).toBe('#ff0066');
  });

  it('getTheme exposes warnings for low-contrast brand colors', () => {
    const ed = createEditor(el, { theme: { brand: { primary: '#ffffff' } } });
    expect(ed.getTheme().warnings.length).toBeGreaterThan(0);
  });
});

describe('accent backward compatibility (no brand colors)', () => {
  const codes = (t: { warnings: { code: string }[] }) => t.warnings.map((w) => w.code);

  it('passes any safe CSS color through verbatim and reports that derived tokens were skipped', () => {
    for (const c of ['steelblue', 'rebeccapurple', 'oklch(60% 0.2 250)', 'var(--brand)', 'color-mix(in srgb, red 50%, blue)', 'hsl(1turn 50% 50%)', 'hwb(200 10% 20%)']) {
      const t = deriveTheme({ accent: c });
      expect(t.accent, c).toBe(c);
      expect(t.vars['--mc-accent'], c).toBe(c);
      expect(codes(t), c).toContain('accentNotDerived');
      expect(codes(t), c).not.toContain('onPrimary');
      expect(t.vars['--mc-accent-hover'], c).toBeUndefined(); // CSS color-mix() fallbacks apply
      expect(t.vars['--mc-focus-ring'], c).toBeUndefined();
      expect(t.accentContrast, c).toBe(defaultTheme.accentContrast);
    }
    expect(deriveTheme({ accent: 'steelblue', mode: 'dark' }).accentContrast).toBe(darkTheme.accentContrast);
  });

  it('keeps #rrggbbaa (with alpha) verbatim like before, but derives from the opaque color', () => {
    const t = deriveTheme({ accent: '#ff006680' });
    expect(t.vars['--mc-accent']).toBe('#ff006680');
    expect(t.vars['--mc-accent-hover']).toMatch(/^#[0-9a-f]{6}$/);
    expect(codes(t)).not.toContain('accentNotDerived');
  });

  it('rejects values that could inject CSS and reports invalidColor', () => {
    for (const c of ['red;background:url(x)', 'red}body{color:red', '</style><script>', 'red\;', 'red\nx', `${'a'.repeat(201)}`]) {
      const t = deriveTheme({ accent: c });
      expect(t.vars['--mc-accent'], c).toBe(defaultTheme.accent);
      expect(codes(t), c).toContain('invalidColor');
    }
  });

  it('uses CSS.supports when available (invalid colors are rejected, parseColor-tolerated invalid CSS is normalized)', () => {
    const g = globalThis as { CSS?: unknown };
    const prev = g.CSS;
    g.CSS = { supports: (_p: string, v: string) => v !== 'notacolor' && v !== 'rgb(1,2,3,)' };
    try {
      expect(codes(deriveTheme({ accent: 'notacolor' }))).toContain('invalidColor');
      expect(deriveTheme({ accent: 'notacolor' }).vars['--mc-accent']).toBe(defaultTheme.accent);
      expect(deriveTheme({ accent: 'rgb(1,2,3,)' }).vars['--mc-accent']).toBe('#010203');
      expect(deriveTheme({ accent: 'steelblue' }).vars['--mc-accent']).toBe('steelblue');
      expect(mergeThemeInput({ accent: '#123456' }, { accent: 'notacolor' }).accent).toBe('#123456');
    } finally {
      g.CSS = prev;
    }
  });

  it('mergeThemeInput accepts pass-through accents and keeps the previous one for unsafe values', () => {
    let t = mergeThemeInput({}, { accent: 'var(--host-accent)' });
    expect(t.accent).toBe('var(--host-accent)');
    t = mergeThemeInput(t, { accent: 'red;color:blue' });
    expect(t.accent).toBe('var(--host-accent)');
  });

  it('an unparseable accent is not used once brand colors are set (warned, default primary)', () => {
    const t = deriveTheme({ accent: 'steelblue', brand: { secondary: '#00aa88' } });
    expect(t.vars['--mc-accent']).toBe(defaultTheme.accent);
    expect(codes(t)).toContain('invalidColor');
  });

  it('createEditor/setTheme write the pass-through accent with style.setProperty', () => {
    const el = document.createElement('div');
    document.body.append(el);
    const ed = createEditor(el, { theme: { accent: 'var(--host-accent)' } });
    const root = el.querySelector<HTMLElement>('.mc-root')!;
    expect(root.style.getPropertyValue('--mc-accent')).toBe('var(--host-accent)');
    expect(ed.getTheme().warnings.map((w) => w.code)).toContain('accentNotDerived');
    ed.setTheme({ accent: 'red;background:url(x)' });
    expect(root.style.getPropertyValue('--mc-accent')).toBe('var(--host-accent)');
    expect(root.style.getPropertyValue('background')).toBe('');
  });
});

describe('precedence and mode semantics', () => {
  it('brand.primary wins over accent in the same patch regardless of key order', () => {
    const a = mergeThemeInput({}, { accent: '#111111', brand: { primary: '#ff0066' } });
    const b = mergeThemeInput({}, { brand: { primary: '#ff0066' }, accent: '#111111' });
    expect(deriveTheme(a).accent).toBe('#ff0066');
    expect(deriveTheme(b).accent).toBe('#ff0066');
  });

  it('{ mode: undefined } removes the mode (back to the light preset)', () => {
    const t = mergeThemeInput({ mode: 'dark' }, { mode: undefined });
    expect('mode' in t).toBe(false);
    expect(deriveTheme(t).mode).toBe('light');
    expect(mergeThemeInput({ mode: 'dark' }, {}).mode).toBe('dark');
  });
});

describe('issue #12 follow-ups', () => {
  let el: HTMLElement;
  beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });
  const v = (name: string) => (el.querySelector('.mc-root') as HTMLElement).style.getPropertyValue(name);

  it('setTheme(getTheme()) is a no-op: no brand mode switched on, mode changes still re-derive', () => {
    const ed = createEditor(el, { theme: { accent: '#e11d48' } });
    const before = ed.getTheme().vars;
    ed.setTheme(ed.getTheme());
    expect(v('--mc-secondary')).toBe(''); // brand mode stays off
    expect(ed.getTheme().vars).toEqual(before);
    ed.setTheme({ mode: 'dark' });
    expect(ed.getTheme().panel).toBe(darkTheme.panel); // neutrals were not frozen by the round trip
    ed.destroy();
  });

  it('round trip keeps brand mode when it was on, also through a structured clone', () => {
    const ed = createEditor(el, { theme: { brand: { primary: '#4f46e5', normal: '#475467' } } });
    const vars = ed.getTheme().vars;
    ed.setTheme(ed.getTheme());
    expect(ed.getTheme().vars).toEqual(vars);
    ed.setTheme(structuredClone(ed.getTheme()));
    expect(ed.getTheme().vars['--mc-accent']).toBe(vars['--mc-accent']);
    expect(ed.getTheme().vars['--mc-secondary']).toBeTruthy();
    ed.destroy();
    const plain = mergeThemeInput({}, structuredClone(deriveTheme({ accent: '#e11d48' })) as Partial<MailcraftTheme>);
    expect(plain.brand).toBeUndefined();
    expect(plain.accent).toBe('#e11d48');
  });

  it('round trip through structuredClone / JSON is a no-op for partial and dark brand themes (review of #73)', () => {
    const starts: Partial<MailcraftTheme>[] = [
      { brand: { primary: '#facc15' } },
      { mode: 'dark', brand: { primary: '#111111' } },
      { brand: { primary: '#4f46e5', normal: '#475467' } },
      { accent: '#e11d48', radius: 4 },
      {},
    ];
    const copies: [string, (t: ResolvedTheme) => unknown][] = [
      ['direct', (t) => t],
      ['structuredClone', (t) => structuredClone(t)],
      ['JSON', (t) => JSON.parse(JSON.stringify(t))],
    ];
    for (const start of starts) {
      for (const [how, copy] of copies) {
        const ed = createEditor(el, { theme: start });
        const ref = createEditor(document.body.appendChild(document.createElement('div')), { theme: start });
        const vars = ed.getTheme().vars;
        ed.setTheme(copy(ed.getTheme()) as ResolvedTheme);
        expect(ed.getTheme().vars, `${how} ${JSON.stringify(start)}`).toEqual(vars);
        expect(ed.getTheme().input).toEqual(ref.getTheme().input);
        // a later mode switch matches the same switch done without the round trip (the brand color is not rewritten)
        for (const mode of ['light', 'dark'] as const) {
          ed.setTheme({ mode }); ref.setTheme({ mode });
          expect(ed.getTheme().vars, `${how} ${JSON.stringify(start)} -> ${mode}`).toEqual(ref.getTheme().vars);
        }
        ed.destroy(); ref.destroy();
      }
    }
    const dark = createEditor(el, { theme: { mode: 'dark', brand: { primary: '#111111' } } });
    dark.setTheme(JSON.parse(JSON.stringify(dark.getTheme())));
    dark.setTheme({ mode: 'light' });
    expect(dark.getTheme().vars['--mc-accent']).toBe('#111111');
    dark.destroy();
  });

  it('input on a resolved theme is a plain copy and is still validated when given back', () => {
    const t = deriveTheme({ brand: { primary: '#facc15' }, radius: 6 });
    expect(t.input).toEqual({ brand: { primary: '#facc15' }, radius: 6 });
    const forged = { ...structuredClone(t), input: { panel: '</style><b>', brand: { primary: 'javascript:x' }, accent: '#123456' } };
    const m = mergeThemeInput({}, forged as unknown as Partial<MailcraftTheme>);
    expect(m.panel).toBeUndefined();
    expect(m.brand?.primary).toBeUndefined();
    expect(m.accent).toBe('#123456');
  });

  it('outline tokens reach >= 3:1 on the panel for light brand / accent colors, rows and focus rings included', () => {
    for (const c of ['#facc15', '#67e8f9', '#ffffff']) {
      for (const input of [{ brand: { primary: c } }, { accent: c }, { brand: { primary: '#1d4ed8', secondary: c } }] as Partial<MailcraftTheme>[]) {
        const t = deriveTheme(input);
        expect(contrastRatio(t.vars['--mc-accent-outline'], t.panel), JSON.stringify(input)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(t.vars['--mc-secondary-outline'], t.panel), JSON.stringify(input)).toBeGreaterThanOrEqual(3);
      }
    }
    const darkAccent = deriveTheme({ mode: 'dark', accent: '#111111' });
    expect(contrastRatio(darkAccent.vars['--mc-secondary-outline'], darkAccent.panel)).toBeGreaterThanOrEqual(3);
  });

  it('a yellow primary keeps a visible selection outline in light mode (>= 3:1 on the panel)', () => {
    for (const primary of ['#facc15', '#ffeb3b', '#fde047']) {
      const t = deriveTheme({ brand: { primary } });
      expect(t.vars['--mc-accent']).toBe(primary); // brand color itself unchanged
      expect(contrastRatio(t.vars['--mc-accent-outline'], t.panel)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(t.vars['--mc-secondary-outline'], t.panel)).toBeGreaterThanOrEqual(3);
    }
    expect(deriveTheme({ accent: '#facc15' }).vars['--mc-accent-outline']).toBeTruthy();
    expect(deriveTheme({ brand: { primary: '#1d4ed8' } }).vars['--mc-accent-outline']).toBe('#1d4ed8'); // already visible: unchanged
  });

  it('legacy color keys are validated: unsafe values are ignored with a warning; setTheme keeps the previous value', () => {
    const t = deriveTheme({ background: 'red;}body{x:1', panel: '</style><b>', text: '#123456', accentSoft: '}', accentContrast: 'a\\b' });
    expect(t.background).toBe(defaultTheme.background);
    expect(t.panel).toBe(defaultTheme.panel);
    expect(t.text).toBe('#123456');
    expect(t.accentContrast).toBe(defaultTheme.accentContrast);
    expect(t.warnings.filter((w) => w.code === 'invalidColor').length).toBeGreaterThanOrEqual(4);
    const m = mergeThemeInput({ panel: '#fafafa' }, { panel: 'x;y', border: '#cccccc' });
    expect(m.panel).toBe('#fafafa');
    expect(m.border).toBe('#cccccc');
  });

  it('hover / active / disabled / outline tokens have CSS fallbacks and are used by the stylesheet', async () => {
    // no @types/node in the repo: load fs untyped (as in dts-dual.test.ts); vitest transforms `?raw` CSS to nothing
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(p: string, e: string): string };
    const css = ['base', 'canvas', 'toolbar', 'text-toolbar', 'panel', 'sidebar'].map((f) => fs.readFileSync(`src/editor/styles/${f}.css`, 'utf8')).join('\n');
    for (const tok of ['accent-hover', 'accent-active', 'secondary-hover', 'disabled-bg', 'disabled-text', 'accent-outline', 'secondary-outline']) {
      expect(css).toMatch(new RegExp(`--mc-${tok}:`)); // fallback in base.css
      expect(css).toMatch(new RegExp(`var\\(--mc-${tok}\\)`));
    }
    expect(css).toMatch(/\.mc-item:hover\{[^}]*color-mix\(in srgb,var\(--mc-secondary\)/);
    // every selection / focus outline in the editor uses a corrected token, never the raw brand color
    const all = fs.readFileSync('src/editor/styles/index.css', 'utf8').match(/@import ['"]\.\/([\w-]+\.css)['"]/g)!
      .map((i) => fs.readFileSync(`src/editor/styles/${i.match(/\.\/([\w-]+\.css)/)![1]}`, 'utf8')).join('\n');
    expect(all).not.toMatch(/[{;\s]outline(-color)?:[^;}]*var\(--mc-(accent|secondary)\)/);
    for (const sel of ['.mc-row:focus-visible{', '.mc-row.selected:focus:not(:focus-visible){', '.mc-ins-rbtn:focus-visible{']) {
      expect(all.slice(all.indexOf(sel)).split('}')[0]).toMatch(/var\(--mc-secondary-outline\)/);
    }
    // two-tone ring: a halo in the panel color inside the outline, independent of the email backdrop
    expect(all).toMatch(/--mc-outline-halo:var\(--mc-panel\)/);
    expect(all).toMatch(/\.mc-block\.selected::after,[^{]*\{[^}]*border:1px solid var\(--mc-outline-halo\)/);
  });
});
