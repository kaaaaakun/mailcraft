/** scripts/email-lint.mjs: every rule fires on a broken snippet and stays quiet on the fixed one. */
import { describe, expect, it } from 'vitest';
import lintSource from '../scripts/email-lint.mjs?raw';
import { lintEmail, classifyUrl, RULES, GMAIL_CLIP, STYLE_BLOCK_MAX } from '../scripts/email-lint.mjs';

const HEAD = '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>T</title>';
const doc = (body: string, head = '') => `<!DOCTYPE html><html lang="en"><head>${HEAD}${head}</head><body>${body}</body></html>`;
const T = (inner: string, attrs = 'role="presentation" cellpadding="0" cellspacing="0" border="0"') => `<table ${attrs}><tr><td>${inner}</td></tr></table>`;
const rules = (html: string) => lintEmail(html).findings.map((f) => `${f.rule}/${f.severity}`);

describe('email-lint', () => {
  it('a clean document has no findings', () => {
    expect(lintEmail(doc(T('<img src="https://x.test/a.png" alt="" width="10" style="display:block">'))).findings).toEqual([]);
  });

  it('document basics', () => {
    expect(rules('<html><head></head><body></body></html>')).toEqual(expect.arrayContaining(['doctype/error', 'html-lang/warn', 'meta-charset/error', 'meta-viewport/warn', 'title/warn']));
    expect(rules(doc('').replace('<title>T</title>', '<title> </title>'))).toEqual(['title/warn']);
  });

  it('tag balance in the normal and the Outlook view', () => {
    expect(rules(doc('<div><span></div>'))).toContain('tag-balance/error');
    expect(rules(doc('<div>'))).toContain('tag-balance/error');
    expect(rules(doc('</p>'))).toContain('tag-balance/error');
    // balanced only when both views are read: <table> for Outlook, <div> for the rest
    expect(rules(doc('<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]--><!--[if !mso]><!--><div><!--<![endif]-->x<!--[if mso]></td></tr></table><![endif]--><!--[if !mso]><!--></div><!--<![endif]-->'))).toEqual([]);
    const outlookOnlyBroken = rules(doc('<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->x'));
    expect(outlookOnlyBroken).toEqual(['tag-balance/error']);
    expect(lintEmail(doc('<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->x')).findings[0]?.message).toMatch(/Outlook view/);
  });

  it('conditional comments', () => {
    expect(rules(doc('<!--[if mso]>x'))).toContain('conditional-comment/error');
    expect(rules(doc('x<![endif]-->'))).toContain('conditional-comment/error');
    expect(rules(doc('<!--[if mso]><!--[if mso]>x<![endif]-->'))).toContain('conditional-comment/error');
    expect(rules(doc('<!--[if !mso]>x<!--<![endif]-->'))).toContain('conditional-comment/error');
    expect(rules(doc('<!-- a plain comment <div> -->'))).toEqual([]);
  });

  it('ids, size, <style> blocks and CSS support', () => {
    expect(rules(doc('<p id="a"></p><p id="a"></p>'))).toEqual(['duplicate-id/warn']);
    expect(rules(doc('x'.repeat(GMAIL_CLIP)))).toContain('gmail-clip/error');
    expect(rules(doc('x'.repeat(Math.ceil(GMAIL_CLIP * 0.92))))).toContain('gmail-clip/warn');
    expect(rules(doc('', `<style>${'a{}'.repeat(STYLE_BLOCK_MAX)}</style>`))).toContain('style-block-size/error');
    expect(rules(doc('', '<style>@import url(x.css);a{color:var(--c)}</style>'))).toEqual(['css-unsupported/warn', 'css-unsupported/warn']);
    expect(rules(doc('<div style="display:flex"></div><div style="display: inline-grid"></div><div style="position:absolute"></div>'))).toEqual(['css-unsupported/error', 'css-unsupported/error', 'css-unsupported/error']);
    expect(rules(doc('<div style="float:left;width:calc(1px + 2px)"></div>'))).toEqual(['css-unsupported/warn', 'css-unsupported/warn']);
    expect(rules(doc('<div style="position:relative;display:block"></div>'))).toEqual([]);
    // Outlook-only markup may use Word-only CSS
    expect(rules(doc('<!--[if mso]><div style="display:flex"></div><![endif]-->'))).toEqual([]);
  });

  it('images', () => {
    expect(rules(doc('<img src="https://x.test/a.png">'))).toEqual(['img-display/warn', 'img-alt/error', 'img-width/warn']);
    expect(rules(doc('<img src="http://x.test/a.png" alt="" width="1" style="display:block">'))).toEqual(['img-src/warn']);
    expect(rules(doc('<img src="javascript:x" alt="" width="1" style="display:block">'))).toEqual(['img-src/error']);
    expect(rules(doc('<img src="{{logo}}" alt="" width="1" style="display:block">'))).toEqual([]);
  });

  it('links: https, mailto, tel, sms, anchors and merge tags are fine; http / relative warn; unsafe schemes error', () => {
    for (const ok of ['https://a.test', 'mailto:a@b.test', 'tel:+1', 'sms:+1', 'SMS:+1', '#top', '{{url}}', '{{ url | default: "https://a.test" }}', '*|ARCHIVE|*', '%%view_url%%', 'https://a.test/?u={{id}}']) {
      expect(classifyUrl(ok), ok).toBe('ok');
    }
    expect(classifyUrl('http://a.test')).toBe('http');
    expect(classifyUrl('/path')).toBe('relative');
    expect(classifyUrl('')).toBe('empty');
    for (const bad of ['javascript:x', ' JaVaScRiPt:x', 'java\tscript:x', 'vbscript:x', 'file:///x', '//evil.test', 'javascript:{{x}}']) expect(classifyUrl(bad), bad).toBe('unsafe');
    expect(rules(doc('<a href="javascript:x">x</a><a href="data:text/html,x">x</a>'))).toEqual(['link-href/error', 'link-href/error']);
    expect(rules(doc('<a href="http://a.test">x</a><a href="#">x</a><a>x</a><a name="n"></a>'))).toEqual(['link-href/warn', 'link-href/warn', 'link-href/warn']);
  });

  it('layout tables vs data tables', () => {
    expect(rules(doc('<table><tr><td></td></tr></table>'))).toEqual(['table-role/warn', 'table-attrs/warn']);
    expect(rules(doc('<table><tr><th>H</th></tr></table>'))).toEqual([]);
    expect(rules(doc('<table role="table"><tr><td></td></tr></table>'))).toEqual([]);
    // a <th> in a nested table does not make the outer one a data table
    expect(rules(doc(`<table><tr><td>${'<table><tr><th>H</th></tr></table>'}</td></tr></table>`))).toEqual(['table-role/warn', 'table-attrs/warn']);
  });

  const vml = (href: string, label: string, htmlHref = href, htmlLabel = label, fill = ' fillcolor="#00f"') =>
    doc(`<!--[if mso]><v:roundrect href="${href}"${fill}><center>${label}</center></v:roundrect><![endif]--><!--[if !mso]><!--><a href="${htmlHref}">${htmlLabel}</a><!--<![endif]-->`);

  it('VML buttons match the HTML button', () => {
    expect(rules(vml('https://a.test', 'Buy'))).toEqual([]);
    expect(rules(vml('https://a.test', 'Buy', 'https://b.test'))).toEqual(['vml-button/error']);
    expect(rules(vml('https://a.test', 'Buy', undefined, 'Sell'))).toEqual(['vml-button/error']);
    expect(rules(vml('https://a.test', 'Buy', undefined, undefined, ''))).toEqual(['vml-button/error']);
    expect(rules(vml('https://a.test', ' '))).toEqual(['vml-button/error']);
    expect(rules(vml('#', 'Buy'))).toEqual(['link-href/warn', 'link-href/warn']);
    expect(rules(vml('{{u}}', '{{label}}'))).toEqual(['vml-merge-label/warn']);
    expect(rules(doc('<!--[if mso]><v:roundrect href="https://a.test" fillcolor="#00f"><center>Buy</center></v:roundrect><![endif]-->'))).toEqual(['vml-button/error']);
  });

  it('dark mode', () => {
    const css = '<style>@media (prefers-color-scheme:dark){.mc-dk0{color:#fff}.mc-dk1{color:#fff}}</style>';
    expect(rules(doc('<p class="mc-dk0 mc-dk2"></p>', css))).toEqual(['dark-meta/warn', 'dark-outlook/warn', 'dark-class/warn', 'dark-class/error']);
    expect(rules(doc('<p class="mc-dk0"></p>', '<meta name="color-scheme" content="light dark"><style>@media (prefers-color-scheme:dark){.mc-dk0{color:#fff}}[data-ogsc] .mc-dk0{color:#fff}</style>'))).toEqual([]);
  });

  it('bgcolor', () => {
    expect(rules(doc(T('', 'role="presentation" cellpadding="0" cellspacing="0" border="0" style="background-color:#fff"')))).toEqual(['bgcolor/warn']);
    expect(rules(doc(T('', 'role="presentation" cellpadding="0" cellspacing="0" border="0" bgcolor="#fff" style="background-color:#fff"')))).toEqual([]);
  });

  it('every rule id the linter emits is documented in RULES', () => {
    const used = new Set([...lintSource.matchAll(/rule: '([\w-]+)'/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(Object.keys(RULES).sort());
  });
});
