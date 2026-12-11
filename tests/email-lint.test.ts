/** scripts/email-lint.mjs: every rule fires on a broken snippet and stays quiet on the fixed one. */
import { describe, expect, it } from 'vitest';
import lintSource from '../scripts/email-lint.mjs?raw';
import { lintEmail, classifyUrl, decodeEntities, hasMergeTag, RULES, GMAIL_CLIP, STYLE_BLOCK_MAX } from '../scripts/email-lint.mjs';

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
    expect(rules(doc('<table><tr><td><table><tr><th>H</th></tr></table></td></tr></table>'))).toEqual(['table-role/warn', 'table-attrs/warn']);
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

  // ---- issue #113 ----
  it('active content is an error (unsafe-markup), in both views', () => {
    for (const bad of [
      '<script>alert(1)</script>', '<iframe src="https://a.test"></iframe>', '<object data="x"></object>', '<embed src="x">',
      '<form action="https://a.test"></form>', '<img src="https://a.test/a.png" alt="" width="1" style="display:block" onerror="alert(1)">',
      '<div ONCLICK="x"></div>', '<iframe srcdoc="x"></iframe>', '<button formaction="https://a.test">x</button>',
      '<div style="width:expression(alert(1))"></div>', '<div style="behavior:url(x.htc)"></div>',
      '<!--[if mso]><script>x</script><![endif]-->',
    ]) expect(rules(doc(bad)), bad).toContain('unsafe-markup/error');
    expect(rules(doc('', '<meta http-equiv="refresh" content="0;url=https://a.test">'))).toEqual(['unsafe-markup/error']);
    expect(rules(doc('', '<style>a{behavior:url(x.htc)}</style>'))).toEqual(['unsafe-markup/error']);
    // ordinary markup is not flagged
    expect(rules(doc('', '<meta http-equiv="X-UA-Compatible" content="IE=edge">'))).toEqual([]);
    expect(rules(doc('<p data-onclick="x" title="javascript: the language">x</p>'))).toEqual([]);
  });

  it('URLs written with character references are decoded first', () => {
    expect(decodeEntities('&#106;ava&#x73;cript&colon;x&amp;y')).toBe('javascript:x&y');
    expect(decodeEntities('&#x6A&#97vascript:')).toBe('javascript:'); // numeric references without ";"
    expect(decodeEntities('&unknown; &#0; &#xD800;')).toBe('&unknown; � �');
    expect(decodeEntities('plain')).toBe('plain');
    for (const href of ['&#106;avascript:alert(1)', 'java&#x73;cript:alert(1)', 'javascript&colon;alert(1)', 'jav&Tab;ascript:x', '&#x64;ata:text/html,x']) {
      expect(rules(doc(`<a href="${href}">x</a>`)), href).toEqual(['link-href/error']);
    }
    expect(rules(doc('<a href="https://a.test/?a=1&amp;b=2">x</a>'))).toEqual([]);
  });

  it('merge tags are found in linear time, as the old /\\{\\{[^}]*\\}\\}|…/ pattern did', () => {
    for (const s of ['{{x}}', '{{ x | default: "y" }}', '*|FNAME|*', '%%first%%', '{$x}', '[[x]]', 'a{{{x}}', '{{{{x}}']) expect(hasMergeTag(s), s).toBe(true);
    for (const s of ['', '{{x}', '{x}}', '*|x', '%%x', '{{x}y}}', '[[x]', 'x']) expect(hasMergeTag(s), s).toBe(false);
  });

  it('CSS in <style> blocks is checked like style attributes', () => {
    expect(rules(doc('', '<style>.a{display:flex}.b{ position : fixed }</style>'))).toEqual(['css-unsupported/error', 'css-unsupported/error']);
    expect(rules(doc('', '<style>.a{float:left;width:calc(1px + 2px)}</style>'))).toEqual(['css-unsupported/warn', 'css-unsupported/warn']);
    expect(rules(doc('', '<style>.a{background:#fff url(x.png)}</style>'))).toEqual(['css-unsupported/warn']);
    expect(rules(doc('', '<style>@media (max-width:600px){.a{display:block!important;width:100%!important}}</style>'))).toEqual([]);
    // Outlook-only blocks may use Word CSS
    expect(rules(doc('', '<!--[if mso]><style>.a{display:flex}</style><![endif]-->'))).toEqual([]);
  });

  it('bgcolor: any CSS background color, not only hex', () => {
    for (const bg of ['background-color:rgb(255,0,0)', 'background-color: hsl(0 0% 100%)', 'background:red', 'background:#fff url(x.png) no-repeat', 'background-color:#FFF !important']) {
      expect(rules(doc(T('', `role="presentation" cellpadding="0" cellspacing="0" border="0" style="${bg}"`))), bg).toContain('bgcolor/warn');
    }
    for (const bg of ['background-color:transparent', 'background:none', 'background-color:inherit']) {
      expect(rules(doc(T('', `role="presentation" cellpadding="0" cellspacing="0" border="0" style="${bg}"`))), bg).not.toContain('bgcolor/warn');
    }
  });

  it('img-display: images inline in a line of text, or display:inline*, are fine', () => {
    expect(rules(doc('<p>Rated <img src="https://a.test/s.png" alt="5 stars" width="60"> by readers</p>'))).toEqual([]);
    expect(rules(doc('<p><b>New</b> <img src="https://a.test/s.png" alt="" width="16"></p>'))).toEqual([]);
    expect(rules(doc('<img src="https://a.test/s.png" alt="" width="16" style="display:inline-block">'))).toEqual([]);
    expect(rules(doc(T('<a href="https://a.test"><img src="https://a.test/s.png" alt="" width="16"></a>')))).toEqual(['img-display/warn']);
  });

  it('cid: images (MIME-embedded) are fine', () => {
    expect(classifyUrl('cid:logo@example')).toBe('ok');
    expect(rules(doc('<img src="cid:logo" alt="" width="1" style="display:block">'))).toEqual([]);
  });

  it('end tags HTML lets you omit are a warning; a tag that never ends is an error', () => {
    expect(rules(doc('<p>a<p>b'))).toEqual(['tag-balance/warn', 'tag-balance/warn']);
    expect(rules(doc('<ul><li>a<li>b</ul>'))).toEqual(['tag-balance/warn', 'tag-balance/warn']);
    expect(rules(doc(T('a</td><td>b', 'role="presentation" cellpadding="0" cellspacing="0" border="0"').replace('</td></tr>', '</tr>')))).toEqual(['tag-balance/warn']);
    expect(rules(doc('<p>a<div>b</div></p>'))).toContain('tag-balance/error'); // </p> after the <div> closed it: no open <p>
    expect(rules(doc('<div><span></div>'))).toContain('tag-balance/error');
    const r = lintEmail(doc('x<a href="https://a.test" title="never closed'));
    expect(r.findings.map((x) => `${x.rule}/${x.severity}`)).toContain('tag-balance/error');
    expect(r.findings.find((x) => x.rule === 'tag-balance')?.message).toMatch(/not terminated/);
  });

  it('comments end where the HTML tokenizer ends them (PR #117 review M2)', () => {
    // `<!-->` / `<!--->` are whole comments and `--!>` closes one: the markup after them is live in a browser
    expect(rules(doc('<!--><script>alert(1)</script><!-- -->'))).toEqual(['unsafe-markup/error']);
    expect(rules(doc('<!---><script>alert(1)</script>'))).toEqual(['unsafe-markup/error']);
    expect(rules(doc('<!-- a --!><img src="https://a.test/x.png" alt="" width="1" style="display:block" onerror="alert(1)"><!-- b -->'))).toEqual(['unsafe-markup/error']);
    expect(rules(doc('<!-- <script>x</script> --><!-- a -- b -->'))).toEqual([]);
  });

  it('numeric references with any number of leading zeros decode as in a browser (PR #117 review M3)', () => {
    expect(decodeEntities('&#x000000006a;&#0000000000106;')).toBe('jj');
    expect(decodeEntities(`&#x${'0'.repeat(1000)}41;`)).toBe('A');
    expect(decodeEntities('&#x0000110000;&#99999999;')).toBe('��'); // out of range
    for (const href of ['&#x000000006a;avascript:x', '&#0000000000106;avascript:x']) expect(rules(doc(`<a href="${href}">x</a>`)), href).toEqual(['link-href/error']);
  });

  it('script URLs in other URL attributes are unsafe-markup (PR #117 review m1)', () => {
    for (const html of [
      '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
      '<svg><a href="#x"><animate attributeName="href" values="https://a.test;javascript:alert(1)"/></a></svg>',
      '<svg><a href="#x"><set attributeName="xlink:href" to="javascript:alert(1)"/></a></svg>',
      '<!--[if mso]><v:rect href="javascript:alert(1)"></v:rect><![endif]-->',
      T('x', 'role="presentation" cellpadding="0" cellspacing="0" border="0" background="javascript:alert(1)"'),
      '<img src="https://a.test/a.png" srcset="https://a.test/a.png 1x, javascript:alert(1) 2x" alt="" width="1" style="display:block">',
    ]) expect(rules(doc(html)), html).toContain('unsafe-markup/error');
    expect(rules(doc('<img src="https://a.test/a.png" srcset="https://a.test/a.png 1x, https://a.test/b.png 2x" alt="" width="1" style="display:block">'))).toEqual([]);
    expect(rules(doc(T('x', 'role="presentation" cellpadding="0" cellspacing="0" border="0" background="https://a.test/bg.png"')))).toEqual([]);
  });

  it('CSS escapes and comments do not hide expression() (PR #117 review n2)', () => {
    expect(rules(doc('<p style="width:\\65 xpression(alert(1))">x</p>'))).toContain('unsafe-markup/error');
    expect(rules(doc('<p style="width:expr/**/ession(alert(1))">x</p>'))).toContain('unsafe-markup/error');
    expect(rules(doc('<p style="color:red/* a comment */">x</p>'))).toEqual([]);
  });

  it('attribute names like constructor / __proto__ are read like any other (PR #117 review n1)', () => {
    expect(rules(doc('<p constructor="x" __proto__="y" onclick="alert(1)">x</p>'))).toEqual(['unsafe-markup/error']);
  });

  it('every rule id the linter emits is documented in RULES', () => {
    const used = new Set([...lintSource.matchAll(/rule: '([\w-]+)'/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(Object.keys(RULES).sort());
  });
});
