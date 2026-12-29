import { ensureContrast, mix, normalizeColor, onColor, parseColor, fromOklch, rgba, shiftLightness, toHex, toOklch, contrastRatio, type RGB } from './color.js';

/** @experimental (issue #4) The three brand colors, by importance. All optional; any accepted CSS color format. */
export interface BrandColors { primary?: string; secondary?: string; normal?: string }

/**
 * @experimental May change with the theme API discussion in issue #4.
 * A problem found while deriving the theme (never thrown; read it from `getTheme().warnings`).
 * - `onPrimary` / `onSecondary` / `primaryOnPanel` / `secondaryOnPanel`: contrast below the threshold (`ratio` is the measured ratio).
 * - `accentNotDerived`: `accent` is valid CSS but not a format `parseColor` understands (e.g. `steelblue`, `oklch()`, `var(--x)`).
 *   It is still applied verbatim to `--mc-accent`; only the derived tokens (hover/active/focus ring, computed contrast,
 *   contrast checks) are skipped and the stylesheet's `color-mix()` fallbacks apply. `ratio` is `NaN`.
 * - `invalidColor`: an `accent` value was rejected as unsafe/invalid CSS and the default accent is used. `ratio` is `NaN`.
 */
export interface ThemeWarning {
  code: 'onPrimary' | 'onSecondary' | 'primaryOnPanel' | 'secondaryOnPanel' | 'accentNotDerived' | 'invalidColor';
  message: string;
  ratio: number;
}

/** @experimental (issue #4) Derived variants of one brand color. */
export interface BrandTones {
  /** The color as used in the current mode (lifted in dark mode when needed for contrast). */
  color: string;
  /** Text/icon color on top of `color` (white or black, AA when reachable). */
  contrast: string;
  /** Soft background tint (mixed into the panel). */
  soft: string;
  /** Translucent line/hairline variant. */
  line: string;
  hover: string;
  active: string;
  /** Readable as text/icon on `soft`. */
  ink: string;
}

/** @experimental (issue #4) The brand colors plus their derived tints, as returned by `getBrandPalette()`. */
export interface BrandPalette {
  primary: string;
  secondary: string;
  normal: string;
  tints: {
    primary: BrandTones;
    secondary: BrandTones;
    normal: { background: string; panel: string; input: string; border: string; muted: string; text: string; disabled: string };
  };
  warnings: ThemeWarning[];
}

/**
 * Editor chrome theme. This styles the editor UI only (toolbar, panels, selection outlines).
 * Colors inside the email itself live in the design JSON and are never affected.
 */
export interface MailcraftTheme {
  /**
   * EXPERIMENTAL (API under discussion in issue #4). Host brand colors by importance; everything else is derived.
   * `primary`: selection outline, focus ring, primary buttons, active tabs, drop indicator.
   * `secondary`: row-level chrome, secondary buttons, badges, icon highlights, tile hover tints.
   * `normal`: the neutral/ink color; text, muted text, borders, surfaces and panels are a tinted scale of it.
   * Accepts #rgb/#rgba/#rrggbb/#rrggbbaa (alpha ignored), rgb(), hsl() and basic color names; invalid values are ignored.
   * If both `accent` and `brand.primary` are given in the same object, `brand.primary` wins.
   */
  brand?: BrandColors;
  /** Base palette. `dark` swaps the default surfaces/text for a dark set. */
  mode: 'light' | 'dark';
  /**
   * Primary / selection color. Alias of `brand.primary`. Without any `brand` colors it is written verbatim to
   * `--mc-accent` as before, so any CSS color works (`steelblue`, `oklch(...)`, `var(--x)`, `#rrggbbaa` with its alpha).
   * Derived tokens (hover, focus ring, computed contrast) need a format `parseColor` understands; for other values they are
   * skipped and `getTheme().warnings` reports `accentNotDerived`. Values that are not a safe CSS color (containing `;`, `{`,
   * `}`, `<`, `>`, a backslash or control characters, or rejected by `CSS.supports('color', v)` where available) are ignored.
   */
  accent: string;
  /** Text/icon color on top of the accent. Computed (white/black, AA) for a custom accent when omitted. */
  accentContrast: string;
  /** Soft tint of the accent (hover/active fills). Derived from accent + panel when omitted. */
  accentSoft?: string;
  /** Workspace background behind the canvas and the top bar. */
  background: string;
  /** Panels, tiles and inputs. */
  panel: string;
  border: string;
  text: string;
  muted: string;
  /** Corner radius in px. */
  radius: number;
  fontFamily: string;
}

/** @experimental (issue #4) The theme after derivation: every field filled, plus the CSS variables, the palette and any warnings. */
export interface ResolvedTheme extends MailcraftTheme {
  brand: Required<BrandColors>;
  palette: BrandPalette;
  /** CSS custom properties written on the editor root (`--mc-*`). */
  vars: Record<string, string>;
  warnings: ThemeWarning[];
  /**
   * The theme input this was derived from (a plain copy that survives `structuredClone` / JSON). `setTheme` /
   * `mergeThemeInput` use it when given a resolved theme, so `setTheme(getTheme())` is a no-op even after the theme was
   * saved as JSON or sent through `postMessage`: derived colors (secondary, dark-mode lifts) never become inputs.
   */
  input: Partial<MailcraftTheme>;
}

const FONT = "Inter, -apple-system, 'Segoe UI', Roboto, 'Hiragino Kaku Gothic ProN', 'Yu Gothic', Meiryo, sans-serif";

export const defaultTheme: MailcraftTheme = {
  mode: 'light',
  accent: '#2f6fed',
  accentContrast: '#ffffff',
  background: '#eef0f3',
  panel: '#ffffff',
  border: '#e2e5ea',
  text: '#1d2330',
  muted: '#5b6270',
  radius: 8,
  fontFamily: FONT,
};

export const darkTheme: MailcraftTheme = {
  mode: 'dark',
  accent: '#5b8cff',
  accentContrast: '#0b1020',
  background: '#14171d',
  panel: '#1e222b',
  border: '#2d323d',
  text: '#e6e9ef',
  muted: '#9ca5b4',
  radius: 8,
  fontFamily: FONT,
};

/** The presets' accent as text: reaches 4.5:1 (WCAG AA) also on the soft accent and under the hover tint, which `accent` does not.
 *  Chosen for the presets' own surfaces, so it is written only while those are in use. */
const PRESET_INK = { light: '#2a5cbe', dark: '#7ea3fb' } as const;

/** The slightly weaker grays from before: still the more readable choice on some panels / backgrounds of a host. */
const SOFTER_MUTED = { light: '#6b7280', dark: '#9aa3b2' } as const;

const ALL_VARS = [
  '--mc-accent', '--mc-accent-contrast', '--mc-accent-soft', '--mc-accent-line', '--mc-accent-hover', '--mc-accent-active', '--mc-accent-ink', '--mc-accent-outline',
  '--mc-focus-ring', '--mc-secondary-outline', '--mc-secondary', '--mc-secondary-contrast', '--mc-secondary-soft', '--mc-secondary-line', '--mc-secondary-hover',
  '--mc-secondary-active', '--mc-secondary-ink', '--mc-icon', '--mc-icon-hover', '--mc-disabled-bg', '--mc-disabled-text',
  '--mc-bg', '--mc-panel', '--mc-border', '--mc-text', '--mc-muted', '--mc-font',
  ...['danger', 'warning', 'success'].flatMap((k) => [`--mc-${k}`, `--mc-${k}-contrast`, `--mc-${k}-ink`, `--mc-${k}-soft`, `--mc-${k}-line`]),
];

/** Base hues of the status colors (errors / warnings / success). The tokens are derived per theme so text stays >= 4.5:1. */
export const STATUS_BASE = { danger: '#dc2626', warning: '#d97706', success: '#16a34a' } as const;

/**
 * Status tokens for one hue on a given panel:
 *   `--mc-<k>`           solid fill (badges), `--mc-<k>-contrast` text on it (black / white, >= 4.5:1)
 *   `--mc-<k>-soft`      tinted surface,      `--mc-<k>-ink`      text / icon color, >= 4.5:1 on both the panel and the soft surface
 *   `--mc-<k>-line`      border
 */
function statusTokens(k: keyof typeof STATUS_BASE, panel: RGB, dark: boolean): Record<string, string> {
  const base = parseColor(STATUS_BASE[k])!;
  const soft = mix(panel, base, dark ? 0.16 : 0.09);
  const ink = ensureContrast(ensureContrast(base, soft, 4.5), panel, 4.5);
  const solid = dark ? ensureContrast(base, panel, 3) : base;
  return {
    [`--mc-${k}`]: hex(solid), [`--mc-${k}-contrast`]: onColor(solid).color,
    [`--mc-${k}-ink`]: hex(ink), [`--mc-${k}-soft`]: hex(soft), [`--mc-${k}-line`]: hex(mix(panel, base, dark ? 0.5 : 0.4)),
  };
}

const hex = (c: RGB) => toHex(c);

/** `true`/`false` from `CSS.supports('color', v)` when the browser has it, `null` when it is not available (e.g. Node/jsdom). */
function cssSupportsColor(v: string): boolean | null {
  const css = (globalThis as { CSS?: { supports?: (p: string, v: string) => boolean } }).CSS;
  if (!css || typeof css.supports !== 'function') return null;
  try { return css.supports('color', v); } catch { return null; }
}

/**
 * Whether `v` may be written verbatim into a CSS custom property as a color. Blocks anything that could escape the
 * declaration (`;`, braces, angle brackets, backslash escapes, control chars) and, where `CSS.supports` exists, anything
 * the browser does not accept as a color. Values are only ever written with `style.setProperty`.
 */
export function isSafeCssColor(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s || s.length > 200) return false;
  // eslint-disable-next-line no-control-regex
  if (/[;{}<>\\\u0000-\u001f\u007f]/.test(s)) return false;
  return cssSupportsColor(s) !== false;
}

interface Neutrals { background: string; panel: string; input: string; border: string; text: string; muted: string }

/** Tinted neutral scale from the `normal` brand color: hue/chroma are kept (capped), lightness is re-mapped per mode. */
function deriveNeutrals(normal: RGB, dark: boolean): Neutrals {
  const o = toOklch(normal);
  const T = (l: number, cap: number) => fromOklch(l, Math.min(o.c, cap), o.h);
  if (!dark) {
    const bg = T(0.958, 0.01);
    return {
      panel: hex(T(0.996, 0.004)), background: hex(bg), input: hex(T(0.978, 0.007)), border: hex(T(0.9, 0.016)),
      text: hex(ensureContrast(T(0.26, 0.035), bg, 7)),
      muted: hex(ensureContrast(T(Math.min(0.55, Math.max(0.45, o.l)), 0.04), bg, 4.5)),
    };
  }
  const panel = T(0.23, 0.014);
  return {
    background: hex(T(0.185, 0.012)), panel: hex(panel), input: hex(T(0.205, 0.012)), border: hex(T(0.33, 0.02)),
    text: hex(ensureContrast(T(0.94, 0.012), panel, 7)),
    muted: hex(ensureContrast(T(0.74, 0.03), panel, 4.5)),
  };
}

function tones(c: RGB, panel: RGB, softAmount: number): BrandTones {
  const on = onColor(c);
  const soft = mix(panel, c, softAmount);
  const d = on.color === '#ffffff' ? -1 : 1; // move away from the text color so contrast only improves
  return {
    color: hex(c), contrast: on.color, soft: hex(soft), line: rgba(c, 0.45),
    hover: hex(shiftLightness(c, d * 0.05)), active: hex(shiftLightness(c, d * 0.09)),
    ink: hex(ensureContrast(c, soft, 4.5)),
  };
}

/**
 * @experimental May change with the theme API discussion in issue #4.
 * Pure derivation: partial theme in, fully resolved theme out. Never throws.
 * Precedence: explicit legacy keys (`background`, `panel`, `text`, ...) > brand-derived values > mode preset.
 * Without any `brand` colors the result is the plain preset (legacy behavior), except that a custom `accent`
 * also gets a computed `accentContrast` plus hover/active/focus variants.
 */
export function deriveTheme(input: Partial<MailcraftTheme> = {}): ResolvedTheme {
  const dark = input.mode === 'dark';
  const preset = dark ? darkTheme : defaultTheme;
  const b = input.brand ?? {};
  const bPrimary = normalizeColor(b.primary), bSecondary = normalizeColor(b.secondary), bNormal = normalizeColor(b.normal);
  const brandMode = !!(bPrimary || bSecondary || bNormal);
  const warnings: ThemeWarning[] = [];
  const rawAccent = typeof input.accent === 'string' && input.accent.trim() ? input.accent.trim() : null;
  const accentParsed = rawAccent && !bPrimary ? parseColor(rawAccent) : null;
  // A safe CSS color that parseColor cannot read: passed through as-is when no brand colors are set (legacy behavior).
  let passAccent: string | null = null;
  if (rawAccent && !bPrimary && !accentParsed) {
    if (brandMode || !isSafeCssColor(rawAccent)) {
      warnings.push({ code: 'invalidColor', ratio: NaN, message: brandMode
        ? `accent "${rawAccent}" cannot be used together with brand colors (unsupported format); the default accent is used.`
        : `accent "${rawAccent}" is not a valid/safe CSS color and was ignored.` });
    } else {
      passAccent = rawAccent;
      warnings.push({ code: 'accentNotDerived', ratio: NaN, message: `accent "${rawAccent}" is applied as-is, but derived tokens (hover, focus ring, contrast) need a hex/rgb()/hsl()/named color.` });
    }
  }
  const accentIn = accentParsed ? rawAccent : null;
  const customAccent = !!bPrimary || (!!accentIn && accentIn.toLowerCase() !== preset.accent.toLowerCase());

  const neutrals: Neutrals = bNormal
    ? deriveNeutrals(parseColor(bNormal)!, dark)
    : { background: preset.background, panel: preset.panel, input: '', border: preset.border, text: preset.text, muted: preset.muted };
  // Explicit legacy keys win, but only when they are a safe CSS color (#12); otherwise the derived / preset value is used.
  const pick = (k: 'background' | 'panel' | 'border' | 'text' | 'muted') => {
    const v = input[k];
    if (typeof v !== 'string' || !v.trim()) return neutrals[k];
    if (normalizeColor(v) || isSafeCssColor(v)) return v.trim();
    warnings.push({ code: 'invalidColor', ratio: NaN, message: `${k} "${v}" is not a valid/safe CSS color and was ignored.` });
    return neutrals[k];
  };
  const background = pick('background'), panel = pick('panel'), border = pick('border'), text = pick('text');
  const panelRgb = parseColor(panel) ?? parseColor(preset.panel)!;
  // A host that changes only the surfaces keeps the gray that is easier to read on both of them.
  if (!bNormal && (panel !== preset.panel || background !== preset.background)) {
    const worst = (c: string) => Math.min(...[panelRgb, parseColor(background) ?? panelRgb].map((bg) => contrastRatio(c, bg)));
    const softer = SOFTER_MUTED[dark ? 'dark' : 'light'];
    if (worst(softer) > worst(neutrals.muted)) neutrals.muted = softer;
  }
  const muted = pick('muted');
  const textRgb = parseColor(text) ?? parseColor(preset.text)!;

  // primary: brand.primary (or `accent` once brand mode is on) is adapted to the mode; a bare `accent` is verbatim.
  const adapt = !!bPrimary || (brandMode && !!accentIn);
  const basePrimary = parseColor(bPrimary ?? accentIn ?? preset.accent)!;
  const primary = adapt && dark ? ensureContrast(basePrimary, panelRgb, 4.5) : basePrimary;
  // A bare accent is written verbatim (as before) unless the browser says it is not valid CSS (e.g. `rgb(1,2,3,)`,
  // which parseColor tolerates); then its normalized hex is written instead.
  const bareAccent = !adapt && accentIn ? (cssSupportsColor(accentIn) === false ? hex(primary) : accentIn) : null;
  const accent = passAccent ?? bareAccent ?? hex(primary);
  const okColor = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && (!!normalizeColor(v) || isSafeCssColor(v));
  for (const k of ['accentContrast', 'accentSoft'] as const) {
    if (typeof input[k] === 'string' && input[k] && !okColor(input[k])) warnings.push({ code: 'invalidColor', ratio: NaN, message: `${k} "${input[k]}" is not a valid/safe CSS color and was ignored.` });
  }
  const accentContrast = okColor(input.accentContrast) ? input.accentContrast.trim() : customAccent ? onColor(primary).color : preset.accentContrast;
  const secondaryBase = parseColor(bSecondary ?? '') ?? primary;
  const secondary = bSecondary && dark ? ensureContrast(secondaryBase, panelRgb, 4.5) : secondaryBase;

  const pT = tones(primary, panelRgb, dark ? 0.22 : 0.12);
  const sT = tones(secondary, panelRgb, dark ? 0.18 : 0.1);
  const ratioP = passAccent ? NaN : contrastRatio(accentContrast, primary);
  if (ratioP < 4.5) warnings.push({ code: 'onPrimary', ratio: ratioP, message: `Text on the primary color has contrast ${ratioP.toFixed(2)}:1 (< 4.5:1, WCAG AA).` });
  if (brandMode) {
    const ratioS = contrastRatio(sT.contrast, secondary);
    if (ratioS < 4.5) warnings.push({ code: 'onSecondary', ratio: ratioS, message: `Text on the secondary color has contrast ${ratioS.toFixed(2)}:1 (< 4.5:1, WCAG AA).` });
  }
  const pOnPanel = contrastRatio(primary, panelRgb), sOnPanel = contrastRatio(secondary, panelRgb);
  if (!passAccent && pOnPanel < 3) warnings.push({ code: 'primaryOnPanel', ratio: pOnPanel, message: `The primary color is hard to see on the panel background (${pOnPanel.toFixed(2)}:1, < 3:1).` });
  if (brandMode && sOnPanel < 3) warnings.push({ code: 'secondaryOnPanel', ratio: sOnPanel, message: `The secondary color is hard to see on the panel background (${sOnPanel.toFixed(2)}:1, < 3:1).` });

  const accentSoft = okColor(input.accentSoft) ? input.accentSoft.trim() : brandMode ? pT.soft : undefined;
  const fontFamily = typeof input.fontFamily === 'string' && input.fontFamily ? input.fontFamily : preset.fontFamily;
  const radius = typeof input.radius === 'number' && Number.isFinite(input.radius) ? input.radius : preset.radius;

  const disabledBg = hex(mix(panelRgb, textRgb, 0.08)), disabledText = hex(mix(panelRgb, textRgb, 0.42));
  const vars: Record<string, string> = {
    '--mc-accent': accent, '--mc-accent-contrast': accentContrast, '--mc-bg': background, '--mc-panel': panel, '--mc-border': border,
    '--mc-text': text, '--mc-muted': muted, '--mc-font': fontFamily,
  };
  if (accentSoft) vars['--mc-accent-soft'] = accentSoft;
  const presetSurfaces = background === preset.background && panel === preset.panel && text === preset.text && !accentSoft;
  if (!customAccent && !passAccent && !brandMode && presetSurfaces) vars['--mc-accent-ink'] = PRESET_INK[dark ? 'dark' : 'light'];
  for (const k of Object.keys(STATUS_BASE) as (keyof typeof STATUS_BASE)[]) Object.assign(vars, statusTokens(k, panelRgb, dark));
  if ((customAccent || brandMode) && !passAccent) {
    const pc = bareAccent ? parseColor(bareAccent)! : primary;
    const d = onColor(pc).color === '#ffffff' ? -1 : 1;
    vars['--mc-accent-hover'] = bareAccent ? hex(shiftLightness(pc, d * 0.05)) : pT.hover;
    vars['--mc-accent-active'] = bareAccent ? hex(shiftLightness(pc, d * 0.09)) : pT.active;
    vars['--mc-focus-ring'] = rgba(pc, 0.35);
    // Selection outline / focus: the brand color as is when it stands out on the panel, else darkened (light) or lifted
    // (dark) until it reaches 3:1 (WCAG 1.4.11), so e.g. a yellow primary still shows which block is selected (#12).
    vars['--mc-accent-outline'] = hex(ensureContrast(pc, panelRgb, 3));
    // Without brand colors the row (secondary) color is the accent, so its outline is the same corrected color; brand mode
    // overrides it below with the corrected secondary.
    vars['--mc-secondary-outline'] = vars['--mc-accent-outline'];
  }
  if (brandMode) {
    Object.assign(vars, {
      '--mc-accent-line': pT.line, '--mc-accent-ink': pT.ink,
      '--mc-secondary': sT.color, '--mc-secondary-contrast': sT.contrast, '--mc-secondary-soft': sT.soft, '--mc-secondary-line': sT.line,
      '--mc-secondary-hover': sT.hover, '--mc-secondary-active': sT.active, '--mc-secondary-ink': sT.ink,
      '--mc-secondary-outline': hex(ensureContrast(secondary, panelRgb, 3)),
      '--mc-icon': sT.ink, '--mc-icon-hover': pT.ink, '--mc-disabled-bg': disabledBg, '--mc-disabled-text': disabledText,
    });
  }

  const palette: BrandPalette = {
    primary: accent, secondary: hex(secondary), normal: bNormal ?? (normalizeColor(muted) ?? preset.muted),
    tints: {
      primary: { ...pT, color: accent }, secondary: sT,
      normal: { background, panel, input: neutrals.input || hex(mix(panelRgb, textRgb, 0.03)), border, muted, text, disabled: disabledText },
    },
    warnings,
  };
  const resolved: ResolvedTheme = {
    mode: dark ? 'dark' : 'light', accent, accentContrast, accentSoft, background, panel, border, text, muted, radius, fontFamily,
    brand: { primary: palette.primary, secondary: palette.secondary, normal: palette.normal },
    palette, vars, warnings, input: plainInput(input),
  };
  return resolved;
}

/** A plain, clone-safe copy of a theme input (own known keys only, `brand` copied). */
function plainInput(input: Partial<MailcraftTheme>): Partial<MailcraftTheme> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || k === 'input') continue;
    if (k === 'brand') { if (v && typeof v === 'object') out.brand = { ...(v as BrandColors) }; continue; }
    if (typeof v === 'string' || typeof v === 'number') out[k] = v;
  }
  return out as Partial<MailcraftTheme>;
}

function isResolvedTheme(v: object): v is ResolvedTheme {
  const r = v as Record<string, unknown>;
  return typeof r.vars === 'object' && r.vars !== null && typeof r.palette === 'object' && r.palette !== null;
}

/**
 * The theme input behind a resolved theme: its `input` field when present (also after a structured clone or JSON round
 * trip; the values are still validated by `mergeThemeInput`). Without it (a resolved theme from an older version), it is
 * rebuilt from what it shows: mode / radius / font, and brand colors only if brand mode was on (it then has
 * `--mc-secondary`), else the accent if it is not the preset's. Derived neutrals are not carried over.
 */
function inputOfResolved(r: ResolvedTheme): Partial<MailcraftTheme> {
  const given = (r as { input?: unknown }).input;
  if (given && typeof given === 'object' && !Array.isArray(given)) return plainInput(given as Partial<MailcraftTheme>);
  const mode = r.mode === 'dark' ? 'dark' : 'light';
  const preset = mode === 'dark' ? darkTheme : defaultTheme;
  const out: Partial<MailcraftTheme> = { mode };
  if (typeof r.radius === 'number') out.radius = r.radius;
  if (typeof r.fontFamily === 'string' && r.fontFamily !== preset.fontFamily) out.fontFamily = r.fontFamily;
  if (r.vars['--mc-secondary'] && r.brand) out.brand = { ...r.brand };
  else if (typeof r.accent === 'string' && r.accent.toLowerCase() !== preset.accent.toLowerCase()) out.accent = r.accent;
  return out;
}

/** Merge a partial theme over the preset for its mode (derives brand tokens). Same as `deriveTheme`. */
export function resolveTheme(partial: Partial<MailcraftTheme> = {}): ResolvedTheme {
  return deriveTheme(partial);
}

const THEME_STRING_KEYS = ['accentContrast', 'accentSoft', 'background', 'panel', 'border', 'text', 'muted', 'fontFamily'] as const;

/**
 * @experimental May change with the theme API discussion in issue #4.
 * Accumulate `patch` into `prev` (what `createEditor({theme})` and `setTheme` use). Never throws:
 * invalid values are ignored and the previous value is kept (`brand.*` must be a format `parseColor` reads; `accent` may be
 * any safe CSS color, see `MailcraftTheme.accent`; unknown modes; non-finite radii).
 * An explicit `undefined` removes a key, including `mode` (`{ mode: undefined }` goes back to the light preset).
 * `accent` and `brand.primary` are the same setting, so the one set in the later call wins; if one patch contains both,
 * `brand.primary` wins regardless of key order.
 */
export function mergeThemeInput(prev: Partial<MailcraftTheme>, patch: Partial<MailcraftTheme> | undefined | null): Partial<MailcraftTheme> {
  const out: Partial<MailcraftTheme> = { ...prev };
  if (!patch || typeof patch !== 'object') return out;
  // `setTheme(getTheme())`: a resolved theme lists all three brand colors (and every derived value), which would switch
  // brand mode on and freeze mode-specific neutrals. Use the input it was derived from instead (#12).
  if (isResolvedTheme(patch)) patch = inputOfResolved(patch);
  const o = out as Record<string, unknown>;
  const p = patch as Record<string, unknown>;
  if ('mode' in p && p.mode === undefined) delete out.mode;
  else if (p.mode === 'light' || p.mode === 'dark') out.mode = p.mode;
  if ('radius' in p) {
    if (p.radius === undefined) delete out.radius;
    else if (typeof p.radius === 'number' && Number.isFinite(p.radius)) out.radius = p.radius;
  }
  for (const k of THEME_STRING_KEYS) {
    if (!(k in p)) continue;
    if (p[k] === undefined) delete o[k];
    // color keys keep the previous value when the new one is not a safe CSS color (#12)
    else if (typeof p[k] === 'string' && (k === 'fontFamily' || normalizeColor(p[k]) || isSafeCssColor(p[k]))) o[k] = p[k];
  }
  if ('accent' in p) {
    if (p.accent === undefined) delete out.accent;
    else if (normalizeColor(p.accent) || isSafeCssColor(p.accent)) {
      out.accent = p.accent as string;
      if (out.brand) { out.brand = { ...out.brand }; delete out.brand.primary; }
    }
  }
  if ('brand' in p) {
    if (p.brand === undefined) delete out.brand;
    else if (p.brand && typeof p.brand === 'object') {
      const nb: BrandColors = { ...(out.brand ?? {}) };
      const pb = p.brand as Record<string, unknown>;
      for (const k of ['primary', 'secondary', 'normal'] as const) {
        if (!(k in pb)) continue;
        if (pb[k] === undefined) delete nb[k];
        else if (normalizeColor(pb[k])) { nb[k] = pb[k] as string; if (k === 'primary') delete out.accent; }
      }
      out.brand = nb;
    }
  }
  return out;
}

/** Write the resolved theme as CSS custom properties on `el`. Variables the theme does not set are removed so the stylesheet defaults apply. */
export function applyTheme(el: HTMLElement, theme: MailcraftTheme | ResolvedTheme): void {
  const r = 'vars' in theme && theme.vars ? (theme as ResolvedTheme) : deriveTheme(theme);
  for (const name of ALL_VARS) {
    const v = r.vars[name];
    if (v) el.style.setProperty(name, v);
    else el.style.removeProperty(name);
  }
  el.style.setProperty('--mc-radius', `${Math.max(0, r.radius)}px`);
  el.style.setProperty('color-scheme', r.mode);
  el.dataset.mcMode = r.mode;
}
