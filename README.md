# Mailcraft

A source-available, embeddable **drag & drop email editor** — free for noncommercial use ([PolyForm Noncommercial 1.0.0](LICENSE)), dependency-free and framework-agnostic. Its layout and interaction conventions (left tools palette with tiles, context-sensitive right properties panel, row layouts, selection toolbar, collapsible properties) are *inspired by* Unlayer; Mailcraft is **not affiliated with Unlayer** and shares no code, assets or branding with it.

- 🧱 Rows → columns → blocks model (text, heading, image, button, divider, spacer, custom HTML)
- 🖱️ Drag & drop from the palette, reorder blocks and rows, click-to-add (lands right after the selected block and scrolls into view)
- 🧰 Selection toolbar that fits narrow columns: when it would be wider than the block (4-column rows, phones) the secondary actions fold into a "…" menu (keyboard and touch friendly), and it never covers text or moves content: it goes above / below / to the left end or into a free corner of the block, and only when text surrounds it on every side does it sit folded on a translucent background (icons stay opaque at >= 3:1 contrast; fully opaque on hover / focus). Placement only counts the part of the canvas you can actually see: on phones a spot under the sticky tool strip or the properties sheet is not used (the canvas scrolls a little instead of folding a wide toolbar). On phones, opening "…" lowers the properties sheet when the menu would not fit
- ➕ Insert in place: `+` on block edges (hover the edge), beside row edges, in the selected block's / row's toolbar, in empty columns and after the email open a searchable inserter (English / Japanese names, kana readings, typos; keyboard and touch friendly, bottom sheet on phones)
- ⌨️ Slash command: type `/` at the start of a line in a text block (or in an empty one) and keep typing to filter (`/ima`, `/がぞう`, `/2 col`); `Up`/`Down` + `Enter` or a click inserts. An empty block is replaced, otherwise the new block goes right after it. `Esc` keeps what you typed; IME composition never triggers it. Text blocks only (in headings `/` is always a character)
- ✍️ Inline rich-text editing (bold / italic / underline / link / lists)
- 🏷️ Merge tags (personalization): pass `mergeTags` (Unlayer-compatible, nested groups, samples) and insert them from the text toolbar's `{ }`, by typing `{{`, or next to the button label / link URL / alt / preheader fields; they show as chips on the canvas, export as the plain tag text (`{{first_name}}`, `*|FNAME|*`, `%%x%%`), and the preview can show sample values
- 📱 Real preview: the exported HTML in a sandboxed iframe (no scripts) with Desktop / Tablet 768 / Mobile 375 + rotate, simulated dark mode, inbox subject/preheader row and HTML size with a Gmail 102 KB clipping warning
- ↩️ Undo / redo (Ctrl+Z / Ctrl+Shift+Z)
- 🎨 Themeable editor chrome (CSS variables, light / dark presets) and 🌐 i18n (English and Japanese built in, bring your own)
- 📤 Exports **email-safe HTML** (tables, inline styles, responsive stacking, preheader, bulletproof buttons) and a portable **design JSON**
- 🔒 Escapes text, allow-lists URL schemes, sanitizes rich text
- 📦 Zero runtime dependencies (editor: ~196 KB gzip JS + ~17 KB CSS; `renderHtml` only, without the editor: ~17 KB gzip JS)

> Status: early (v0.1). The design JSON schema may still change.

## Quick start

```bash
npm install
npm run dev        # demo at http://localhost:5173
npm test
npm run build:lib  # library bundle in dist/
```

Optional real-pointer drag & drop E2E (not part of `npm test`): `npm run build && npx vite preview --outDir dist-demo --port 4173`, then in another shell `npm i --no-save playwright-core && npx playwright-core install chromium firefox && BROWSER=chromium node tests/e2e/dnd-real.mjs` (`BASE_URL`, `BROWSER=firefox`, `SAFARI_SIM=1` supported).

## Install

Mailcraft is not published to npm. Install it straight from GitHub (the `dist/` bundle is built automatically by the `prepare` script during install; Node 18+ and git required):

```sh
npm install github:kaaaaakun/mailcraft
```

## Usage

```ts
import { createEditor } from 'mailcraft';
import type { EditorOptions, Design } from 'mailcraft';
import 'mailcraft/style.css';   // required: editor styles (same file as mailcraft/dist/mailcraft.css)

const editor = createEditor(document.getElementById('editor')!, {
  design: savedDesignJson,                 // optional: restore a saved design
  onChange: (design) => save(design),      // called on every change
  imageUploader: async (file) => upload(file), // optional: return a hosted URL (default: base64)
  theme: { accent: '#7c3aed' },            // optional: editor chrome theme (see Theming)
  locale: 'ja',                            // optional: UI language (default: navigator.language)
  messages: { ja: { blockText: '本文' } }, // optional: override / add dictionaries
});

editor.exportHtml({ title: 'Welcome' }); // -> email HTML string
editor.getDesign();                       // -> design JSON
editor.loadDesign(json);
editor.undo(); editor.redo(); editor.destroy();
editor.setTheme({ mode: 'dark' });        // merge a partial theme, applied live
editor.setLocale('ja');                   // switch language, re-renders the UI
```

### API

```ts
createEditor(container: HTMLElement, options?: EditorOptions): EditorInstance

interface EditorOptions {
  design?: Design;
  onChange?: (design: Design) => void;
  imageUploader?: (file: File) => Promise<string>;
  maxImageBytes?: number;                        // upload size limit, default 5 MB
  theme?: Partial<MailcraftTheme>;
  locale?: string;
  messages?: Record<string, Partial<Messages>>;
  layout?: MailcraftLayoutInput;                 // see Layout
  onLayoutChange?: (mode: 'wide' | 'compact' | 'stacked') => void;
  statusBar?: boolean;                           // false hides the selection breadcrumb under the canvas (default true)
  onHistoryChange?: (history: EditorHistory) => void; // new step / undo / redo / jump / load (not per keystroke)
  mergeTags?: MergeTagsInput;                    // see Merge tags
  mergeTagSyntax?: 'curly' | 'mailchimp' | 'percent' | { open: string; close: string }; // default 'curly' ({{x}})
  templates?: EditorTemplate[] | (() => EditorTemplate[] | Promise<EditorTemplate[]>); // template gallery, see below
  autosave?: AutosaveOptions;                    // save / recover / discard hooks, see Autosave & versions
  revisions?: RevisionsAdapter;                  // saved versions (list / load / save? / delete?), see Autosave & versions
}

interface EditorInstance {
  getDesign(): Design;
  loadDesign(design: Design): void;
  exportHtml(opts?: { title?: string; trustedHtml?: boolean }): string; // other Export options pass through at runtime
  undo(): void; redo(): void;
  getHistory(): EditorHistory;                    // { entries: { label, time }[] oldest first, index = steps applied }
  goToHistory(index: number): void;               // jump to a step (0 = as loaded), one change notification
  setTheme(theme: Partial<MailcraftTheme>): void;
  getTheme(): ResolvedTheme;                      // resolved theme incl. derived `vars`, `palette`, `warnings`
  getBrandPalette(): BrandPalette;                // resolved brand colors + derived tints (experimental)
  setLocale(locale: string): void;
  getLocale(): string;
  setLayout(layout: MailcraftLayoutInput): void;  // merge a partial layout, applied live
  getLayout(): MailcraftLayout;
  getResolvedLayout(): 'wide' | 'compact' | 'stacked';
  setMergeTags(mergeTags: MergeTagsInput, syntax?: MergeTagSyntax): void; // replace the offered tags (design untouched)
  setOptions(o: { statusBar?; messages?; maxImageBytes? }): void; // in place: design, selection, undo history stay; undefined = default
  openTemplateGallery(): void;                    // needs the `templates` option
  openRevisions(): void;                          // Versions dialog, needs the `revisions` option
  saveNow(): Promise<void>;                       // autosave.save now (reason 'manual')
  getSaveState(): SaveState;                      // { status: 'idle' | 'pending' | 'saving' | 'saved' | 'error', savedAt }
  destroy(): void;
}
```

Also exported: `defaultTheme`, `darkTheme`, `defaultLayout`, `locales`, `createI18n`, `renderHtml`, `renderHtmlWithReport`, `GMAIL_CLIP_BYTES`, `createDesign`, `createSampleDesign(locale?)`, `createBlock`, `createRow`, and the types `MailcraftTheme`, `EditorHistory`, `HistoryLabel`, `MailcraftLayout`, `MailcraftLayoutInput`, `Messages`, `MessageKey`, `Design` & co.
On a server, import from `mailcraft/core` instead ([below](#server-side-node-no-dom-needed)).
Starter templates are a separate entry: `import { starterTemplates, createFromTemplate, getStarterTemplate, TEMPLATE_MERGE_TAGS } from 'mailcraft/templates'` (see below).

### Undo history

Every undo step has a label ("Add button", "Delete row", "Edit text", "Change color", ...; translated, en / ja built in). The undo / redo buttons name the step in their tooltip and accessible name ("Undo: Add button"), and the **History** button next to them opens a list of all steps (newest first, with times). Choosing a step (click, or `Up` / `Down` / `Home` / `End` then `Enter` / `Space`) jumps there by undoing / redoing in one go; `Esc` closes the list. History keeps 100 steps; typing and slider drags within 800 ms are one step.

Labels are inferred from the change itself, so custom code calling the editor's store gets them too. `getHistory()` returns the translated labels; `onHistoryChange` (and `history:changed` in the embed SDK) reports changes to the list.

## Layout

The three panes adapt to the width of the **editor's own container** (observed with `ResizeObserver`), not the browser window, so an editor embedded in a narrow column of a wide page still switches correctly.

| Resolved (`data-layout`) | Container width (default) | Arrangement |
|---|---|---|
| `wide` | >= 1100px | palette (264px) / canvas / properties (320px) |
| `compact` | 820-1100px | a narrow rail of tabs; **Content / Rows open the palette as a flyout** beside it (overlay, the canvas keeps its width), slimmer properties panel |
| `stacked` | < 820px | palette strip on top, canvas, properties below; the area scrolls |
| `stacked` + `data-sheet` | <= 600px | as stacked, but the properties panel is a **bottom sheet** and the palette strip stays at the top while the canvas scrolls |

```ts
const editor = createEditor(el, {
  layout: {
    mode: 'auto',                                   // 'auto' (default) | 'split' | 'compact' | 'stacked'
    breakpoints: { compact: 1100, stacked: 820, sheet: 600 }, // container px; `sheet`: bottom sheet in stacked at <= this (0 = off)
    sidebars: { left: true, right: true },          // false hides a pane
    leftWidth: 264,                                 // px, wide layout only; clamped to 160-480
    rightWidth: 320,                                // px; clamped to 240-560 (compact caps at 288)
    paletteFlyout: true,                            // compact: palette as a flyout (default); false = the always-visible tile rail
  },
  onLayoutChange: (mode) => console.log(mode),      // 'wide' | 'compact' | 'stacked'
});
editor.setLayout({ mode: 'stacked' });              // partials accumulate, like setTheme
editor.getLayout();                                 // full MailcraftLayout (a copy)
editor.getResolvedLayout();                         // what is in effect right now
```

- `split` forces the wide 3-pane layout; `compact` and `stacked` force those layouts regardless of width.
- Invalid values are ignored (never thrown), e.g. an unknown `mode`, non-numeric widths, or `compact < stacked` breakpoints.
- `sidebars.left: false` hides the palette. Click-to-add and drag-from-palette are then **not available**, but the canvas `+` inserter still is. `sidebars.right: false` hides the properties panel.
- The resolved arrangement is exposed as `data-layout="wide|compact|stacked"` on `.mc-root`, so host CSS can react to it. Layout changes never re-render the canvas or lose the selection.
- Without `ResizeObserver` (old browsers, jsdom) the editor falls back to re-measuring on window `resize`, and to `wide` when the width is unknown.
- **Default behavior change (1-8).** With the defaults, an embedded editor now (a) shows the properties panel as a bottom sheet in a stacked container <= 600px, and (b) in the compact arrangement shows only tabs in the rail and opens the palette as a flyout, where the tiles used to be always visible. To keep the previous behavior pass `layout: { breakpoints: { sheet: 0 }, paletteFlyout: false }` (either one alone opts out of just that part). `SHEET_BREAKPOINT` (600) is exported from `src/editor/layout.ts` for UI that should switch at the same width.
- **Compact flyout.** The palette opens from the rail's Content / Rows tab (`aria-expanded` on the tab) and closes on a second press of the tab, `Esc` (focus returns to the tab), a press outside, after a tile adds something (focus moves to the new selection), and when a drag from it ends. While a tile is dragged the flyout fades and lets the pointer through to the canvas.
- **Bottom sheet** (stacked, container <= `breakpoints.sheet`; `data-sheet="peek|half|full"` on the root). The panel overlays the editor's bottom with three snap points: `peek` (a 72px strip with the panel title), `half` (50% of the editor) and `full` (everything below the top bar). Drag the handle and release to snap; a fast swipe moves one step; a swipe down from `peek` dismisses (deselects). A tap on the handle toggles peek / half; with the keyboard the handle is a button (`Enter` / `Space` toggle, `Up` / `Down` step). Selecting a block or row raises a peeking sheet to `half` and scrolls the selection into the visible band above it; deselecting lowers it. In `full` the sheet is a modal dialog: the rest of the editor (top toolbar, palette, canvas) is `inert` and focus moves into the sheet. `Esc` anywhere in an open sheet collapses it to `peek` (focus on the handle); at `peek`, `Esc` goes on to the editor (deselect). The handle's accessible name includes the current state.
- **Touch and pen drag & drop** (Pointer Events; the mouse keeps HTML5 drag & drop). Long-press a block, a row or a palette tile (400 ms) to pick it up, or drag a selected item's handle right away. The item lifts, a label follows the finger, the usual drop indicator shows the target, and the editor auto-scrolls when the finger is near its top or bottom edge. Release to drop; `Esc`, a cancelled touch or a release outside the canvas cancels. A quick swipe without the long press scrolls as usual. For the length of a touch gesture the tile / handle under the finger is not `draggable`, so the browser's own long-press drag (iOS / iPadOS) does not take over; the mouse keeps HTML5 drag & drop.
- The demo accepts `?layout=auto|split|compact|stacked`, `?left=0`, `?right=0` and `?width=<px>` (simulates a narrow container).

## Theming

The editor chrome (top bar, panels, tiles, selection outlines) is styled through CSS custom properties on the editor root (`--mc-accent`, `--mc-bg`, `--mc-panel`, `--mc-border`, `--mc-text`, `--mc-muted`, `--mc-radius`, `--mc-font`, ...). Pass a partial `theme`; it is merged over the light preset, or over the dark preset when `mode: 'dark'`.

```ts
import { createEditor, darkTheme } from 'mailcraft';

const editor = createEditor(el, { theme: { accent: '#e11d48', radius: 12 } });
editor.setTheme({ mode: 'dark' });            // switch to the dark palette, keeps your accent
editor.setTheme({ ...darkTheme, accent: '#22c55e' });
```

| Field | Meaning |
|---|---|
| `mode` | `'light'` or `'dark'` preset the other fields start from |
| `accent`, `accentContrast` | primary color and the text color on top of it; hover/selection/focus colors are derived from `accent` |
| `accentSoft` | optional soft tint; derived from `accent` and `panel` when omitted |
| `background`, `panel`, `border`, `text`, `muted` | surfaces and text |
| `radius` (px), `fontFamily` | shape and typography |

`setTheme` accumulates: values you set earlier stay until you overwrite them. You can also override the `--mc-*` variables from your own CSS.

### Brand colors (experimental)

> **Experimental.** The theme API is still being discussed (issue #4). `theme.brand` is small and additive; names and derivation details may change before 1.0.

Pass up to three brand colors, by importance. Everything else (hover/active/focus, soft backgrounds, text-on-color, the neutral surface scale, dark mode) is derived.

```ts
const editor = createEditor(el, {
  theme: { brand: { primary: '#4f46e5', secondary: '#0ea5e9', normal: '#475467' } },
});
editor.setTheme({ brand: { primary: '#059669' } }); // partial and accumulating, like every other key
editor.setTheme({ mode: 'dark' });                  // the same three colors are re-derived for dark
editor.getBrandPalette();                           // { primary, secondary, normal, tints: {...}, warnings }
editor.getTheme().warnings;                         // contrast problems, never thrown
```

| Brand color | Drives |
|---|---|
| `primary` | selection outline of blocks, focus rings, primary buttons and active toggles, active tabs, drop indicator, text on it (`accentContrast`, white or black, WCAG AA) |
| `secondary` | row-level chrome and selection (so rows read differently from blocks), badges/tags, icon highlights on tiles, hover tints of tiles, `--mc-secondary-*` |
| `normal` | text, muted text, borders, workspace background, panels and inputs, as a tinted neutral scale (hue of `normal`, low chroma) for light and dark |

- `secondary` defaults to `primary`; `normal` defaults to the built-in neutral preset.
- Derived per color: `soft` (tint mixed into the panel), `line` (translucent), `hover`, `active`, `ink` (readable as text/icon on `soft`), `contrast` (white/black on top of it). Also `--mc-focus-ring` and `--mc-disabled-bg/-text`. They are CSS variables on the editor root (`--mc-accent-hover`, `--mc-secondary-soft`, ...) and are listed in `getTheme().vars`.
- Dark mode keeps hue and chroma, re-maps lightness, and lifts `primary`/`secondary` until they reach 4.5:1 on the dark panel. In light mode your color is used as given; if it is hard to see on the panel (< 3:1) or the text on it cannot reach 4.5:1, `getTheme().warnings` says so.
- Selection outlines and focus rings use `--mc-accent-outline` / `--mc-secondary-outline`: your color, darkened (light) or lifted (dark) only as far as needed to reach 3:1 on the panel, so a yellow or white primary still shows what is selected. A 1px halo in the panel color (`--mc-outline-halo`) sits inside the outline, so the ring stays visible on light and dark email content alike.
- `getTheme().input` is the theme input as you gave it (a plain object). `setTheme(getTheme())` is a no-op, also after the resolved theme went through `JSON.stringify` / `structuredClone` / `postMessage`, so a saved `getTheme()` can be restored without derived colors turning into inputs.
- **Precedence:** explicit keys (`background`, `panel`, `border`, `text`, `muted`, `accentContrast`, `accentSoft`) > brand-derived values > the light/dark preset.
- **`accent` stays as an alias of `brand.primary`**: whichever you set in the later `setTheme` call wins. If one object contains both, `brand.primary` wins regardless of key order. Once a `brand` color is set, `accent` is adapted to the mode like `brand.primary`.
- **`accent` without `brand` is backward compatible**: it is written verbatim to `--mc-accent` in both modes, as before, so any CSS color keeps working (`steelblue`, `oklch(60% 0.2 250)`, `var(--brand)`, `color-mix(...)`, `#rrggbbaa` with its alpha). For the formats below its `accentContrast` (AA) and hover/active/focus tokens are also computed (ignoring alpha). For other formats those derived tokens are skipped (the stylesheet's `color-mix()` fallbacks apply) and `getTheme().warnings` contains `accentNotDerived`. Values that are not a safe CSS color (containing `;`, `{`, `}`, `<`, `>`, a backslash or control characters, or rejected by `CSS.supports('color', v)` in the browser) are ignored and the previous value is kept; `deriveTheme` reports them as `invalidColor`. An unparseable `accent` is not used once `brand` colors are set (also `invalidColor`).
- **Accepted formats** for `brand.*` (and for deriving tokens from `accent`): `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` (alpha is ignored by the derivation; `brand.*` are written as opaque `#rrggbb`), `rgb()/rgba()`, `hsl()/hsla()` (comma or space syntax) and basic color names (`red`, `navy`, `coral`, ...). An invalid `brand.*` value is **ignored and the previous value is kept**; nothing throws. The other keys (`background`, `panel`, ...) are passed through as CSS and may still be any CSS color.
- `setTheme({ key: undefined })` removes a key, including `mode` (`{ mode: undefined }` goes back to the light preset). Do not pass `getTheme()` back into `setTheme`: it contains all three resolved brand colors and would switch brand mode on.
- The brand API (`brand`, `getBrandPalette()`, the extra `getTheme()` fields and the helpers below) is **experimental** (`@experimental` in the typings) and may change with issue #4.

Pure helpers are exported for hosts and tests: `deriveTheme(input)`, `mergeThemeInput(prev, patch)`, `checkContrast(fg, bg)` (WCAG ratio plus `aa`/`aaLarge`/`aaa` flags), `parseColor`, `normalizeColor`.

The demo has a **Brand** popover (presets Indigo / Green / Coral / Mono, three pickers, contrast warnings) and accepts `?primary=%234f46e5&secondary=%230ea5e9&normal=%23475467` (`?accent=` is an alias of `primary`; invalid values are ignored). `?brand=0` shows the look without brand colors until one is picked.

> The theme styles the **editor UI only**. Colors of the email itself (backgrounds, text, buttons) live in the design JSON and are never affected, so dark mode does not change the exported email.

## Internationalization

English (`en`) and Japanese (`ja`) are built in. The locale is `options.locale`, or detected from `navigator.language`, falling back to `en`. Regional codes (`ja-JP`) resolve to their base language. Any key a dictionary lacks falls back to English, and an unknown key never throws.

```ts
import { createEditor, locales } from 'mailcraft';
import type { Messages } from 'mailcraft';

const fr: Partial<Messages> = { undo: 'Annuler', redo: 'Rétablir', blockText: 'Texte' };
const editor = createEditor(el, {
  locale: 'fr',
  messages: { fr, en: { preview: 'Look' } },   // add a language and/or override built-in strings
});
editor.setLocale('ja');
Object.keys(locales);                           // ['en', 'ja']
```

Dictionaries cover toolbar titles, palette and tab labels, panel sections and fields, empty states, prompts and the default texts of newly created blocks. Use `createSampleDesign('ja')` for Japanese sample copy. The content you write inside emails is never translated.

The editor's container needs an explicit height (e.g. `style="height: 100vh"`).
The editor needs a DOM (browser, or jsdom in tests). Both ESM (`import`) and CommonJS (`require`) entry points are provided, with TypeScript types.

### Server side (Node, no DOM needed)

```js
import { auditDesign, renderHtml, renderPlainText, validateDesign } from 'mailcraft/core';   // or require('mailcraft/core')

const { errors, design } = validateDesign(storedJson);       // never throws; `design` is always the repaired one (TypeScript: `design!`)
const html = renderHtml(design);                             // the same as the editor's exportHtml()
const text = renderPlainText(design);
const issues = auditDesign(design, { subject, locale: 'ja' });
```

`mailcraft/core` is everything that works without a screen, for servers, batch jobs and workers: exporting, checking and
repairing a stored design, the pre-send checks, and the list of usable blocks. It uses no DOM and no Node built-ins, and
loading it registers nothing.

- **Same mail as the editor:** pass the settings you give the editor (`blocks`, `displayConditions`, `mergeTagSyntax`, `fontHosts`) to `renderHtml` and `renderPlainText`. `auditDesign` takes `blocks`, `mergeTags`, `mergeTagSyntax` and `specialLinks` the same way, and the display conditions as `renderOptions: { displayConditions }`.
- **Custom blocks:** `defineBlocks` is in this entry too. A block you did not pass is left out of the mail, stays in the design, and is named by `auditDesign`.
- **Block list:** `getBlockList({ blocks, locale: 'ja' })` returns `{ type, name, custom }` for every usable block, in the order of the editor's palette.
- **Only what you use:** the editor and the starter templates are never in it, and neither are the blocks of `mailcraft/blocks` that an app built with a bundler does not import.
- **What it promises** is in [docs/requirements/headless-core.md](docs/requirements/headless-core.md), which runs as tests. Node is tested as it is; for Cloudflare Workers, Deno and Bun the tests only make sure that no Node built-in is used.

The same functions are also in `mailcraft`, which brings the editor with it.

### Plain-text version (multipart)

`renderPlainText(design, options)` returns a `text/plain` alternative for `multipart/alternative` emails (no DOM needed):

```js
import { renderHtml, renderPlainText } from 'mailcraft';
const html = renderHtml(design);
const text = renderPlainText(design, { width: 78, links: 'inline' });
// e.g. nodemailer: transporter.sendMail({ html, text, ... })
```

Rows and columns are linearized; headings are underlined (`===` / `---`); rich text and Custom HTML are sanitized first,
then paragraphs, lists (`- ` / `1. `, continuation lines indented), quotes (`> `), table rows (`A | B`) and `<br>` are kept; links become
`text (url)` (or footnotes `text [1]`); buttons become `[Label] url`; images their `[alt]`; `{{merge_tags}}` pass through.
Lines are wrapped at `width` display columns (CJK = 2, Japanese is broken between characters but never before `、。」`
or small kana) and URLs / merge tags are never split.

| option | default | |
| --- | --- | --- |
| `width` | `78` | wrap column; `0` disables wrapping |
| `links` | `'inline'` | `'inline'` = `text (url)`, `'footnotes'` = `text [1]` + numbered list at the end |
| `headings` | `'underline'` | `'underline'`, `'uppercase'` or `'plain'` |
| `includePreheader` | `false` | put the preheader at the top |
| `newline` | `'\n'` | or `'\r\n'` (a bare CR in the content is normalized either way) |
| `mergeTagSyntax` | — | as in `renderHtml`: with custom delimiters (`{ open, close }`), those tags stay whole when a line is wrapped or a plugin text is cut to its `maxLength` (the editor passes its own) |

Content hidden in the HTML version (`display:none`, `opacity:0`, `max-height:0`, e.g. preheader padding or
"mobile only" duplicates) and invisible filler characters (`&zwnj;`, `&#847;`, soft hyphens) are left out. List items
keep their bullet / number (`<ol start>` / `type` are honored) even when they contain paragraphs, and table cells stay on
one line. Conversion is designed to stay roughly linear in the input size (patterns are anchored or evaluated per
declaration, with perf tests for the known worst cases; grapheme segmentation only for tokens that contain combining
characters, emoji or flags), and the sanitizer bounds the input first, so large designs are practical to convert on a
server.

### Export options

`renderHtml(design, options)`. `editor.exportHtml(options)` passes the object through at runtime, but its TypeScript type
currently only lists `title` / `trustedHtml`; from TypeScript use `renderHtml(editor.getDesign(), options)` for the full
`RenderOptions` type:

| option | default | |
| --- | --- | --- |
| `title` | `''` | `<title>` and the `aria-label` of the email wrapper (use the subject line) |
| `lang` | `design.body.lang`, else `'en'` | `<html lang>` and the wrapper `lang` (BCP 47; invalid values fall back) |
| `dir` | `design.body.dir`, else `'ltr'` | `'ltr'`, `'rtl'` or `'auto'` |
| `preheader` | `design.body.preheader` | hidden inbox preview text (escaped) |
| `colorScheme` | `'auto'` | `color-scheme` meta: `'auto'` = `'light dark'` if `body.dark` has a background color, else `'light'`; or `'light'`, `'light dark'`, `'light only'`. With `'light'` / `'light only'` no dark overrides are emitted |
| `minify` | `false` | drop the renderer's own newlines / indentation (user content untouched) |
| `headHtml` | none | extra markup appended to `<head>` verbatim (ESP tags). **Trusted input only, not sanitized** (for web fonts prefer `body.styles.fonts`, which is validated) |
| `fontHosts` | `['fonts.googleapis.com']` | hosts the web fonts of `body.styles.fonts` may be loaded from (https, exact host names); `[]` drops every web-font `<link>` |
| `trustedHtml` | `false` | emit Custom HTML blocks verbatim (see Security notes) |
| `mergeTagSyntax` | — | the editor's merge-tag syntax; with custom delimiters (`{ open, close }`) long-run wrapping keeps those tags whole. The editor's export / preview and the embed SDK pass it; pass it yourself when you call `renderHtml` with custom delimiters |

`renderHtmlWithReport(design, options)` returns `{ html, bytes, warnings }`; `warnings` contains `{ code: 'gmail-clip' }`
when the HTML is larger than `GMAIL_CLIP_BYTES` (102KB), above which Gmail clips the message.

### Dark mode

Designs may carry optional dark-mode colors: `body.dark.{backgroundColor, contentBackgroundColor, color}`,
`row.dark.backgroundColor`, `text.dark.color`, `heading.dark.color`, `button.dark.{backgroundColor, color}`,
`divider.dark.color`.

- **When they apply.** Dark support is declared (`color-scheme: light dark`) when `body.dark` has a background color, or
  when you pass `colorScheme: 'light dark'`. Otherwise (`'light'`, `'light only'`, or `'auto'` without a dark body
  background) the output declares `color-scheme: light` and **no dark overrides are emitted** (row / block dark colors are
  ignored), so the email keeps its designed colors.
- **How.** `!important` overrides in `@media (prefers-color-scheme: dark)` (Apple Mail, iOS Mail, Outlook for Mac / iOS /
  Android, ...), plus `[data-ogsc]` / `[data-ogsb]` rules aimed at Outlook.com / the new Outlook. The `data-ogsc` /
  `data-ogsb` attributes are **undocumented Outlook.com behavior and not verified** by this project; treat that part as
  best effort. Gmail does not support `prefers-color-scheme` and applies its own color inversion.
- **Uncolored text.** When dark support is declared, clients switch their default text / link colors to light ones. The
  exporter therefore pins the light defaults (`color:#000000` on the wrapper, `#0000ee` for links), so text without a
  color (e.g. in Custom HTML) stays readable on light backgrounds. In dark mode the exporter computes the painted
  background (dark colors composited over the page, as a client paints them): where the content area is actually dark
  (relative luminance < 0.18), uncolored text becomes `#ffffff` (or `body.dark.color`) and uncolored links `#8ab4f8`.
  A row on the other side (a light row in dark content, a dark row in a light card) gets its own defaults, so a light
  card or row stays black-on-light. Links with their own inline color keep it. These defaults are emitted only where
  something inherits them, as each block type declares (`inheritsColor` in its definition): text defaults for Custom
  HTML and image alt text (what Outlook / Gmail show while images are blocked), link defaults for Custom HTML, linked
  images with alt text and rich-text links without an inline color after sanitizing (`var()` / `currentColor` are
  dropped, so such links count as uncolored). Text / heading / button / divider / spacer carry their own colors. So the
  output only changes for designs that have a dark background somewhere in dark mode (body or a row, incl. a forced
  `colorScheme: 'light dark'`) **and** such content there. The `dark-html-uncolored` check uses the same computation and reports
  Custom HTML whose inherited color has less than 4.5:1 (e.g. a too-dark `body.dark.color`).
- **Text and headings with only a light-mode color.**
  - When dark mode darkens the background behind a text or heading block, the light-mode color can fall under WCAG AA
    there (4.5:1, or 3:1 for large text). If the block has no `dark.color`, the exporter then emits the dark default of
    that background: `body.dark.color`, else `#ffffff`. It does this only when the default reads better.
  - Example: `#1f2937` on a `#161a22` dark content area was about 1.2:1 and unreadable. It now becomes white in dark mode.
  - An own `dark.color` always wins. Light mode and `colorScheme: 'light'` are unchanged.
  - The pre-send check (`dark-contrast-low`) judges the color that is actually exported, so it reports only what is
    still hard to read.
  - Found by the render matrix (#107).
- **Limits.** `text.dark.color` / `heading.dark.color` set the color of the block element only. Elements inside rich text
  that have their own inline color (`<a style="color:…">`, `<span style="color:…">`, e.g. an "Unsubscribe" link) keep
  their light-mode color in dark mode. The VML button (Outlook for Windows) has no dark colors. The editor UI does not
  edit these fields yet (set them in the design JSON). `editor.exportHtml()`'s TypeScript type still lists only
  `title` / `trustedHtml` (other options pass through at runtime).

### Plain `<script>` tag (UMD)

Copy `node_modules/mailcraft/dist/mailcraft.umd.cjs` and `mailcraft.css` to your static assets (rename the script to `.js` if your server does not serve `.cjs` as JavaScript):

```html
<link rel="stylesheet" href="mailcraft.css">
<div id="editor" style="height: 100vh"></div>
<script src="mailcraft.umd.js"></script>
<script>
  const editor = Mailcraft.createEditor(document.getElementById('editor'));
</script>
```

### Unlayer-style embed SDK (`mailcraft.init`)

An adapter over `createEditor` with an API that feels familiar to Unlayer users: `mailcraft.init({ id, displayMode, appearance, locale })`, `loadDesign`, `saveDesign(cb)`, `exportHtml(cb)` (also promise-based), `addEventListener('editor:ready' | 'design:loaded' | 'design:updated')` (debounced; `{ type, design }` with Unlayer's `type` names), `registerCallback('image', (file, done) => ...)`, `setAppearance`, `setLocale`, `setOptions` (status bar, dictionaries, image limit, debounce, without re-creating), `showPreview`, `undo` / `redo`. Optional `isolation: 'iframe'` runs the editor in an iframe (same or another origin) over a versioned, origin-checked postMessage protocol (only a frame on a *separate origin* is a security boundary; srcdoc / same-origin frames isolate CSS only). Errors are `MailcraftError` with a stable `code`. In the UMD build the global is available as both `Mailcraft` and `mailcraft`.

```html
<script src="mailcraft.umd.js"></script>
<script>
  const editor = mailcraft.init({ id: 'editor-container', displayMode: 'email', locale: 'ja' });
  editor.addEventListener('design:updated', ({ design }) => save(design));
  editor.exportHtml((data) => send(data.html));
</script>
```

Guide (Japanese, with diagrams, the protocol and an Unlayer migration table): [docs/EMBEDDING.md](docs/EMBEDDING.md). Demo: `examples/embed.html`.

### React (`mailcraft/react`)

The counterpart of Unlayer's `react-email-editor`. `react` / `react-dom` (>= 18) are optional peer dependencies; apps that do not import `mailcraft/react` ship nothing of it, and the React entry imports the core from `mailcraft` instead of bundling a copy (~2.5 KB gzip).

```tsx
import { useRef } from 'react';
import { MailcraftEditor, type MailcraftEditorApi } from 'mailcraft/react';
import 'mailcraft/style.css';

export function Newsletter({ initial, onSave }: { initial: Design; onSave: (d: Design) => void }) {
  const editor = useRef<MailcraftEditorApi>(null);
  return (
    <>
      <button onClick={() => editor.current?.exportHtml(({ html }) => send(html))}>Export</button>
      <MailcraftEditor ref={editor} design={initial} onChange={onSave} locale="ja" style={{ height: '80vh' }} />
    </>
  );
}
```

- **Props:** `design`, `mode` (`'inline'` default | `'iframe'` with `frameUrl` / `scriptUrl`), `locale`, `theme`, `appearance`, `layout`, `messages`, `statusBar`, `maxImageBytes`, `imageUploader`, `mergeTags` / `mergeTagSyntax`, `media` (Media Library adapter), `onSelectImage` (your own image picker), `sections` (saved sections adapter), `blocks` (custom blocks from `defineBlocks`, inline mode only; a new registry with the same types / versions / trust does not recreate the editor, see docs/PLUGINS.md), `templates` / `patterns` (template gallery, inserter patterns), `imageEditor`, `fontHosts` (web-font hosts), `specialLinks`, `styleVariations`, `updateDebounceMs`, `onReady` (alias `onLoad`), `onChange(design, type)`, `onAudit(result)` (+ `auditOptions`), `onHistoryChange`, `onLayoutChange`, `onError`, `style`, `className`, `minHeight` (default 500).
- **Ref** (`MailcraftEditorApi`): the embed SDK methods — `exportHtml` (promise or Unlayer callback), `saveDesign` / `getDesign`, `loadDesign`, `renderHtml(opts)` (all render options), `audit`, `undo` / `redo`, `getHistory` / `goToHistory`, `setLocale` / `setTheme` / `setAppearance` / `setLayout` / `getLayout`, `setOptions`, `setMergeTags`, `openTemplateGallery` (with the `templates` prop), `showPreview` / `hidePreview`, `registerCallback('image', …)`, and `editor` (the SDK instance). Calls made before the editor is ready wait for it (also across StrictMode's simulated unmount and re-creations); calls after a real unmount reject with `MailcraftError('destroyed')`.
- **Hook:** `const { containerRef, api, ready } = useMailcraft(options)` when you render the container yourself.
- **Design: prefer uncontrolled.** `design` is applied at mount; later the prop is loaded only when it differs from what the editor last reported through `onChange` (so feeding `onChange` back into state does not reload). Each real reload goes through `loadDesign` and resets undo history; a dev warning is logged if the prop keeps changing (more than 5 reloads in 1 s).
- **Prop changes:** applied in place (same editor; design, selection and undo history stay): `locale` / `theme` / `appearance` / `layout` / `mergeTags` + `mergeTagSyntax` (SDK setters) and `statusBar` / `messages` / `maxImageBytes` / `updateDebounceMs` (`setOptions`). Callbacks are always the latest. Only these **recreate** the editor: `mode`, `frameUrl` / `scriptUrl` / `styleUrl` / `frameOrigin` / `iframeAttributes` (iframe mode), the ids of `templates` / `patterns` (both are read at creation: to apply new content under the same id, change the id or remount, e.g. with a React `key`), `imageEditor`, `fontHosts`, `specialLinks` and `styleVariations` (compared by value, so a new array with the same entries does not recreate), adding / removing the `media` / `sections` adapter or one of its optional methods (a new adapter object per render does **not** recreate: calls always go to the latest one), and a live prop set back to `undefined` (the setters merge, so its default needs a new editor). A re-creation **keeps the work**: the current design is captured first (a pending debounced `onChange` is delivered), and the new editor starts from it; only the undo history starts over. The capture is a `saveDesign` call (an iframe round-trip) with a timeout of 2 s (or `timeoutMs` if smaller). If the frame does not answer in time, the new editor starts from the last design reported through `onChange`: every edit since that `onChange` is lost (continuous editing keeps postponing the debounced `onChange`, so this is not bounded by `updateDebounceMs`), and `onError` receives `MailcraftError` with code `'recreate-save-timeout'` (also on unmount, then up to 2 s after it). Inline mode answers synchronously, so this only concerns `mode="iframe"`. `timeoutMs` / `readyTimeoutMs` are read at creation.
- **StrictMode / SSR / Next.js:** each mount creates and its cleanup destroys its own instance (StrictMode's double mount leaves one editor). Nothing touches `window` at import or during render; on the server the component renders its empty container (`npm run check:react-ssr` checks the built ESM + CJS in plain Node). The built files start with `'use client'` for the App Router.
- **Example:** `examples/react` (Vite + React, `npm run build:examples`). Migration table from `react-email-editor`: [docs/EMBEDDING.md §5](docs/EMBEDDING.md#5-unlayer-からの移行).

## Pre-send checklist (audit)

In the editor the checks run live: a badge in the bottom-right corner of the canvas shows the error / warning count and opens the **Checks** tab of the preview, where each issue (grouped by severity, with a "how to fix" hint) jumps to its row or block. The preview also has a **Plain text** tab (`renderPlainText`, line width 60 / 72 / 78 / no wrapping, copy button).

```ts
const editor = createEditor(el, {
  audit: { subject: () => subjectInput.value, disable: { 'unsubscribe-missing': true } }, // or `false` to hide badge + tab
  specialLinks: [{ label: 'Unsubscribe', url: '{{unsubscribe_url}}', required: true }], // also checked (link-required-missing)
  onAudit: (issues) => { sendButton.disabled = issues.some((i) => i.severity === 'error'); }, // after each (debounced) run
});
const issues = editor.audit();                 // run now (sync), editor locale + the options above
const forSend = editor.audit({ subject: 'Autumn sale' }); // per-call overrides
// embed SDK: const { issues, counts } = await mailcraft.audit({ subject: 'Autumn sale' });
```

Messages are plain text that can contain user content: render them with `textContent`, never `innerHTML`. `onAudit` is first called right after `createEditor` returns; a function `subject` is re-read every second. Severity colors come from the theme variables `--mc-danger` / `--mc-warning` / `--mc-success` (plus `-ink`, `-soft`, `-line`, `-contrast`), derived per theme for WCAG AA contrast.


`auditDesign(design, options)` returns a list of issues to fix before sending (DOM-free, works in Node):

```ts
import { auditDesign, countAuditIssues } from 'mailcraft';

const issues = auditDesign(editor.getDesign(), { locale: 'ja', subject: 'Autumn sale' });
// [{ severity: 'warning', code: 'image-alt-missing', path: 'rows[1].columns[0].blocks[0]',
//    rowId, columnId, blockId, params: {}, message: '画像に代替テキスト(alt)がありません…' }, ...]
countAuditIssues(issues); // { error: 1, warning: 3, info: 2 }
```

| code | severity | check |
| --- | --- | --- |
| `empty-design` | error | no blocks |
| `subject-missing` / `subject-long` | warning / info | only when `subject` (or `renderOptions.title`) is passed; > 60 characters |
| `preheader-missing` / `preheader-long` | warning / info | empty; > 140 characters |
| `size-gmail-clip` / `size-near-clip` | error / warning | exported HTML > 102KB (Gmail clips) / > 80KB. Loaded plugin blocks (`blocks`, or `renderOptions.blocks`) are rendered and counted like on export; plugin blocks without a definition are left out, as on export |
| `unsubscribe-missing` | warning | no link whose URL or text looks like an unsubscribe link (`{{unsubscribe_url}}`, `*\|UNSUB\|*`, "Unsubscribe", "配信停止", ...). In a URL, "preferences" / "subscription" count only as a preference-center path (`/preferences`, `/email-preferences`, `/manage-subscription`), not e.g. `/subscription-box` |
| `link-required-missing` | warning | a `required` special link (`specialLinks`, [Special links](#special-links)) that no link in the email points to (`params.label`, `params.url`) |
| `all-images` | warning | images but fewer than 50 visible characters |
| `image-src-missing` | error | invalid / missing `src` (the image is dropped from the export) |
| `image-alt-missing` / `image-link-alt-missing` | info / error | no `alt`: fine for a purely decorative image (`alt=""`), but a linked image then has no accessible name |
| `image-alt-filename` | warning | `alt` that does not describe the image: a file name (`hero.png`), a camera / screenshot name as the whole text (`IMG_1234`, `DSC0012`, `Screenshot 2024-01-02`; not "Img 2 of our store"), a generic word ("image", "画像") or the image's own file name when it looks like one (has `-`, `_` or a digit: `banner-autumn`; "Map" on `map.png` is fine) |
| `image-data-url` / `image-too-large` | warning | base64 image (Gmail / Outlook.com do not show it) / embedded image > 50KB |
| `image-insecure` / `link-insecure` | warning / info | `http://` image / link |
| `image-not-loaded` | warning | the editor's browser could not load the image (404, a web page URL such as a Wikipedia article instead of the image file, not public). Only with `unloadedImages` (the editor passes the URLs its canvas failed to load); `auditDesign` never fetches anything |
| `link-empty` / `button-link-missing` | warning / error | link or button without a destination (`''`, `#`, or a URL the sanitizer removed, e.g. `javascript:`; the original href is in `params.href`) |
| `link-unsupported` | warning (error on buttons) | href is a merge tag the exporter does not keep (`[unsubscribe]`, `{% x %}`, `$x$`, or a tag followed by text that could form a scheme / host: `{{x}}javascript:`, `{{x}}//host`), removed on export: use a full URL or a `{{x}}` / `{{{x}}}` / `*\|X\|*` / `%%x%%`-led URL. Also any dropped href that contains a merge tag. `params.reason` (`scheme` / `host` / `chars` / `helpers-unbalanced` / `helpers-too-many` / `unsupported`) and the message say why |
| `merge-tag-unknown` | warning | a simple tag in `mergeTagSyntax` (`{{frist_name}}`) that is not in `mergeTags` (only when a list is given; helpers / conditionals such as `{{#if x}}` are left alone). `fix` suggests the closest known tag |
| `merge-tag-unbalanced` | warning | a delimiter without its partner (`{{first_name}`, `first_name}}`, `*\|FNAME`) in a text, URL, alt, preheader or the subject. `fix` completes the tag when the name is clear |
| `link-placeholder` | warning | link still points to `example.com` / `.net` / `.org` (the default button link), whatever the label |
| `link-text-generic` | info | "click here", "read more", "こちら", "詳しくは", "詳細", "もっと見る", "続きを読む", ...; trailing punctuation, ellipses and arrows are ignored ("こちら。", "続きを読む…", "Read more →", "詳細 ▶︎") |
| `heading-skip` | info | a heading level that goes up by more than one from the previous heading in reading order (H1 → H3); going back down is fine, and the first heading may be any level |
| `tap-target-small` | info | the exported button is under 40px tall (font size × 1.2 + vertical padding). 44px is recommended (Apple HIG, WCAG 2.5.5); the check starts at 40 so the default button (43px) passes. `AUDIT_LIMITS.minTapTarget` |
| `text-empty` / `default-text` | warning | empty heading / text / button label, or placeholder text left in (a fixed en / ja list of current and older defaults, Lorem ipsum, plus `options.placeholders`) |
| `contrast-low` | warning (error < 2:1) | WCAG 2.x contrast of text / heading / button label against its background (4.5:1, 3:1 for large text) |
| `font-small` | info (warning < 12px) | font size < 14px |
| `dark-contrast-low` | warning | dark mode on: low contrast with the dark-mode colors |
| `dark-html-uncolored` | warning | dark mode on: Custom HTML without its own color has low contrast (< 4.5:1) in dark mode (inherited `#000000`, `#ffffff` or `body.dark.color` on the row's dark background) |
| `dark-html-own-bg` | warning | dark mode on: Custom HTML without its own text color paints its own background (`bgcolor`, `background(-color)` in a `style` attribute) behind text that the dark-mode text color is unreadable on, e.g. a white card whose text turns white. Elements without text and divider / spacer fills (`height` ≤ 4px) are skipped. Reports the worst background |
| `dark-ignored` | info | dark-mode colors that are not used (no dark body background, or `colorScheme: 'light'`) |

Options: `locale` (`'en'` / `'ja'`), `messages` (override templates by code, `{param}` placeholders), `subject`,
`renderOptions` (the options you export with; size and dark-mode checks use them), `disable` (e.g.
`{ 'unsubscribe-missing': true }` for transactional email), `placeholders` (your own sample texts), `unloadedImages` (image URLs that failed to load in your UI; the editor passes its own), `mergeTags` /
`mergeTagSyntax` (the editor passes its own). Merge-tag issues carry `fix: { field, find, replace }`: the editor's Checks tab
shows a "Change to {{first_name}}" button that applies it as one undo step. Issues are in
document order, email-level issues first; `path` / `rowId` / `columnId` / `blockId` point at the element. Checks are
heuristics: text colors inside rich text (`<span style="color">`) and remote image sizes are not checked.

**`message` and `params` are plain text** and can contain user content verbatim (link text, URLs, `<`): show them with
`textContent` (or escape them), never with `innerHTML`. String params are cut to 200 characters.
Contrast uses the same color parser and WCAG formula as the editor's `checkContrast` (`src/core/color.ts`).

## Custom blocks (plugins)

Add your own block types, like WordPress's `registerBlockType` or Unlayer's `registerTool` (Phase 3, stage 1). Full guide with diagrams: [docs/PLUGINS.md](docs/PLUGINS.md); a complete example: [examples/plugins/acme-product-card.ts](examples/plugins/acme-product-card.ts) (also loaded in the demo; `?plugins=0` turns it off).

```ts
import { createEditor, defineBlocks, renderHtml, type CustomBlockDefinition } from 'mailcraft';

const notice: CustomBlockDefinition<{ text: string; tone: string }> = {
  type: 'acme/notice',                                   // namespaced: vendor/name
  title: { en: 'Notice', ja: 'お知らせ' },
  icon: 'info',                                          // a built-in icon name, or allow-listed 24x24 SVG shapes
  attributes: { text: { type: 'string', default: 'Heads up!' }, tone: { type: 'enum', options: ['info', 'warn'], default: 'info' } },
  panel: [{ id: 'content', title: { en: 'Content', ja: '内容' }, fields: [
    { kind: 'textarea', key: 'text', label: { en: 'Text', ja: '本文' } },
    { kind: 'select', key: 'tone', label: { en: 'Tone', ja: '種類' }, options: [['info', { en: 'Info', ja: '情報' }], ['warn', { en: 'Warning', ja: '注意' }]] },
  ] }],
  render: (a, ctx) => ctx.box({ backgroundColor: a.tone === 'warn' ? '#fff4e5' : '#eef4ff', padding: 16, borderRadius: 6 }, ctx.html`<p style="margin:0">${a.text}</p>`),
  plainText: (a, ctx) => ctx.line(a.text),
};

const blocks = defineBlocks([notice]);   // validated, frozen; per editor / per render (no global registration)
createEditor(el, { blocks });            // palette, "+", "/", ⌘K command palette, list view, properties panel, canvas
renderHtml(design, { blocks });          // same output on the server; also renderPlainText / auditDesign
```

- **Safe by default**: attrs are normalized from `attributes` before `render`; `render` builds markup only with `ctx.html` (values escaped) and helpers (`button`, `image`, `box`, `mso` / `notMso`, `url`, `color`, ...), and the result is sanitized like the Custom HTML block. Outlook / VML / dark-mode markup comes from the helpers, never from raw strings. Only the host can skip sanitizing a type: `defineBlocks(defs, { trustedBlocks: ['acme/notice'] })`.
- **Repeatable lists**: a `list` attribute (`item` values, `min` / `max`) with a `list` panel field: one card per item, add / remove within the bounds, reorder by buttons, keyboard (arrow keys / Home / End on the grip, Alt+Up / Alt+Down in a card) or dragging the grip (mouse, touch, pen; Escape cancels). Each add / remove / move is one undo step, focus stays on the moved item, and the result is announced (en / ja). See [docs/PLUGINS.md](docs/PLUGINS.md#繰り返しの一覧list).

  ![A list field in the properties panel](docs/images/plugins/list-field.png)
- **Versioned**: `version` + `migrate(attrs, from)` upgrade older saved attrs.
- **Derived values**: `derive(attrs, { key, previous })` fills in other attrs when one is edited in the panel (the video block fills a YouTube thumbnail), in the same undo step, with the filled-in fields announced. Only declared attrs other than the edited one are taken; it runs on every keystroke, so keep it cheap. A value the normalizer reports an error for (an unsafe URL, a wrong type, out of range, too long) is dropped rather than replaced by the default; trimming, list item key order and filling a list to `min` are kept. It is never called on load, pasting a block, undo, list items or API changes.
- **Merge tags**: `text` / `url` / `textarea` panel fields get the same merge-tag `{ }` button as the built-in fields when the editor has `mergeTags` (opt out per field with `mergeTags: false`). A `string` attribute's `maxLength` is kept in the panel too (a counter near it, `aria-describedby`): text typed, pasted or committed past it is cut before a merge tag and between characters, never inside one, and a tag that does not fit is not inserted; a value over `maxLength` from the API / `loadDesign` is cut the same way on export (custom `mergeTagSyntax` included; the same tag scanner as the long-run wrapping).
- **Never lost**: a `vendor/name` block whose plugin is not loaded is kept: its `attrs` and other top-level keys as JSON, a valid `v`, with `id` / `padding` validated like any block (placeholder in the editor, left out of the export with a `block-unknown` audit warning).
- **Embed**: `mailcraft.init({ blocks })` (inline), or `startFrame({ blocks })` in the frame page for `isolation: 'iframe'`.
- `getDesignJsonSchema(blocks)` / `getBlockTypes(blocks)` include the registered types (`designJsonSchema` stays built-in only).

### First-party blocks (`mailcraft/blocks`)

Blocks built only with the public custom-block API, in a separate, side-effect-free entry. Nothing is registered
globally, and the main / render-only bundles do not grow.

```ts
import { listBlock, menuBlock, socialBlock, tableBlock, videoBlock } from 'mailcraft/blocks';
const blocks = defineBlocks([listBlock, tableBlock, menuBlock, socialBlock, videoBlock]);   // createEditor(el, { blocks }) / renderHtml(design, { blocks })
```

- **`mailcraft/list`**: a bullet or numbered list (up to 50 items) whose marks can have their own color.
  - Options: bullets or numbers, mark color (empty means the text color), font size, spacing. Items are plain text (merge tags included); an empty item is hidden and does not leave a gap in the numbers.
  - Only the mark is colored: the text keeps the email's color, also in dark mode and in Outlook.
  - The audit warns about a mark color that is hard to see on the light or dark background, and about a list without items.
  - `createListBlock({ items: LIST_TEXT.ja })` sets the items of a new block (e.g. for a Japanese editor).
- **`mailcraft/table`**: a data table of plain texts (up to 6 columns and 50 rows), e.g. prices or dates.
  - Options: header row with its own colors, line color, font size, space in the cells. Cells are plain text (merge tags included); a row without any text is left out.
  - It stays a table on phones: the columns shrink and the texts wrap, with no media queries. Screen readers get real column headers.
  - What is stored past the limits is not in the email but stays in the design. The audit says so; `createTableBlock({ overLimitNotice: false })` turns only that notice off. It also warns about hard-to-read header colors and an empty table.
  - `createTableBlock({ cells: TABLE_TEXT.ja })` sets the cells of a new block.
- **`mailcraft/menu`**: a row of navigation links (up to 12).
  - Options: separator, alignment, size, spacing, bold, uppercase, underline, and optional link / separator colors (empty means the email's defaults, kept readable in dark mode).
  - It wraps between whole items on narrow screens, with no media queries.
  - The audit warns about items without a link.
  - The links are a repeatable list in the panel: add, remove, and reorder by buttons, keyboard or drag (one undo step each). A link with empty text is hidden. Menus saved with the earlier six fixed slots (v1) are migrated to the list when loaded.
- **`mailcraft/social`**: links to social profiles (up to 12): X, Facebook, Instagram, LinkedIn, YouTube, TikTok, LINE, Pinterest, Threads, Email, Website.
  - **Default: text buttons.** Each item is a colored pill with the service name, or the item's own text (for example "LINE 公式"), so it works in every client and screen readers read the name.
    - Outlook gets table cells, with no VML. Other clients get inline blocks that wrap as whole items on narrow screens.
    - The brand fills have AA contrast with their white text. There are also black and white variants, three shapes (round, rounded, square), a height (24–48px), and spacing.
  - **Icons, only from the host.** mailcraft ships **no logos**. To show icons, serve image files you are licensed to use and pass their folder:

    ```ts
    import { createSocialBlock } from 'mailcraft/blocks';
    const blocks = defineBlocks([createSocialBlock({ iconBaseUrl: 'https://cdn.example.com/social' })]); // the same in renderHtml
    ```

    - The file names are fixed: `<service>.png` (brand colors), `<service>-black.png` and `<service>-white.png`, where `<service>` is one of `x facebook instagram linkedin youtube tiktok line pinterest threads email website`.
    - Use square images at twice the display size (64×64 for the default 32px). Missing files show as broken images, so provide every service you offer.
    - The URL must be plain `https:` (no query, fragment, credentials or merge tags). Otherwise the block falls back to text buttons.
    - Only the fixed file names are appended, so nothing from the design reaches the image URL.
    - Each icon has the service name (or the item's text) as its `alt`, and explicit `width` / `height`.
  - **The design JSON is the same in both modes.** The host picks text or icons per editor and per render. Pass the same block definition to `renderHtml` on the server.
  - **The audit warns about:**
    - items without a link;
    - an Email item whose link does not start with `mailto:` (a merge tag alone is allowed);
    - an empty block;
    - black icons on a dark-mode background;
    - white icons on a light row / content background (3:1).

    Item URLs count for required [special links](#special-links).
- **`mailcraft/video`**: a video teaser. Email cannot play video, so this is a linked thumbnail with a play prompt under it.
  - **The prompt:** a button (`ctx.button`, Outlook-proof), a text link, or none. It can show the length (for example "▶ Watch the video (3:12)") and a title.
  - **No play mark over the image.** Drawing one needs a CSS background or VML, which plugin markup cannot use and Outlook would not show.
  - **The export uses only what is stored.**
    - Typing or pasting a YouTube link in the panel fills in YouTube's thumbnail, `https://i.ytimg.com/vi/<id>/hqdefault.jpg`, in the same undo step as the link. A thumbnail other than YouTube's own thumbnail for the previous link is kept; YouTube's thumbnail follows the link to another video and is cleared when the link is no longer YouTube.
    - Recipients then load the image from YouTube's image server (i.ytimg.com). You can rehost it, or use your own image instead.
    - For a YouTube link with no thumbnail (a design made elsewhere), the pre-send checks show the exact URL to paste.
    - `createVideoBlock({ youtubeThumbnails: false })` turns off both the fill-in and the hint.
  - **The thumbnail field is an image URL field** (`image: true`). Under the field it says when the URL is a web page or cannot be loaded, and it fixes full-width characters and a missing `https://`. When the YouTube page itself is pasted as the thumbnail, the checks name the image URL to use instead.
  - **Prompt text per language:** `createVideoBlock({ buttonText: VIDEO_BUTTON_TEXT.ja })` gives new blocks "▶ 動画を見る" (default "▶ Watch the video"). The text is stored in the block, so the export does not depend on the editor language.
  - **The audit warns about:**
    - a missing link or thumbnail;
    - missing or meaningless alt text ("image", "thumbnail", a file name such as `IMG_1234.jpg`, the same check as the image block);
    - an empty prompt.

    With no prompt, it also gives a hint when neither the alt text nor the title says the link opens a video.
  - **Limit:** the thumbnail is entered as a URL. Plugin panels cannot use the media library yet.

See [docs/PLUGINS.md](docs/PLUGINS.md).

## Starter templates

Eight ready-made, accessible designs (English and Japanese copy) to start from. They need no DOM and can be used on a
server too. They live in a separate entry, `mailcraft/templates`, so apps that only render or embed the editor do not
ship the template copy (`createSampleDesign()` stays in the main entry). Types resolve with every `moduleResolution`
(`bundler`, `node16` / `nodenext` from both ESM and CommonJS (`.d.cts` twins), and `node10` through `typesVersions`;
checked with `npm run check:types`, i.e. arethetypeswrong on the packed tarball):

```js
import { starterTemplates, createFromTemplate } from 'mailcraft/templates';

starterTemplates.map((t) => [t.id, t.name.en, t.category]);
// welcome, newsletter, product-launch, sale-coupon, event-invitation, order-receipt, password-reset, re-engagement
const design = createFromTemplate('order-receipt', { locale: 'ja', brand: 'Northwind' }); // fresh ids every call
editor.loadDesign(design);
```

| id | category | |
| --- | --- | --- |
| `welcome` | onboarding | greeting + three first steps |
| `newsletter` | newsletter | lead story, two articles side by side, short news |
| `product-launch` | promotion | dark hero with CTA, three highlights, offer panel (also `createSampleDesign()`) |
| `sale-coupon` | promotion | time-limited discount, coupon code, featured products |
| `event-invitation` | event | date / place / dress code, RSVP, agenda, calendar link |
| `order-receipt` | transactional | a line-item row, totals, shipping and payment (all merge tags) |
| `password-reset` | transactional | expiring link, plain-URL fallback, request details |
| `re-engagement` | retention | what is new, a gift, an easy opt-out |

- **No images**: nothing to host. Add your logo and photos in the editor (with `alt` text).
- **Links and personal data are `{{merge_tags}}`** (table below). Each template lists its tags in `mergeTags`; the
  same list is exported as `TEMPLATE_MERGE_TAGS` (meaning in en / ja and an example). Use your ESP's syntax if it
  differs (e.g. Mailchimp `*|FNAME|*`).
- **Order receipt line items**: merge tags cannot repeat, so the receipt has one line-item row
  (`{{item_name}}` / `{{item_details}}` / `{{item_price}}`). Wrap that row in your ESP's loop (for example
  `{% for item in order.items %}` ... `{% endfor %}` in Liquid) or duplicate it per item before sending.
- Every template has a preheader, a footer with the sender address and a preferences link, and an unsubscribe link
  (transactional ones: preferences only, `transactional: true`). Text is at least 14px, every text / button color has at
  least 4.5:1 contrast (3:1 for large text) in light and dark mode, and dark-mode colors are included.
- Colors are neutral slate plus one accent per template; change them in the editor like any other design.

Merge tags. Naming: `*_url` are absolute URLs without a trailing slash; `site_url` is your website or app (SaaS emails),
`shop_url` your online store (commerce emails), task links are named after the task. `company_*` is the sender,
`first_name` / `email` the recipient, `order_*` / `item_*` / `shipping_*` the order, `request_*` the security request.

| tag | meaning | example | used by |
| --- | --- | --- | --- |
| `{{company_name}}` | Sender / brand name | Northwind | all |
| `{{company_address}}` | Sender postal address (required by anti-spam laws) | 500 Market Street, San Francisco, CA 94105 | all |
| `{{preferences_url}}` | Email preferences page | https://northwind.test/preferences | all |
| `{{unsubscribe_url}}` | One-click unsubscribe link | https://northwind.test/unsubscribe/abc | welcome, newsletter, product-launch, sale-coupon, event-invitation, re-engagement |
| `{{first_name}}` | Recipient first name | Alex | welcome, product-launch, sale-coupon, event-invitation, order-receipt, password-reset, re-engagement |
| `{{email}}` | Recipient email address | alex@example.com | password-reset |
| `{{site_url}}` | Website / app base URL (no trailing slash) | https://northwind.test | newsletter, re-engagement |
| `{{shop_url}}` | Online store base URL (no trailing slash) | https://shop.northwind.test | product-launch, sale-coupon |
| `{{support_url}}` | Help center / contact page | https://northwind.test/support | welcome, order-receipt, password-reset |
| `{{onboarding_url}}` | Account setup page | https://northwind.test/setup | welcome |
| `{{rsvp_url}}` | RSVP form | https://northwind.test/rsvp/123 | event-invitation |
| `{{calendar_url}}` | Add-to-calendar link (.ics or calendar URL) | https://northwind.test/event.ics | event-invitation |
| `{{event_address}}` | Event venue address | 88 Harbor Way, San Francisco | event-invitation |
| `{{order_number}}` | Order number | #10482 | order-receipt |
| `{{order_date}}` | Order date (formatted) | October 3, 2026 | order-receipt |
| `{{order_url}}` | Order details page | https://shop.northwind.test/orders/10482 | order-receipt |
| `{{order_subtotal}}` | Subtotal (formatted with currency) | $89.00 | order-receipt |
| `{{order_shipping}}` | Shipping cost | Free | order-receipt |
| `{{order_tax}}` | Tax | $7.12 | order-receipt |
| `{{order_total}}` | Order total | $96.12 | order-receipt |
| `{{item_name}}` | Line item name (repeat the row with your ESP loop) | Merino crew sweater | order-receipt |
| `{{item_details}}` | Line item variant / quantity | Size M · Charcoal · Qty 1 | order-receipt |
| `{{item_price}}` | Line item price | $89.00 | order-receipt |
| `{{shipping_name}}` | Recipient name for delivery | Alex Morgan | order-receipt |
| `{{shipping_address}}` | Delivery address | 42 Elm Road, Portland, OR 97205 | order-receipt |
| `{{card_last4}}` | Last 4 digits of the payment card | 4242 | order-receipt |
| `{{reset_url}}` | Password reset link (single use, expiring) | https://northwind.test/reset/7f3a9c | password-reset |
| `{{request_time}}` | Time of the request | October 3, 2026, 9:41 am (UTC) | password-reset |
| `{{request_device}}` | Device / browser of the request | Chrome on macOS | password-reset |
| `{{request_location}}` | Approximate location of the request | Lisbon, Portugal | password-reset |

Screenshots: `docs/images/templates/` (regenerate with `npx tsx tests/e2e/template-shots.mts`).

### Template gallery

Pass templates to the editor and users can start from one: an empty canvas shows **Start from a template**, and
`editor.openTemplateGallery()` opens the gallery from your own button. The gallery has search (any language, kana /
width folded), category chips, cards with live thumbnails and a large preview (desktop / mobile width). **Use this
template** replaces the email as **one undo step** ("Apply template: Welcome / onboarding"); if the email is not empty it
asks first. In editors narrower than `layout.breakpoints.sheet` (600px) it is a bottom sheet: list, then the preview.

```js
const editor = createEditor(el, {
  // a loader runs the first time the gallery opens: the template copy is its own chunk, not in your editor bundle
  templates: () => import('mailcraft/templates').then((m) => m.starterTemplates),
});
myTemplatesButton.onclick = () => editor.openTemplateGallery();
```

Your own templates ("themes") work the same way, alone or mixed with the starter set. Each needs an `id`, a `name`
(a string or `{ en, ja, ... }`) and either a `design` or `create({ locale })`; `description`, `category` (the six built-in
ones are translated, others are shown as given) and `tags` (searched) are optional:

```js
templates: [
  { id: 'acme-news', name: { en: 'Acme newsletter', ja: 'Acme ニュースレター' }, category: 'newsletter', tags: ['brand'], design: acmeDesign },
  ...starterTemplates,
],
```

- Thumbnails and the preview are the exported HTML in `sandbox=""` iframes with an images-only CSP (the same as the
  preview dialog); thumbnails are built when their card scrolls into view and cached per language. Names and
  descriptions are shown as text, never as HTML.
- A template's design is validated / normalized and copied with fresh ids on use. Without `templates` neither the
  gallery nor its entry points appear.
- Keyboard: the dialog traps Tab, Esc steps back (question -> preview -> close), ↓ from the search box enters the cards,
  arrows / Home / End move between cards, Enter goes to **Use this template**.

| Desktop | 390px bottom sheet | Confirm |
| --- | --- | --- |
| ![gallery](docs/images/gallery/02-dialog-desktop.png) | ![sheet](docs/images/gallery/06-sheet-390.png) | ![confirm](docs/images/gallery/08-sheet-confirm.png) |

## Media Library

**Image URL field.** An image URL that cannot be shown is never silently ignored. The properties panel says why, under the field (en / ja, read once by screen readers):
- the export would drop the URL: an unsupported scheme, or not a URL at all;
- it looks like a web page rather than an image, for example a Wikipedia article URL (*right-click the image → "Copy image address"*);
- the browser could not load it: 404, a page instead of an image, not public, checked for about 10 s;
- it contains a merge tag, so there is no preview.

The canvas shows the same reason in place of the image, not an empty block, and the checks report `image-not-loaded`. What was typed stays in the field. On Enter or when leaving the field, a missing `https://` is added, full-width `ｈｔｔｐｓ：／／…` in the scheme or host is changed to half-width, and spaces are encoded. An uploaded image is not shown as text: typing a URL replaces it.

A Wikipedia / Wikimedia Commons link that *shows* an image (the MediaViewer link `…/wiki/Article#/media/File:X.jpg`, or a `File:` page, in any language) is changed on commit to that image: `https://<same wiki>/wiki/Special:FilePath/X.jpg?width=1200` (the field shows the new URL, and the change is said once). `Special:FilePath` answers with a **redirect** to the file on `upload.wikimedia.org` (a thumbnail up to 1200 px wide). Browsers and most mail clients follow it, but **some mail clients or image proxies may not follow redirects**; for those, paste the `upload.wikimedia.org` address (right-click the image → "Copy image address"). Check the image's license on its file page before using it.

Pass a `media` adapter and the editor gets a WordPress-style **Media Library**: a dialog with a thumbnail grid (lazy loading, paging with a cursor, search), upload by button or drag & drop with progress and cancel, alt text editing and delete. It opens from the image block's properties ("Choose from library") and from empty image placeholders; choosing an image sets `src`, `alt` and a width that never upscales, as one undo step. It is keyboard and screen-reader friendly (modal dialog, listbox grid with arrow keys, Enter to use, Esc to close, focus returned) and becomes a bottom sheet on narrow screens. Without `media` the plain upload field stays as before.

```ts
import { createEditor, createMemoryMediaAdapter, MediaError, type MediaAdapter } from 'mailcraft';

const media: MediaAdapter = {
  list: ({ cursor, query, limit, signal }) => api.list({ cursor, query, limit }, signal), // -> { items: MediaAsset[], nextCursor? }
  upload: (file, { onProgress, signal }) => api.upload(file, onProgress, signal),          // -> MediaAsset { id, url, name, width?, height?, ... }
  delete: (id) => api.remove(id),                       // optional
  update: (id, { alt }) => api.patch(id, { alt }),      // optional (alt text kept with the asset)
};
createEditor(el, { media });   // or createMemoryMediaAdapter() for a quick test
```

- Throw `new MediaError(code)` (`unsupported_type`, `too_large`, `unauthorized`, `forbidden`, `not_found`, `rate_limited`, `network`, `aborted`, `failed`) to get a translated message; server messages are never shown.
- Uploads: at most 4 `upload` calls run at once (more files wait their turn). Closing the dialog does not cancel them: they continue in the background, show up again when the library is reopened, and a notice tells when they finish ("… was added to the media library") or fail. Cancel with the × on an upload; destroying the editor aborts them.
- Everything an adapter returns is treated as untrusted: URLs must pass the same check as `image.src` (https/http or PNG/JPEG/GIF/WebP data URLs; anything else drops the item) and may not contain merge tags (see below: an asset is a fixed file, not a per-recipient URL); thumbnails load with `referrerpolicy="no-referrer"`; names are rendered with `textContent` and stripped of control / bidi characters, and lengths and counts are capped. Files are checked (type, `maxImageBytes`) before `upload` runs.
- `upload` must honor `signal` (reject when it aborts); an upload that ignores it keeps one of the 4 slots until it settles.
- One announcement per event for screen readers: background results and "uploads continue" are spoken by the notice itself (`role="status"` / `alert`), not again by the live region. A failed upload stays as an error tile (also after closing and reopening the library) until dismissed.
- Merge tags in the syntaxes of the common sending systems are refused as asset URLs: `{{…}}`, `{% … %}`, `*|…|*`, `%%…%%`.
- The demo uses an IndexedDB adapter (`demo/media-idb.ts`, `?media=0` turns it off).

### Your own storage over HTTP: `createHttpMediaAdapter`

For S3 / R2 / MinIO behind your own API there is a built-in client for the HTTP protocol v1 ([docs/requirements/image-storage.md](docs/requirements/image-storage.md) §4). The browser never holds storage keys: your API signs an upload, the browser sends the bytes straight to the bucket, and your API verifies and publishes them.

```ts
import { createEditor, createHttpMediaAdapter } from 'mailcraft';

const media = createHttpMediaAdapter({
  baseUrl: '/api/media',
  headers: async () => ({ Authorization: `Bearer ${await getToken()}` }), // evaluated for every request
  onUnauthorized: () => refreshToken(),                                    // on a 401, then one retry
});
createEditor(el, { media });
```

| Call | Request | Answer |
| --- | --- | --- |
| `upload` 1/3 | `POST {baseUrl}/presign` `{name, contentType, size}` | `{protocol: 1, id, token, upload: {method: 'POST', url, fields} \| {method: 'PUT', url, headers}}` |
| `upload` 2/3 | `POST` multipart (fields, `file` last) / `PUT` raw bytes to `upload.url` | 2xx (S3 XML errors map to codes) |
| `upload` 3/3 | `POST {baseUrl}/complete` `{id, token}` | `MediaAsset` |
| `list` | `GET {baseUrl}/?limit=&cursor=&q=` | `{items, nextCursor?}` |
| `delete` | `DELETE {baseUrl}/{encodeURIComponent(id)}` | 204 |

- Errors are `{error: {code, message}}`; the code becomes a `MediaError` (the message is never shown), unknown codes fall back to the HTTP status. Progress comes from XHR (monotonic); cancel aborts it. The storage upload is sent without your API headers and without cookies; `credentials` for the API is `'same-origin'` unless you set it. `fetch` can be injected.
- GET / DELETE send no `Content-Type`, so they need no CORS preflight for that. The bucket's CORS only needs `POST` / `PUT` from your origin.
- API calls never follow redirects (`redirect: 'error'`): a protocol-v1 endpoint has no reason to redirect, and following one would re-send custom auth headers (`X-Api-Key` …) to another origin. On an `https:` page an `http:` upload URL fails early with a clear message (loopback hosts are allowed for local MinIO; `allowInsecure: true` for other development setups).
- Ids become `ImageBlock.assetId` only when they have at most 200 characters and no control or bidi-override characters; other ids are not stored (never rewritten, so two ids cannot collide). This is the same rule as the design normalizer and the JSON Schema `pattern`. With `onSelectImage`, your picker should hand focus back when it closes; if it was left nowhere (`body`, a removed, hidden or inert element), the editor returns it to the "Choose" button. It checks when the picker answers and again until 300 ms later (for pickers that fade out); a picker that takes longer to close should return focus itself. Focus that the host moved somewhere visible on purpose is never taken.
- A reference server lives in [`server/`](server/README.md): a separate, dependency-free Node package that implements protocol v1 on S3 / MinIO / R2. It is multi-tenant through your `authorize` hook, checks magic bytes, supports `DELETE_MODE=soft|hard`, and comes with a MinIO docker compose and an end-to-end script. It is not in the npm package. [`examples/media-s3-presigned.js`](examples/media-s3-presigned.js) is the minimal sketch of the server's side.

### Remembering the asset: `ImageBlock.assetId`

An image chosen from the library (or uploaded through `media`) keeps the asset's id next to its URL as `assetId` in the design JSON. It is optional, never rendered, removed when someone types a URL, and lets the library warn "used in this email" before a delete even if the asset's URL changed (e.g. a CDN move). Designs without it are unchanged.

### Your own picker: `onSelectImage`

Already have an asset manager (your CMS, Cloudinary's widget, a DAM)? Pass `onSelectImage` and "Choose from library" opens **your** picker instead of the built-in dialog (uploads still go through `media` / `imageUploader`):

```ts
createEditor(el, {
  onSelectImage: async ({ blockId, src, alt, assetId, columnWidth, signal }) => {
    const pick = await myCms.openPicker({ signal });           // your UI
    return pick ? { src: pick.url, alt: pick.alt, width: pick.width, assetId: pick.id } : null; // null = cancelled
  },
});
```

The answer is validated like any input (`src` must be http(s), root-relative, a merge tag or an image data URL; `alt` ≤ 1,000 and `assetId` ≤ 200 characters) and applied as one undo step. With the embed SDK and `isolation: 'iframe'`, the function runs in the host page and only the validated answer crosses into the frame ([docs/EMBEDDING.md](docs/EMBEDDING.md) §3.5). Also a prop of `<MailcraftEditor>`.

| HTTP adapter (cross-origin mock of protocol v1) | Delete warns when in use | Host picker via `onSelectImage` |
|---|---|---|
| ![](docs/images/media/07-http-adapter-uploaded.png) | ![](docs/images/media/08-delete-in-use.png) | ![](docs/images/media/09-host-picker.png) |
- With the embed SDK the adapter always lives in the host page; with `isolation: 'iframe'` the editor frame reaches it over postMessage ([docs/EMBEDDING.md](docs/EMBEDDING.md) §3.5).

![Media Library](docs/images/media/01-desktop-selected.png)

### Image editing lite

**Edit image** (in the image properties, and on the selected asset in the Media Library) opens a dialog that works in
the browser, with no server and no extra dependency:

- **Crop:** free, or the presets 1:1, 16:9, 4:3 and 3:2. You can drag the box or its corners with the mouse or by touch.
  The handles are 44 px targets. From the keyboard, arrow keys move the box or the focused corner (Shift moves 10 %).
- **Rotate** 90° left or right. The EXIF orientation of the photo is applied first.
- **Focal point** (optional): the presets keep this point in the picture.
- **Display width** and **2× pixels** for sharp images on high-resolution screens. The output is never upscaled.
- **Format:** JPEG or PNG. PNG stays PNG, which keeps transparency. WebP is offered only with `imageEditor: { webp: true }`,
  because Outlook desktop does not show WebP.

**Apply** encodes the result with a canvas and uploads it as a **new** image, through `media` (a new asset), then
`imageUploader`, else as a data URL. The original is never changed. If the file is over `maxImageBytes`, the editor
first lowers the JPEG / WebP quality, then makes the image smaller. If it still does not fit, it says so and changes
nothing. Changing `src`, `assetId` and the width is **one** undo step ("Edit image"). Only images the browser may read
can be edited: your storage must send `Access-Control-Allow-Origin` for `GET`. Otherwise the dialog explains this and
suggests uploading the file again. Images whose URL contains a merge tag cannot be edited. Pass `imageEditor: false` to
hide the feature.

While it saves, **Cancel**, **Escape**, **×** and the backdrop still work: they stop the save (`media.upload` gets an
aborted `signal`; a slow `imageUploader` is no longer waited for) and nothing changes. If the host replaces the design
(`loadDesign`) during the upload, the result is not applied and a notice says so. Sources larger than 40 MB or 40 million
pixels are refused: the size is checked from `Content-Length` and while downloading, the pixel size from the file header
(PNG / GIF / JPEG / WebP) before anything is decoded. For a JPEG the whole segment chain is walked, however long the
EXIF / ICC data before the frame header. A file whose size cannot be read from its header is refused without being decoded
(fail closed). That includes a JPEG with bytes other than `0xFF` fill between its segments (for example leading `0x00`
junk), one whose frame header comes only after the scan, and one with two frame headers of different sizes.

```ts
createEditor(el, { media, imageEditor: { webp: true } }); // default: on, JPEG / PNG only
```

| Crop (keyboard / mouse) | 390 px, touch, Japanese | Rotated, in `isolation: 'iframe'` |
| --- | --- | --- |
| ![Edit image: 1:1 crop](docs/images/media/10-image-edit-crop.png) | ![Edit image at 390 px](docs/images/media/12-image-edit-390-ja.png) | ![Edit image, rotated](docs/images/media/13-image-edit-iframe-rotated.png) |

## Saved sections

Pass a `sections` adapter and users can keep their own building blocks, WordPress "patterns" style: select a row, choose **Save as section…** in its properties, give it a name (and optionally a category) and tick any other rows to include. Saved sections show up under **My sections** in the inserter's Patterns tab (and in its search), in the Rows palette (click to insert after the selection, rename, delete with a confirmation) and in the slash menu (`/footer`). Inserting makes fresh copies with new ids, as **one** undo step ("Insert section: Footer"); later edits never change the saved section. Thumbnails are the section's exported HTML in `sandbox=""` iframes (inert, built near the viewport, at most 24 live). Without `sections` the feature is hidden.

```ts
import { createEditor, createMemorySectionsAdapter, SectionError, type SectionsAdapter } from 'mailcraft';

const sections: SectionsAdapter = {
  list: ({ query, signal }) => api.listSections({ query }, signal),   // -> { items: SavedSection[] } ({ id, name, category?, rows })
  save: ({ name, category, rows }) => api.createSection({ name, category, rows }), // -> SavedSection
  rename: (id, { name, category }) => api.renameSection(id, { name, category }),   // optional
  delete: (id) => api.deleteSection(id),                                            // optional
};
createEditor(el, { sections });   // or createMemorySectionsAdapter({ initial, onChange }) for a quick test
```

- Throw `new SectionError(code)` (`too_large`, `invalid`, `unauthorized`, `forbidden`, `not_found`, `rate_limited`, `network`, `aborted`, `failed`) for a translated message; server messages are never shown.
- Everything crossing the adapter is untrusted: rows are validated like a loaded design and their text / HTML blocks sanitized, names and categories are plain text (control / bidi characters removed, rendered with `textContent`), and sizes are capped (`SECTION_LIMITS`: 200 sections, 20 rows / 2 MB per section, name 120 and category 60 characters).
- An adapter keeps its own copy: changing the objects passed to `save` or returned by `save` / `list` must not change what is stored. It may ignore `query` (the editor filters too); if it filters, it must not leave out a section whose name matches, in upper or lower case. `docs/requirements/saved-sections.md` lists what every adapter must do, and `tests/contracts/sections-adapter.ts` checks it.
- `rename` keeps the section's id (an answer with another id is ignored). Thumbnails are rebuilt when the section's rows or the email's body settings change (at most 64 kept).
- Custom blocks (`vendor/name`) inside a saved section are kept as data, like in a loaded design (with the plugin registered they render on the canvas, in the section thumbnails and in the export; without it they show as "not loaded").
- The list is fetched again each time **My sections** is shown (Rows tab, inserter), so a different adapter (e.g. another workspace) shows its own data.
- React: pass the adapter with the `sections` prop of `<MailcraftEditor>` / `useMailcraft`; a new adapter object per render does not recreate the editor.
- The demo keeps sections in `localStorage` (`demo/sections-local.ts`, `?sections=0` turns it off). With the embed SDK the adapter lives in the host page; with `isolation: 'iframe'` the frame reaches it over postMessage ([docs/EMBEDDING.md](docs/EMBEDDING.md) §3.6).

![Save as section](docs/images/sections/01-save-dialog.png)
![My sections in the inserter](docs/images/sections/02-inserter-my-sections.png)

## Autosave & versions

Two optional host hooks. Nothing is stored by the editor itself: you decide where (your API, IndexedDB, ...).

**`autosave`**: the editor calls `save(design, { reason, time })`:
- after a quiet time (`debounceMs`, default 1.5 s, reason `'idle'`);
- when the page is hidden or closed (`'hidden'`);
- on `saveNow()` (`'manual'`).

Saves follow a few rules:
- Only one save runs at a time. A change made during a save is saved right after it.
- An unchanged design is not saved again. `loadDesign` counts as saved.
- The status bar shows *Unsaved changes* / *Saving…* / *Saved 10:42*, or *Not saved* with **Retry**. `onStatus` and `getSaveState()` report the same states, e.g. when `statusBar: false`.
- `warnUnsaved: true` makes the browser ask before the page is left while a change is not saved.

**Draft recovery.** With `recover()`, the editor asks for the stored draft on start. If it differs from the canvas, a banner above the canvas offers **Restore** (one undo step, "Restore draft") or **Discard** (calls `discard()`).
- The comparison is by content, not by clock.
- It runs again after a later `loadDesign`, so hosts that load their copy once the editor is ready still get the offer.
- Until the user decides, idle saves wait so the draft is not overwritten. Page hide, `saveNow()` and `destroy()` still save, with `meta.draftPending: true`: store that design without touching the draft.
- `destroy()` saves a pending change once more (fire-and-forget), so an unmount or route change loses nothing.
- `meta.id` is the same for a retry of the same content, so your server can drop duplicates. `getSaveState().id` is that id for the current unsaved design. In iframe mode the SDK's host-side unload save reuses it, so a copy that also arrives from the frame has the same id.

**`revisions`**: named, restorable versions. The History popover gets a **Versions…** entry, and `openRevisions()` opens the same dialog. The dialog:
- lists versions, newest first;
- previews them in a `sandbox=""` iframe;
- restores one as **one undo step** ("Restore version: Before launch");
- saves the current design under a name and deletes with a confirmation, when the adapter has `save` / `delete`.

It is fully keyboard-driven (arrows / Home / End in the list, focus trap, Esc). At 390 px it is a bottom sheet with list → detail → back.

```ts
import { createEditor, RevisionError, type AutosaveOptions, type RevisionsAdapter } from 'mailcraft';

const autosave: AutosaveOptions = {
  save: (design, { reason }) => api.saveDraft(design, { keepalive: reason === 'hidden' }),
  recover: () => api.loadDraft(),            // -> { design, savedAt? } | null (optional)
  discard: () => api.deleteDraft(),          // optional
  warnUnsaved: true,
};
const revisions: RevisionsAdapter = {
  list: ({ signal }) => api.listVersions(signal),        // -> { items: { id, createdAt, label?, author? }[] }
  load: (id, { signal }) => api.getVersion(id, signal),  // -> { design }
  save: ({ design, label }) => api.createVersion({ design, label }), // optional -> { id, createdAt, label? }
  delete: (id) => api.deleteVersion(id),                 // optional
};
createEditor(el, { autosave, revisions }); // createMemoryRevisionsAdapter({ initial, onChange, max }) for a quick test
```

- Everything coming back is untrusted:
  - Designs (drafts, versions) are validated like `loadDesign`, their text / HTML blocks are sanitized, and they are capped at 5 MB.
  - Labels and authors are plain text, with control / bidi characters removed, rendered with `textContent`.
  - `REVISION_LIMITS` caps a list at 200 versions, a label at 120 characters, an author at 80 and an id at 200.
- Throw `new RevisionError(code)` (`too_large`, `invalid`, `unauthorized`, `forbidden`, `not_found`, `rate_limited`, `network`, `aborted`, `failed`) to get a translated message; server messages are never shown.
- React: `autosave` / `revisions` props (always the latest functions; adding / removing optional methods, `debounceMs` or `warnUnsaved` recreates the editor with the design kept — the old editor saves a pending change, and only the first editor calls `recover()`), plus `saveNow()` / `openRevisions()` on the ref.
- Embed SDK: the same options, `saveNow()` / `openRevisions()` and the `save:status` event. With `isolation: 'iframe'` the hooks stay in the host page and the frame reaches them over postMessage ([docs/EMBEDDING.md](docs/EMBEDDING.md) §3.7).
- The demo keeps the draft, the saved design and up to 20 versions in `localStorage` (`demo/revisions-local.ts`, `?autosave=0` turns it off).

![Versions dialog](docs/images/revisions/03-versions-dialog.png)
![Draft recovery banner (ja, dark)](docs/images/revisions/02-draft-banner-ja-dark.png)
## Send test

Pass `sendTest` and the toolbar gets **Send test**. The dialog collects recipients and a subject. The editor renders the email (HTML + plain text) and hands it to your `send()`; your server does the sending. Without `sendTest` there is no button.

```ts
createEditor(el, {
  sendTest: {
    send: (req) => api.sendTest(req), // { to, subject, html, text, sampleData, idempotencyKey }
    defaultRecipients: () => [currentUser.email],
    rememberRecipients: (to) => prefs.save('testRecipients', to), // optional, your own storage
    allowedRecipients: ['example.com'], // optional: only these domains (subdomains included)
    subject: () => campaign.subject, // optional
    maxRecipients: 5, // default 5, at most 20
  },
});
```

- **Recipients:**
  - Plain addresses only, separated by commas or new lines, deduplicated, with the domain lower-cased.
  - Invalid addresses and addresses outside `allowedRecipients` are named in the error, and nothing is sent.
  - The editor keeps the last list **in memory only** for the session, because addresses are personal data. Hosts that want to remember them use `defaultRecipients` / `rememberRecipients` with their own per-user storage.
- **Sample data:** **Use sample data** is on by default. Merge tags are replaced by their sample values (`mergeTags`), so the test reads like a real email. Turn it off to see the raw tags.
- **Checks:** the pre-send checklist runs first. Warnings are shown but don't stop the send. When there are errors, **Send** asks once for confirmation.
- **No double sends:** after a send, the button waits 10 s. `idempotencyKey` is the same for a retry of the same attempt (also after closing and reopening the dialog, until it is sent), so your server can drop duplicates.
- **The email is the export:** the HTML and the plain text come from the same options as `exportHtml()` (custom blocks, merge tag syntax), with merge tags replaced by samples when that is on.
- **Too many recipients** (after removing duplicates) is an error, never a silent cut. Invisible / bidi format characters are removed from addresses.
- **Errors:** throw `new SendTestError('rate_limited')` (`invalid_recipient`, `not_allowed`, `too_large`, `unauthorized`, `forbidden`, `rate_limited`, `network`, `failed`) for a translated message. Server messages are never shown.
- **Other APIs:** `editor.openSendTest()` opens the dialog (also on the React ref and the embed SDK). The React `sendTest` prop always calls the latest functions. The embed SDK fires `test:sent` (`{ to, subject, sampleData, idempotencyKey }`) once per email sent.
- **Iframe mode:** with `isolation: 'iframe'`, `send` stays in the host page, and recipients and sizes are checked again there ([docs/EMBEDDING.md](docs/EMBEDDING.md) §3.8).

![Send test dialog](docs/images/send-test/01-dialog.png)

## Patterns

Patterns are ready-made groups of rows (a hero, three features, a footer with social links and unsubscribe…) that users insert from the inserter's **Patterns** tab or the slash menu (`/hero`). Pass them per editor with the `patterns` option; there is no global registry. `mailcraft/templates` ships 8 starter patterns in English and Japanese:

```ts
import { createEditor, type EditorPattern } from 'mailcraft';
import { starterPatterns } from 'mailcraft/templates';

const mine: EditorPattern = { id: 'promo-strip', name: { en: 'Promo strip', ja: 'セール帯' }, category: 'promotion', tags: ['sale'], rows: [/* Row[] */] };
createEditor(el, { patterns: [...starterPatterns, mine] });
```

| id | Category | Content |
| --- | --- | --- |
| `hero` | header | Eyebrow, h1, lead and a button |
| `features-3` | content | Heading and three numbered features (stacks on mobile) |
| `testimonial` | content | Quote with name and role, link to more stories |
| `cta-band` | promotion | Colored band with heading, text and a button |
| `product-grid` | commerce | Two products with price and button |
| `section-break` | layout | Spacer / divider / spacer combo |
| `order-summary` | commerce | Items, totals and a "view order" button (merge tags) |
| `footer-social` | footer | Social links, address, unsubscribe / preferences |

- A pattern has `id`, `name` and optional `description` (plain string or `{ en, ja, … }`), `category` (`header` `content` `promotion` `commerce` `layout` `footer` get translated labels), `tags` (search words), and either `rows` or `create({ locale }) => Row[]`.
- Inserting gives fresh ids and is one undo step ("Insert pattern: Hero"). Rows are validated and their text / HTML sanitized like saved sections; names are rendered as text. At most 200 patterns; entries without rows are left out.
- Every starter pattern sets its own light and dark backgrounds, uses 14px+ text and proper heading levels, and passes the pre-send audit and WCAG contrast checks in both modes (`tests/patterns.test.ts`); their exported HTML is pinned by golden files. Exception: **Product grid** (2 × 2, stacked on phones) has an empty image slot per product (alt text and link already set) — the canvas shows the upload / Media Library drop target, the export leaves an empty slot out, and the pre-send check reports each slot (`image-src-missing`) until you add your product photos.
- Japanese headlines are short enough to stay on one line down to 320 px (CJK text can wrap between any two characters, so a longer headline breaks mid-word); a unit test checks the width and `patterns-real` measures the exported headings at 375 / 320.
- While searching, saved sections and built-in patterns are ranked together by how well they match (in the slash menu and the inserter they share one group, "Patterns & my sections"); on equal scores the user's saved sections come first. A bare `/` and the Patterns tab keep **My sections** as its own group, listed first. In the command palette a match at the start of a word ("Insert **Hero**" for `hero`) ranks above a match inside a word ("Insert Super**hero** sale").
- With saved sections, the Patterns tab shows both groups (**Patterns**, **My sections**). Without either it says there are no patterns yet.
- Embed SDK: pass `patterns` like `templates`; each one is turned into plain data (`create()` called once with `locale`) before it crosses to the editor and checked again there. React: `patterns` prop (a change of the ids recreates the editor).
- The demo passes `starterPatterns` (`?patterns=0` turns them off).

![Patterns in the inserter](docs/images/patterns/01-inserter-patterns.png)
![Slash menu: /cta](docs/images/patterns/03-slash-cta.png)

## Security notes

Design JSON is treated as **untrusted input** by the renderer. What happens to each part (all of it runs without a DOM, so it works the same in the browser, Node and workers):

- **Every field is validated before it reaches the output.** Numbers (font sizes, paddings, `widthPercent`, `contentWidth`, ratios, ...) are coerced to finite numbers and clamped; `align` and `level` are allow-listed (`level` is 1 to 3); colors must be hex / `rgb()` / `rgba()` / `hsl()` / `hsla()` / a basic color name / `transparent`; `body.fontFamily` must be a plain font stack (letters, numbers, spaces, commas, quotes, dashes, dots). Invalid values fall back to the defaults instead of being emitted.
- **Plain-text fields are HTML-escaped** (`heading.text`, `button.text`, `image.alt`, `body.preheader`, the `title` and `preheader` options). `lang` / `dir` / `colorScheme` are allow-listed. The `headHtml` option is emitted verbatim (developer configuration only). **URLs** (`href`, `image.src`) are scheme-allow-listed (`http(s)`, `mailto`, `tel`, `sms`, `#`, root-relative `/path` (not `//host` or `/\host`), `{{merge_tag}}`; images may also be base64 png/jpeg/gif/webp); `javascript:`, `data:text/html`, SVG data URLs, entity- or whitespace-obfuscated schemes are dropped. For `tel:` / `sms:` only the scheme is checked: the number and an `sms:` body are not validated.
- **Rich text (`text` blocks) is always sanitized** with a tag / attribute / CSS-property allow-list, both in the exported HTML and on the editor canvas (same implementation: `sanitizeHtml`). Script, style, svg, math, iframe, forms, event handlers and unsafe URLs are removed.
- **The Custom HTML (`html`) block is sanitized by default** with a more permissive allow-list that keeps table / layout markup and safe inline styles. The editor canvas always shows the sanitized version. Concretely, the default output **removes**:
  - HTML comments, including Outlook MSO conditional comments (`<!--[if mso]>...<![endif]-->`) together with their content;
  - `<style>`, `<script>`, `<svg>`, `<math>`, `<iframe>`, `<object>`, `<template>`, `<noscript>`, `<title>`, `<textarea>`, `<select>` together with their content; any other tag outside the allow-list (e.g. `<form>`, `<button>`, `<input>`, `<html>` / `<head>` / `<body>`, `<meta>`, `<link>`) is unwrapped (tag removed, text kept);
  - `class`, `id`, `on*` event handlers and every other attribute outside the allow-list; CSS properties outside the allow-list (e.g. `position`, `background-image`, `mso-*`);
  - URLs that are not `http(s)` / `mailto` / `tel` / `sms` / `#` / root-relative `/path` / a URL led by merge tags (`{{x}}`, `{{{x}}}`, `*|X|*`, `%%x%%`; block helpers such as `{{#if x}}…{{else}}…{{/if}}` / `*|IF:X|*…*|END:IF|*` are checked branch by branch, at most 4 blocks) whose following text cannot form a scheme or a protocol-relative host, also when any tag renders empty (no `:` before the first `/` `?` `#`, no `//` or `/\` right after the tags, no `/{{x}}/…` root-relative path that becomes `//…`, no backslash / control / space): e.g. `cid:` images, relative `images/a.png`, protocol-relative `//host`, other syntaxes such as `[unsubscribe]` / `{% x %}`, and `{{x}}javascript:…`, `{{x}}//host` (the attribute is dropped; an `<img>` without a valid `src` is dropped).

  Opt-out: `renderHtml(design, { trustedHtml: true })` (and `editor.exportHtml({ trustedHtml: true })`) emits the `html` block **verbatim** (text blocks are still sanitized). Use it only when every person who can author designs is trusted; never for designs from end users or from an LLM.
- **Custom blocks** (`defineBlocks`, [docs/PLUGINS.md](docs/PLUGINS.md)): plugin attrs are normalized from their declared types, `render` output is built with escaping helpers and then sanitized with the Custom HTML allow-list (unless the host lists the type in `trustedBlocks`); Outlook conditional comments / VML come only from the helpers. `box` / `mso` / `notMso` content is sanitized with the rest; only the helpers' fixed markup bypasses the sanitizer. The protection is against careless plugins plus untrusted design data: plugin code itself runs with your page's privileges, so load only plugins you trust.
- **Structure is repaired, not trusted.** `renderHtml` and `createEditor({ design })` / `editor.loadDesign()` run the input through `normalizeDesign()` (fills defaults, skips broken blocks, makes `columns.length === ratios.length`, de-duplicates ids, never throws). It is one O(size) pass that allocates a copy; for very large designs you can normalize once and reuse the result.
- **A newer version's content is not lost.** Block types and settings this version does not know are kept as plain data by `normalizeDesign()` / `loadDesign()` / `getDesign()`: opening and saving a design made with a newer version does not remove them. They are never rendered or executed: the canvas shows a placeholder for such a block, the export leaves it out (`block-unknown` audit warning), and unknown settings have no effect. So a normalized design can hold keys from its input that mailcraft never looked at: if you read a design yourself, treat them as untrusted. What still changes: a known setting with a value this version cannot use falls back to its default (also `id`, `padding`, `lock` and a `condition` without a usable `id`, on any block or row); `version` is written as 1; data nested more than 100 levels deep is dropped; choosing a style variation replaces all of `body.styles`; and a column that a layout change removes takes its own unknown settings with it (its blocks stay).
- **Server-side usage** (e.g. a design JSON received from an API or generated by an LLM):

```ts
import { validateDesign, renderHtml } from 'mailcraft';

const { ok, errors, design } = validateDesign(JSON.parse(body)); // never throws
// errors: [{ path: 'rows[0].columns[0].blocks[1].type', message: '...' }]  (report them, or ignore)
const html = renderHtml(design!);                                   // default: html blocks sanitized
```

What this does **not** do: it does not check that merge tags resolve, that remote images exist or are not tracking pixels, or that the email is accepted by your ESP; and `trustedHtml: true` removes the HTML-block guarantee entirely. The sanitizer is an allow-list tokenizer, not a full HTML parser; it re-serializes only what it understands, so output is balanced by construction.

`designJsonSchema` (JSON Schema draft 2020-12) and [docs/for-ai.md](docs/for-ai.md) describe the format for tools and LLMs.
- **Template gallery**: thumbnails and the preview show the template's exported HTML in `sandbox=""` iframes with an images-only CSP. Opening the gallery therefore loads the **external images** referenced by the templates you pass (like the preview dialog does for the email).

## Keyboard shortcuts

All shortcuts come from one registry (`src/editor/shortcuts.ts`): the key handlers (canvas, text formatting, list view), the help dialog, the toolbar / text-toolbar tooltips and the palette hints read the same definitions, so they cannot drift apart (a test enumerates every binding). Keys are matched by the character they type (`e.key`), never by the physical key, so `Ctrl+-` (zoom out) on German / Nordic layouts stays the browser's.

| Shortcuts help (search) | Command palette | 390px bottom sheet |
| --- | --- | --- |
| ![help](docs/images/shortcuts/shortcuts-help-search.png) | ![palette](docs/images/shortcuts/command-palette.png) | ![sheet](docs/images/shortcuts/command-palette-390.png) |

Shortcuts apply while focus is inside the editor (or, when nothing is focused, while the last click / focus was in that editor, so several editors on one page do not interfere). Inside text inputs / textareas the browser's own undo and caret keys are kept. While editing text on the canvas, `Delete` / `Backspace` and `Alt+Up` / `Alt+Down` stay native text editing, but `Ctrl/Cmd+Z` / `Y` use the editor's undo / redo (the text edit is part of the editor history).

| Keys | Action |
|---|---|
| `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl/Cmd+Y` | Undo, redo, redo (editor history; also while editing canvas text, but not in text inputs) |
| History list: `Up` / `Down`, `Home` / `End`, `Enter` / `Space`, `Esc` | Move between steps, jump to the focused step (the list stays open), close and return to the History button |
| `Delete` / `Backspace` | Delete the **selected** block or row (a focused but unselected one is never deleted). Only when focus is on the canvas (the selected block / row or its toolbar), on nothing, or on the editor itself after a click in the canvas area. Not while typing, not from panel / sidebar / top-bar controls, and not after clicking their empty space |
| `Esc` | While editing text: stop editing and keep the block selected (focus moves to the block, so `Ctrl/Cmd+C` / `Delete` now act on the whole block). Otherwise: deselect (the right panel returns to the email settings). Closes the shortcuts dialog when it is open |
| `Ctrl/Cmd+C`, `Ctrl/Cmd+X` | Copy / cut the selected block or row. Same focus rule as `Delete`; while editing text, in form fields, or with a text selection on the page, the browser's normal copy / cut is kept |
| `Ctrl/Cmd+V` | Paste a copied block or row: a block goes after the selected block (or at the end of the selected row's first column / of the last row), a row after the selected row (or the selected block's row / at the end). The pasted item gets fresh ids, is selected and keeps focus, so `V` can be repeated. Works across editors, tabs and windows (see below) |
| `Ctrl/Cmd+D` | Duplicate the selected block or row and select the copy (verbatim, unlike a paste: see below) |
| `?` (`Shift+/`, or however your layout types `?`, e.g. AltGr), `Ctrl/Cmd+/` | Open the keyboard shortcuts dialog (also the keyboard button in the top bar). Modal: the rest of the editor is `inert` while it is open; it stays within the viewport and scrolls. Grouped (History / Navigation / Text editing / Blocks and rows); keys shown as ⌘ / ⌥ / ⇧ on Apple devices, Ctrl / Alt / Shift elsewhere. Focus starts in a **search box**: it filters by action name in any UI language or by key (`複製`, `duplicate`, `ctrl+d` all find Duplicate). `?` only when not typing; `Ctrl/Cmd+/` also while editing text |
| `Ctrl/Cmd+K` (not while editing text, where it is "link") | Open the **command palette** (also the ⌘ button in the top bar): a search box (`role=combobox`) over a listbox of commands. Insert any block, row layout, pattern (`patterns`) or saved section (`sections`) after the selection (like a palette click), start from a template (with `templates`), preview, preview in dark mode, run checks, copy HTML, undo / redo, open the history, show shortcuts. Type to filter (any language, kana / width folded), `Up` / `Down` choose, `Enter` runs, `Esc` closes and returns focus. In editors narrower than `layout.breakpoints.sheet` it is a bottom sheet |
| `Tab` | Moves into the canvas (one tab stop), then through the toolbar and panel |
| `Tab` → `Enter` (on a selected block / row) | Reaches the `+` at the end of its floating toolbar (or the "Add block or row" button after the email) and opens the inserter. In the inserter: type to search, `Up`/`Down`/`Left`/`Right` choose (grid), `Enter` adds, `Tab` cycles search / tabs, `Esc` closes and returns focus to the `+`. The new block is selected, focused, scrolled into view and announced |
| `/` (at the start of a line in a text block) | Opens the inserter as a list at the caret; what you type after `/` filters it. `Up`/`Down` choose, `Enter` inserts (replaces an empty block, else inserts after it), `Esc` / deleting the `/` / moving the caret away closes and keeps the text. One undo step ("Insert … with /"). The text stays a multiline `textbox` (no role switch, so screen readers do not re-announce it); while the list is open it carries `aria-autocomplete=list`, `aria-expanded`, `aria-controls` = the listbox and `aria-activedescendant`, as in Gutenberg / Lexical. On phones the list stays above the soft keyboard (`visualViewport`) |
| `Arrow keys`, `Home`, `End` (on a focused block or row) | Move the selection through rows and blocks in document order; focus follows |
| `Enter` / `Space` (on a focused block or row) | Select it; on a selected text block, start editing |
| `Enter` / `Space` / `Down` / `Up` (on "…" of a narrow block's toolbar) | In narrow columns (toolbar wider than the block, e.g. 4-column rows or phones) the move / duplicate / delete / select-parent buttons fold into a "…" menu button. `Enter` / `Space` / `Down` open it on the first item, `Up` on the last; `Up`/`Down` (wrapping), `Home`/`End` move; `Enter` / `Space` run the item and return focus to "…"; `Esc` closes the menu (focus back on "…", the block stays selected); `Tab` or a click / tap outside closes it |
| `Shift+Up` (on a focused block) | Select its parent row (also: the toolbar's "Select parent row" button, or the strip in the row's left margin) |
| `Alt+Up` / `Alt+Down` | Move the selected block (within its column) or row up / down. Same focus rule as `Delete`; not while editing text or in form fields (there `Option+Up/Down` keeps its native caret movement) |
| Sidebar tabs: `Left`/`Right` (or `Up`/`Down`), `Home`, `End` | Switch between Content, Rows and List view |
| List view (tree): `Up` / `Down`, `Home` / `End` | Move focus between visible rows, columns and blocks (focus only; the selection does not change) |
| List view: `Right` / `Left` | Expand a closed node / go to its first child; collapse an open node / go to its parent |
| List view: `Enter` / `Space` | Select the row or block on the canvas (focus stays in the tree); on a column, expand / collapse it |
| List view: `Alt+Shift+Up` / `Alt+Shift+Down` | Move the focused row, or block within its column, up / down (one undo step; nothing at the edge) |
| List view: `Esc` | Deselect without leaving the tree; in the compact layout, close the list view overlay |
| Number fields: `Up`/`Down`, `Shift+Up`/`Down` | Step by 1 step / 10 steps; the value is clamped on blur or `Enter` |
| `Ctrl/Cmd+B` / `I` / `U` (editing text) | Bold / italic / underline the selection |
| `Ctrl/Cmd+K` (editing text) | Open the link popover (URL, "Open in new tab", remove link). `Enter` applies, `Esc` goes back to the text |
| `Alt+F10` (editing text or a heading) | Move focus into the floating text toolbar; `Left`/`Right`, `Home`/`End` move between its buttons, `Esc` returns to the text |
| `Esc` (text toolbar / link or color popover) | With focus in the toolbar or a popover: close it and return to the text. In the text itself: the toolbar closes and the usual staged `Esc` continues (leave the text → the block → deselect) |

**Block / row clipboard.** Copy writes a versioned JSON envelope to the system clipboard as `text/plain`: `{"mailcraft":1,"kind":"block"|"row","data":<Block|Row>}`. Pasting treats the clipboard as untrusted input: texts over 16 MB are refused, the item goes through `validateDesign` (broken blocks are rejected, values are clamped / allow-listed; a block of a newer version is pasted with its content, see [Security notes](#security-notes)), text and Custom HTML markup are sanitized again at paste time (so even `exportHtml({ trustedHtml: true })` never ships script from someone else's clipboard), and every id is regenerated. Note that this re-sanitizing is lossy for a Custom HTML block that relies on `trustedHtml`: whatever the `html` profile removes (Outlook `<!--[if mso]>` comments, `<style>`, `class` / `id`, …) is gone from the pasted copy. `Ctrl/Cmd+D` (and the toolbar's Duplicate) copies the block verbatim within the same editor, so use it to duplicate such blocks. Malformed data, a block without a usable type, a newer envelope version or oversized input show an error notice and change nothing; ordinary text is ignored (screen readers hear "Nothing to paste"). The native `copy` / `cut` / `paste` events are used first (no permission prompt); when a browser fires none (e.g. Safari with nothing selected), the async Clipboard API is tried, and when that is unavailable or denied an in-memory clipboard shared by the editors on the page is used.

Moves, additions, deletions, copies and pastes are announced through an `aria-live` region (localized). Image uploads accept PNG, JPEG, GIF and WebP up to `maxImageBytes` (default 5 MB, checked before `imageUploader` runs; the type check uses the browser-reported MIME type, or the extension when it is empty, not the file contents, so your upload server should verify the magic bytes); rejections and uploader errors (including a returned URL that is not a safe image source, e.g. `javascript:` or an SVG data URL) are shown inline in the properties panel for panel uploads, and as an editor notice (`role="alert"`, closes after 8 s or via its × button) for files dropped from the OS.

### List view and breadcrumb

The left sidebar has a third tab, **List view**: an outline of the email as a tree of rows → columns → blocks, each with its icon and a readable name (block type plus the first words of its content, e.g. `Text: Welcome to…`; names are plain text, markup is never rendered). Clicking a node (or `Enter`) selects it on the canvas and scrolls it into view; selecting on the canvas highlights the node, expands its parents and scrolls the tree to it. Rows and blocks can be dragged within the tree (blocks also into another column or an empty column; a tree drag can also be dropped on the canvas), or moved with `Alt+Shift+Up/Down`; every move is one undo step. Nodes can be collapsed and expanded.

Under the canvas a status bar shows the selection path, `Body › Row 2 › Column 1 › Button`. `Body`, `Row n` and the block crumb select that level; the column crumb is informational (columns have no settings of their own, they belong to the row). The status bar is hidden in preview, and can be turned off with `statusBar: false` (e.g. for embeds that need every pixel).

In the wide layout the list view uses the sidebar width. In the compact layout (icon rail) it opens as an overlay next to the rail; the email keeps its width and is shifted out from under the overlay (the canvas area scrolls sideways while it is open, and a block selected in the tree is scrolled into the visible part). Close it with its × button, `Esc` (from anywhere in the overlay), another tab, or a click on the canvas. In the stacked layout it is a short, independently scrolling tree in the top strip.

## Text editing

Select a text or heading block, then select some of its text: a **floating toolbar** appears next to the selection (above it, or below when there is no room; it stays inside the visible canvas, follows scrolling and never covers the selected text).

- **Text blocks**: bold, italic, underline, strikethrough, link, text color, alignment, bulleted / numbered list, clear formatting.
- **Headings** are edited in place as plain text (one line; the design stores `heading.text` as a string): the toolbar offers alignment and the heading color.
- **Links** use a popover instead of `window.prompt`: `example.com` becomes `https://example.com`, `name@example.com` becomes `mailto:`, and anything the exporter would drop (`javascript:`, `data:`, `//host`, `cid:` ...) is refused with a message. The same `safeUrl` rules as the export apply (http(s), `mailto:`, `tel:`, `sms:`, `#`, `/path`, `{{merge_tag}}`).
- **Text color** swatches are the theme's brand colors (`brand.primary` / `secondary` / `normal`, or the resolved palette), two neutrals, a custom color and "Default color" (removes the inline color).
- **New text blocks start empty** and show a placeholder ("Type your text…" / 「テキストを入力…」). The placeholder is drawn by CSS from a `data-placeholder` attribute, so it never ends up in the design JSON or the exported HTML. Hosts that want an initial text can set `defaultText` **per locale** — every built-in dictionary (including `ja`) has it empty, and a locale's own value wins over `en`, so set it for each locale you use: `messages: { en: { defaultText: 'Write here…' }, ja: { defaultText: 'ここに入力…' } }`.
- IME (Japanese etc.) composition is respected: the toolbar does not move or flicker while composing, and `Enter` confirms the candidate rather than submitting the link popover.
- Everything the toolbar produces goes through `sanitizeRichText` before it is stored, like typing and pasting.

## Global styles

The email's brand colors and defaults, stored in the design as the optional `body.styles` (like WordPress's
`theme.json`). A design without it renders exactly as before.

```jsonc
"body": {
  "fontFamily": "'Inter', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  "styles": {
    "palette": [{ "name": "Navy", "color": "#1e3a5f" }, { "name": "Coral", "color": "#ff6b5a" }], // up to 16
    "text": { "color": "#333333", "fontSize": 16, "lineHeight": 1.6 },
    "heading": { "color": "#1e3a5f" },
    "button": { "backgroundColor": "#ff6b5a", "color": "#ffffff", "borderRadius": 20 },
    "fonts": [{ "family": "Inter", "url": "https://fonts.googleapis.com/css2?family=Inter&display=swap" }] // up to 4
  }
}
```

- **Editor**: Email settings → **Styles**.
  - Edit the palette, the defaults and one web font there.
  - The palette shows up as swatches under every color picker (36px on touch screens).
  - New text, heading and button blocks take the defaults. This covers the palette, `+`, `/`, drag and drop, and ⌘K.
  - **Apply to existing blocks** restyles the whole email as one undo step. A block whose colors would read worse is kept as it was: a new contrast finding in light **or dark** mode (checked like the pre-send checks, after dropping the block's dark-mode override of a color that changes). The announcement says how many blocks kept theirs. For example, a white heading on a dark hero stays white. Blocks with a content lock (`edit: 'content' | 'none'`, see Content locking) keep their styles and are counted in the announcement (`'author'` mode restyles them too).
  - The web font appears in the Font menu as "Inter (web font)", in front of the sans-serif stack.
- **Export**:
  - The palette and defaults only matter in the editor: they are written into the blocks when they are inserted (or by **Apply to existing blocks**), so the export depends only on the blocks and the web fonts. `renderHtml` reads only `styles.fonts` (validated like `validateDesign` does), which keeps server-side renderers small.
  - **Web fonts** are emitted only as `<link href rel="stylesheet">` inside `<!--[if !mso]><!-->`. The URL must be `https:` on an allowed host (`RenderOptions.fontHosts`, default `fonts.googleapis.com`), printable ASCII only (no credentials, port, quotes, whitespace or non-ASCII characters). It is never emitted as `@import` or `url()`. In the editor, `createEditor({ fontHosts })` (also the iframe SDK and React `fontHosts`) sets the same allowlist for the panel's check, the preview and export, e.g. `['fonts.googleapis.com', 'use.typekit.net']`.
  - **Outlook's font stacks** (the `mso` style and VML button labels) leave the web font out, because Word falls back to Times New Roman on a font it cannot resolve.
- **Validation**:
  - Colors use the same allow-list as everywhere else, and numbers are clamped to the block limits.
  - A font `family` must be a single name that passes the font-stack allow-list (no `,` `'` `"` `;` `{}` `()` `url` ...).
  - Invalid entries are dropped and reported by `validateDesign`.

### Style variations

Named `body.styles` presets, like WordPress style variations. They appear at the top of **Styles** as buttons with a strip of their colors:

```ts
import { starterStyleVariations } from 'mailcraft/templates'; // Classic, Navy, Forest, Sunset, Violet, Monochrome (en / ja)

createEditor(el, {
  styleVariations: [
    ...starterStyleVariations,
    { id: 'brand', title: { en: 'Our brand', ja: '自社ブランド' }, styles: { palette: [{ name: 'Teal', color: '#0f766e' }], heading: { color: '#134e4a' }, button: { backgroundColor: '#0f766e', color: '#ffffff', borderRadius: 12 } } },
  ],
});
```

- **What a click does**: the design's `body.styles` becomes a copy of the variation's styles, and the email is restyled like **Apply to existing blocks**, so a block whose colors would read worse in light or dark mode keeps them. It is one undo step (Ctrl+Z goes back), and the result is announced. The result does not depend on the variation applied before: a block's dark-mode override of a color the variation sets is reset even when the color already matches, so Classic → Navy → Classic gives the first Classic again. The current variation is marked (`aria-pressed`). Blocks with a content lock keep their styles (counted in the announcement) while the rest switch, so a locked header does not stop the switch; `applyStyleVariation(d, v, { keepLocked: true })` does the same outside the editor and returns the count as `locked`. When only locked blocks would have changed, the announcement says "0 blocks restyled" plus the locked count: the variation was applied (the design's styles switched), nothing failed.
- **Built-in set**: `starterStyleVariations` meets WCAG AA on a white content background: text 4.5:1, headings 3:1, button labels 4.5:1 on their fill. A test switches every starter template to every variation and checks that no new contrast finding appears.
- **Validation**: entries go through `normalizeStyleVariations`. A valid entry has a unique `id` (letters, digits, `-` and `_`, at most 40), a title, and styles validated like `body.styles`. At most 12 entries are kept, from the first 50 looked at. Invalid entries are dropped.
- **SDK and React**: also `mailcraft.init({ styleVariations })` (plain data, validated again in the frame) and the React `styleVariations` prop. Changing the prop recreates the editor; it is compared by value.
- **Export**: variations live only in the editor. The export depends on the blocks and `styles.fonts`, as before.

## Content locking

A template author can lock rows and blocks, so the people who fill the template in change only what they are meant to
(like Gutenberg's `lock` / `templateLock: 'contentOnly'`). Locks are stored on the row or block itself:

```ts
row.lock   = { move: true, remove: true, edit: 'content' }; // stays in place, cannot be deleted; only its blocks' content changes
block.lock = { remove: true, edit: 'none' };                // cannot be deleted or changed at all
```

| Flag | Meaning |
| --- | --- |
| `move: true` | The item keeps its place: same parent (a block: same column) and the same position among the items that were there before. New items may go around it; nothing may be moved across it. |
| `remove: true` | The item cannot be deleted (a cut counts as a delete; so does deleting the row that holds the block). |
| `edit: 'content'` | Only the content changes: text / heading text, image `src` / `alt` / `href` / `assetId`, button text / `href`, Custom HTML, a plugin block's `attrs`. Choosing, uploading or editing another image keeps the block's width. On a row it also fixes the row's own settings, its columns and the blocks in them (none added, removed or moved), and makes every block in it content-only. |
| `edit: 'none'` | Nothing changes (on a row: nothing in it either). |

- **`createEditor(el, { locking })`**: `'enforce'` (default) refuses a change that would break a lock — from the canvas,
  keyboard, clipboard, drag and drop, the template gallery or a restored version — puts the design back, records no undo
  step and says why. `'author'` is the template author's editor: nothing is refused. Only this option (also
  `createMailcraft({ locking })` and the React `locking` prop) selects `'author'`; a design never does, and any other
  value means `'enforce'`. A refused change is not a change for the host: no `onChange`, no autosave, no "added" /
  "pasted" / "moved" announcement, and an upload into a kept field is refused before any file is sent.
- **`move` alone does not stop a copy**: duplicating an item, deleting the original and keeping the copy is allowed
  unless the item also has `remove: true` (Gutenberg behaves the same). Use both to keep an item where it is.
- **What the editor shows** (`'enforce'`): a lock badge on locked rows / blocks (and "(locked)" in their accessible
  names, also in the list view); the drag handle of an item locked in place becomes a lock, and move / duplicate / delete
  buttons it forbids (also moving an item across a neighbour locked in place) are `aria-disabled`, still focusable, with the reason as their description and tooltip, and only announce it when activated; the text toolbar's alignment (and a heading's color) is off on a content-only block; a content-only / frozen row has no `+` inside, takes no dropped block (it goes into a new row), and the palette / command palette insert after it, while `/` there is plain text; the panel
  starts with "Locked: …" and disables the fields the lock fixes (described by that note); a frozen text is not edited in
  place. `'author'` adds a **Lock** section to the row and block panels (Keep in place, Prevent deleting, Editing:
  anything / content only / nothing), one undo step per change.
- **New content never brings locks in** (`'enforce'`): a pasted copy, a pattern or a saved section arrives without locks.
  Templates from the gallery and restored versions keep theirs (they come from the host).
- **Undo / redo are never refused**: they only move through states that were accepted or loaded.
- **The export ignores locks**: a locked design exports byte-identically.
- **Warning: a lock is not a security boundary.** It is part of the design JSON, and anyone who has the JSON can change it.
  If locked content must not change, check it where designs are saved:

  ```ts
  import { lockViolations } from 'mailcraft';
  const broken = lockViolations(storedDesign, submittedDesign); // [] when every lock of storedDesign is kept
  if (broken.length) reject(broken); // [{ rule: 'remove' | 'move' | 'edit' | 'lock', target: 'row' | 'block', id }]
  ```

  `lockViolations` is render-free (no DOM), linear in the size of the designs, normalizes both designs first (any JSON
  may be passed), and also reports a lock that was removed or changed, and a new item that carries one. Because it
  compares the normalized designs, **store `normalizeDesign(submittedDesign)`, not the raw JSON**: what normalization
  drops (broken blocks, plugin `attrs` nested too deep) is not seen by the check.
- The demo shows it with `?locks=1` (header content-only, footer frozen); add `&locking=author` for the author's view.

## Merge tags

Personalization placeholders such as `{{first_name}}`. Give the editor the list your ESP supports; the design and the export keep the **plain tag text**, so any ESP syntax works and designs without tags export exactly as before.

```ts
createEditor(el, {
  mergeTags: [
    { name: 'First name', value: '{{first_name}}', sample: 'Alex' },
    { name: 'Order', mergeTags: [                       // nested groups
      { name: 'Order number', value: '{{order_number}}', sample: '#10482' },
      { name: 'Order page', value: '{{order_url}}' },
    ] },
  ],
  // Unlayer's object form works too: { first_name: { name: 'First name', value: '{{first_name}}', sample: 'Alex' } }
  // A tag without `value` gets `{{key}}` in the chosen syntax:
  mergeTagSyntax: 'curly', // '{{x}}' (default) | 'mailchimp' '*|X|*' | 'percent' '%%x%%' | { open: '[[', close: ']]' }
});
editor.setMergeTags(otherList); // e.g. after switching audiences or languages
```

- **Insert**: the `{ }` button in the floating text toolbar (text and headings; `Alt+F10` → `End` reaches it), typing the opening delimiter (`{{`, also full-width `｛｛` from a Japanese IME) in a text or heading opens a picker at the caret that filters as you type (`Up`/`Down`, `Enter` / `Tab` insert, `Esc` closes and keeps what you typed, `Alt+F10` closes it and moves to the text toolbar; arrows with `Alt` / `Ctrl` / `⌘` are left to the text; clicking a chip puts the caret after it, or before it on its left half), and a `{ }` button next to the button label, link URLs, image alt text, heading text and the preheader.
- **Chips**: on the canvas a tag is a non-editable chip (in texts, headings and button labels): one `Backspace` / `Delete` removes it, the arrow keys step over it, copy / paste keeps it (pasted text with tags becomes chips). Any token in the chosen syntax is shown as a chip, also ones not in your list.
- **Preview**: the preview's "Sample values" toggle (on by default when any tag has a `sample`) shows the samples instead of the tags; the export, the size figure and the plain-text tab always keep the tags.
- **Safety**: names, values and samples are only ever set as text / attributes through the DOM (never parsed as HTML); samples in the preview are escaped, and in a link / image URL a sample is URL-encoded (unless the tag is the whole URL or its start, the base URL) and the result must still pass `safeUrl` / `safeImgSrc` (a `javascript:` sample leaves the tag in place). Chips are read by screen readers as "Merge tag: First name" (`role=img` + `aria-label`), and only one inline list is open at a time (`{{` typed while the `/` list is open stays text). URLs keep `{{x}}`, `{{{x}}}` (Postmark `{{{ pm:unsubscribe }}}`, Handlebars), `*|X|*` and `%%x%%` tags inside a full `https://` URL, and URLs led by tags when the text after them cannot become a scheme or another host: `{{unsubscribe_url}}`, `{{site_url}}/blog`, `{{url}}&utm=1`, `{{base}}.example.com/x`, `{{#if vip}}https://a{{else}}https://b{{/if}}`, `{{ url | default: "https://a" }}`. Dropped (and reported by `link-unsupported`): a `:` before the first `/` `?` `#` after the tags (`{{x}}javascript:…`), `//` or `/\` right after them, a backslash, control characters or spaces. Every branch of the block helpers (Handlebars / Mustache `{{#if}}` / `{{else}}` / `{{^x}}` / `{{#each}}`, Mailchimp `*|IF:X|*` / `*|ELSE:|*` / `*|END:IF|*`) must be safe on its own, since the ESP renders only one (`{{#if a}}https://ok{{else}}javascript:…{{/if}}` is dropped); unbalanced helpers or more than 4 blocks are dropped. Any tag may render empty (an unknown variable), so the URL with its tags removed must not form another scheme, nor start with `//` unless the URL starts with a tag (`/{{x}}/evil.example` is dropped). The Checks tab's `link-unsupported` says why a link was dropped (`params.reason`: `scheme`, `host`, `chars`, `helpers-unbalanced`, `helpers-too-many`, `unsupported`).
- **Breaking change (since #89)**: before, any href starting with `{{` was kept as is. These forms are now dropped on export: `{{x}}` followed by `:` before the first `/` `?` `#` (e.g. `{{x}}:8080/…`, `{{x}}javascript:…`), by `//` / `/\`, or containing a backslash / space after the tags; a branch of a block helper that is unsafe on its own; a root-relative path whose first segment is only tags (`/{{x}}/page`: it becomes `//page` when the tag is empty; write `/page/{{x}}` or start with a full URL). (`{{site}}/{{lang}}/page` is kept: a URL that starts with a tag trusts that tag to render the site.) Use a full URL or move the text after a `/`, `?` or `#`; the Checks tab lists every affected link.
- **Checks**: with a list, the Checks tab reports unknown tags (`{{frist_name}}`) and broken delimiters (`{{first_name}`), each with a one-click fix (`merge-tag-unknown` / `merge-tag-unbalanced`).
- Helpers: `resolveMergeTags(list, syntax)` (flattened list), `mergeTagPattern(tags, syntax)`, `applyMergeTagSamples(html, tags)`.

### Special links

Links your ESP or app defines once, such as unsubscribe, view in browser or email preferences. They are offered as one-click suggestions under the URL box of the link popover and under the link fields (button / image link, custom `url` fields):

```ts
createEditor(el, {
  specialLinks: [
    { label: { en: 'Unsubscribe', ja: '配信停止' }, url: '{{unsubscribe_url}}', required: true, unsubscribe: true },
    { label: 'View in browser', url: '{{web_version_url}}' },
    { label: 'Preferences', url: 'https://example.com/email-preferences' },
  ],
});
```

- A click puts `url` into the link **as is**, usually a merge tag of your ESP. With text selected, the selection becomes the link. With nothing selected, the label is inserted as the link text.
- **Checks**: while no link in the email points to a `required` entry, the pre-send checks report `link-required-missing` ("No "Unsubscribe" link …"). A link to an `unsubscribe` entry counts as the unsubscribe link even when its URL and text do not look like one. Links are matched with the spacing inside tags ignored (`{{ unsubscribe_url }}` matches `{{unsubscribe_url}}`). Plugin blocks count too, when their plugin is registered (`auditDesign(d, { blocks })`; the editor passes its own): their `url` attributes, also inside list items (for example a menu item's URL), and, when a link is still missing, the links in their rendered output. Other attributes (a label that holds `{{prefs}}`) are not links, and a block of an unregistered plugin is not exported, so it does not count.
- **Safety**: every `url` must pass `safeUrl`, the same check as any typed link. Entries that do not pass (`javascript:`, `data:`, `#`, a URL a tag could turn into another scheme) are ignored. ESP tags such as `*|UNSUB|*`, `%%view_email_url%%` and `{{{unsubscribe}}}` pass. Labels are set as text. At most 20 entries are kept, from the first 200 looked at; an entry whose getters throw is skipped.
- **SDK and React**: also available as `mailcraft.init({ specialLinks })` (re-validated inside the frame) and the React `specialLinks` prop. Changing the prop re-creates the editor. `normalizeSpecialLinks(list)` shows which entries are kept.

## Display conditions

Send a row only to some recipients (VIP customers, a country, subscribers without an order). The host defines the
conditions with its ESP's template code; the editor's row panel picks one ("Send this row to: Everyone / VIP customers / …").

```ts
const displayConditions = [
  { id: 'vip', label: 'VIP customers', before: '{% if customer.vip %}', after: '{% endif %}', description: 'Tagged "vip"' },
  { id: 'mc-vip', label: 'VIP (Mailchimp)', before: '*|IF:VIP|*', after: '*|END:IF|*' },
];
createEditor(el, { displayConditions });            // also mailcraft.init({ displayConditions }) and <MailcraftEditor displayConditions>
editor.setOptions({ displayConditions: other });     // in place (SDK: setOptions too)
renderHtml(design, { displayConditions });           // server-side export: pass the same list
renderPlainText(design, { displayConditions });
```

- **What is stored:** only `row.condition = { id, label }`. The code comes from the host's list when the email is
  rendered, so a loaded or imported design can never inject template code or HTML. A condition the host does not offer is
  left out of the export (the row goes to everyone), shown as "not available" on the canvas and in the panel, and
  reported by `auditDesign` (`condition-unknown`, pass the list in `renderOptions.displayConditions`).
- **Where the code goes:** in HTML comments around the row, `<!--{% if customer.vip %}--><tr>…</tr><!--{% endif %}-->`.
  Template engines run before the HTML is parsed, so a false condition removes the row, and the HTML is valid either
  way (the canvas and the preview show every row). Code that could end the comment or be read as markup is refused
  (`--`, `<!`, a leading `>` / `->`, a trailing `-`), as are Outlook conditional-comment lookalikes (`[if mso]>`,
  `[endif]`) and control characters; `conditionProblems(list)` says why.
- **Warning: it fails open when comments are removed.** If anything strips HTML comments before your ESP's template engine runs,
  the condition disappears and **every recipient gets the row**. That can be a minifier / CSS inliner in your pipeline or
  the ESP itself: Marketo removes all HTML comments when a template is approved. What is known per syntax:
  - Liquid (Shopify, Klaviyo, Braze…), Handlebars, Jinja: the engine reads the template as text, so code inside comments
    runs (Shopify: "HTML comments can't be used to comment out Liquid").
  - Mailchimp `*|IF:|*`, AMPscript `%%[ ]%%`: not documented either way for code inside comments. Mailchimp also needs
    each `*|IF:|*` to close in the same content block.
  - **Before relying on a condition, send a test to a recipient who does NOT match it** and check the row is gone.
- **Plain text:** the code is on lines of its own around the row's text, and the row's links stay inline (`text (url)`)
  even with `links: 'footnotes'`: the footnote list is outside every condition, so a VIP-only URL there would reach
  everyone.
- **Editor:** a badge on the row ("Only: VIP customers", also in the row's accessible name), and the picker in the row
  panel (one undo step per pick).

## Email client compatibility

**Render matrix.** Every starter template and pattern, plus fixtures that use every block, column layout, merge-tag
syntax and some hostile input, is exported and checked by `scripts/email-lint.mjs`. The linter has no dependencies.

- **Outlook view and normal view:** each is read separately. Tags and conditional comments must balance, and every VML
  button must match its HTML button.
- **CSS:** caniemail-style rules, in `style=""` and in `<style>` blocks.
- **Images and links:** image attributes and link schemes are checked. Character references (`&#106;avascript:`) are
  decoded first, as a browser does.
- **Active content:** `<script>`, `<iframe>`, `<form>`, `on*` handlers, `<meta http-equiv="refresh">`, script URLs in
  other URL attributes (SVG `xlink:href` / `<animate>` / `<set>`, VML `href`, `background`, `srcset`) and CSS that runs
  code (also behind CSS escapes or comments) are errors (`unsafe-markup`). Comments end where a browser ends them
  (`<!-->`, `--!>`).
- **Size limits:** Gmail's 102 KB clip and the 16 KB `<style>` block limit.
- **Dark mode:** the meta tag and the dark-mode classes.

The findings are compared with an exact known-issues list in `tests/render-matrix.test.ts`, so a new finding fails the
tests. `examples/render-matrix.html` shows every case at 600 / 320 px in light and dark next to its findings. The CLI is
`node scripts/email-lint.mjs email.html`, which prints JSON Lines and exits 1 on errors. The linter runs in linear time,
also on hostile or broken input (a 1 MB file takes well under a second), and lists at most 500 findings per rule. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

The exported HTML follows the usual "bulletproof" email patterns:

- Table-based layout (`role="presentation"`), inline styles, a small `<style>` block with resets and an `@media` rule.
- **Multi-column rows** (`stackOnMobile: true`) are hybrid columns: `display:inline-block` divs with a pixel `max-width`
  (they wrap on narrow screens even without media query support), wrapped in an Outlook-only "ghost" table with fixed
  pixel cells (`<!--[if mso]>`). Rows with `stackOnMobile: false` are plain percentage tables.
- **Outlook (Windows, Word engine)**: `xmlns:v` / `xmlns:o` on `<html>`, `OfficeDocumentSettings` with `PixelsPerInch` 96,
  `mso-line-height-rule:exactly`, a font stack without `-apple-system`, **VML `v:roundrect` buttons** (with the HTML button
  as fallback for every other client), spacers as table cells. A button whose label contains a merge tag (`{{name}}`,
  `*|FNAME|*`, `%%x%%`, …, or your custom `mergeTagSyntax`) gets a table button in Outlook instead (a filled cell with
  padding that grows with the text, square corners, only the text clickable for now: #122), because a VML shape has a
  fixed width and its estimate from the tag text would clip a longer value.
- **Long URLs / words** wrap inside their column instead of widening narrow columns or the email: in the export every run
  of 30+ characters without a space (outside tags; CJK text and merge tags such as `{{order_total}}` excluded) is wrapped
  in `<span style="word-break:break-all;">` (not in trusted Custom HTML, which stays verbatim), and block cells get `overflow-wrap:break-word`. Short tokens (amounts,
  merge tags, brand names) never break, and two-column rows still size to their content on phones. Client notes
  (caniemail, not verified on devices): Outlook for Windows lists `word-break` as supported, `overflow-wrap` unknown;
  Gmail webmail also inserts its own `<wbr>` into long words; Apple Mail / iOS Mail and several apps apply
  `word-wrap:break-word` themselves. Short link text is still more reliable than a pasted long URL.
- **Images** get a pixel `width` attribute computed from the column width (Outlook ignores percentages), `border="0"`,
  `display:block` and a fluid `max-width` style.
- The preheader is hidden and padded with invisible filler characters so the inbox preview does not pull in body text.
- `color-scheme` / `supported-color-schemes` meta, optional dark-mode colors (see Dark mode), configurable `lang` / `dir`,
  and a `role="article"` wrapper with `aria-roledescription="email"` for screen readers.

All conditional comments and VML are generated by the renderer; comments in user HTML are still stripped (see Security notes).
Golden outputs for several designs are in `tests/golden/__output__/` and screenshots in `docs/images/export/`.
Always test in your target clients (e.g. Litmus / Email on Acid).

## Roadmap

- More built-in languages
- Templates gallery & merge-tag picker
- Social / menu / video blocks
- Per-block mobile visibility
- React / Vue wrappers

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it works.

Design direction (owner decisions vs. pending recommendations from the design issues): [docs/REQUIREMENTS-design.md](docs/REQUIREMENTS-design.md) (Japanese).

## License

Mailcraft is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) (`PolyForm-Noncommercial-1.0.0`). It is source-available, not open source in the OSI sense.

- Noncommercial use is free. The license says: "Any noncommercial purpose is a permitted purpose." It also lists personal use (research, experiment, and testing for the benefit of public knowledge, personal study, private entertainment, hobby projects, amateur pursuits, or religious observance, without any anticipated commercial application) and use by any charitable organization, educational institution, public research organization, public safety or health organization, environmental protection organization, or government institution. See the license text for the exact terms.
- Commercial use requires a separate commercial license. Please open an issue at https://github.com/kaaaaakun/mailcraft/issues to get in touch.
- Earlier versions were released under MIT; see [LICENSE-HISTORY.md](LICENSE-HISTORY.md).

This is not legal advice; the text of the license governs.
