/**
 * Editor-side normalisation of the rich-text HTML that contenteditable produces. Runs on top of `sanitizeRichText`
 * (which handles safety); this only removes noise so the stored design stays tidy.
 */
export function cleanRichHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  for (const el of Array.from(doc.body.querySelectorAll('*'))) {
    if (el.hasAttribute('style') && !(el.getAttribute('style') ?? '').trim()) el.removeAttribute('style');
    if (el.tagName === 'A') el.removeAttribute('tabindex'); // editor-only (links are not tabbable inside the canvas)
    // Stray empty paragraphs left behind by list commands. A deliberate blank line is `<p><br></p>` and has a child.
    if (el.tagName === 'P' && el.childNodes.length === 0) el.remove();
  }
  return doc.body.innerHTML;
}

/**
 * Pasted markup adopts the block's own look: comments and style / class / id attributes are dropped, and paragraphs get
 * `margin:0` like the paragraphs of a default text block.
 */
export function normalizePasted(root: DocumentFragment): void {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.parentNode?.removeChild(c));
  root.querySelectorAll<HTMLElement>('*').forEach((el) => {
    el.removeAttribute('style');
    el.removeAttribute('class');
    el.removeAttribute('id');
    if (el.tagName === 'P') el.setAttribute('style', 'margin:0');
  });
}

/** Character offset of the caret/selection end inside `el`, or null when the selection is elsewhere. */
export function caretOffset(el: HTMLElement): number | null {
  const sel = el.ownerDocument.defaultView?.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.endContainer)) return null;
  const pre = r.cloneRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.endContainer, r.endOffset);
  return pre.toString().length;
}

/** Put the caret at a character offset (clamped to the text length). */
export function setCaretOffset(el: HTMLElement, offset: number): void {
  const doc = el.ownerDocument;
  const sel = doc.defaultView?.getSelection();
  if (!sel) return;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = offset;
  let node = walker.nextNode();
  let last: Node | null = null;
  const range = doc.createRange();
  while (node) {
    const len = node.textContent?.length ?? 0;
    last = node;
    if (left <= len) { range.setStart(node, left); range.collapse(true); sel.removeAllRanges(); sel.addRange(range); return; }
    left -= len;
    node = walker.nextNode();
  }
  if (last) range.setStart(last, last.textContent?.length ?? 0);
  else range.setStart(el, 0);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * True when a text editable shows nothing the reader would see: no text (whitespace / `<br>` / empty `<p>` only) and no
 * image, list item or rule. Drives the placeholder (`data-empty`); the placeholder text itself lives in an attribute and a
 * CSS `::before`, so it is never part of `innerHTML`, the design or the export.
 */
export function isEmptyRich(el: Element): boolean {
  return !(el.textContent ?? '').replace(/[\s​﻿]/g, '') && !el.querySelector('img, li, hr');
}

export type LinkInputResult = { ok: true; url: string } | { ok: false; reason: 'empty' | 'unsafe' };

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const EMAIL = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/;
const BARE_DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i;

/**
 * Turn what a person typed into the link popover into a URL, or say why it cannot be used. `name@example.com` becomes a
 * `mailto:` link and `example.com/path` gets `https://`; everything is then checked with the same `safeUrl` rules as the
 * exporter (http(s) / mailto / tel / sms / `#` / `/path` / `{{merge_tag}}`), so `javascript:` and friends are refused here too.
 */
export function normalizeLinkInput(raw: string, safe: (u: string) => string): LinkInputResult {
  let v = raw.trim();
  if (!v) return { ok: false, reason: 'empty' };
  if (EMAIL.test(v)) v = `mailto:${v}`;
  else if (BARE_DOMAIN.test(v)) v = `https://${v}`; // (checked before HAS_SCHEME: `example.com:8080` is not a scheme)
  else if (!HAS_SCHEME.test(v) && /^www\./i.test(v)) v = `https://${v}`;
  const url = safe(v);
  return url ? { ok: true, url } : { ok: false, reason: 'unsafe' };
}

/**
 * Remove the inline color that `foreColor` applied with the marker color `marker` (used to reset text to the block's default
 * color: the browser wraps exactly the selected text, then the marker is stripped again). Works for both `<span style>` and
 * `<font color>` output. Returns how many elements were touched.
 */
export function stripColor(root: Element, marker: { hex: string; rgb: string }): number {
  let n = 0;
  root.querySelectorAll<HTMLElement>('font[color]').forEach((f) => {
    if ((f.getAttribute('color') ?? '').toLowerCase() !== marker.hex) return;
    f.removeAttribute('color'); n++;
    if (!f.attributes.length) f.replaceWith(...Array.from(f.childNodes));
  });
  root.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
    const c = el.style.color.replace(/\s+/g, '').toLowerCase();
    if (c !== marker.rgb && c !== marker.hex) return;
    el.style.removeProperty('color'); n++;
    if (!(el.getAttribute('style') ?? '').trim()) el.removeAttribute('style');
    if (el.tagName === 'SPAN' && !el.attributes.length) el.replaceWith(...Array.from(el.childNodes));
  });
  return n;
}
