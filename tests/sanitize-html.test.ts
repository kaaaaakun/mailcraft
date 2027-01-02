import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { createSampleDesign } from '../src/templates/sample';
import { renderBlockContent, renderHtml } from '../src/core/render';
import { breakLongRuns } from '../src/core/render/wrap';
import { sanitizeRichText } from '../src/core/sanitize';
import { sanitizeHtml } from '../src/core/sanitize-html';
import { HOSTILE } from './helpers/hostile';
import { assertSafe } from './helpers/assertSafe';

const C = (...n: number[]) => String.fromCharCode(...n);

/** Tricky payloads: mXSS, nested svg/math, comments, unclosed tags, entity-encoded schemes, data: URLs, obfuscation. */
export const CORPUS: string[] = [
  ...HOSTILE,
  '<p>ok</p><script>alert(1)</script>',
  '<SCRIPT SRC=//evil.example/x.js></SCRIPT>',
  '<ScRiPt>alert(1)</sCrIpT>',
  '<script/x>alert(1)</script>',
  '<img src=x onerror=alert(1)//',
  '<img src="x" onerror="alert(1)"',
  '<img/src=x/onerror=alert(1)>',
  '<img src=x onerror=alert(1)>',
  '<IMG SRC=javascript:alert(1)>',
  '<a href=" javascript:alert(1)">x</a>',
  '<a href="java&#9;script:alert(1)">x</a>',
  '<a href="java&#x0A;script:alert(1)">x</a>',
  '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">x</a>',
  '<a href="&#x6a;avascript&colon;alert(1)">x</a>',
  '<a href="jav&#x61;script:alert(1)">x</a>',
  '<a href="' + C(1) + 'javascript:alert(1)">x</a>',
  '<a href="' + C(0x200b) + 'javascript:alert(1)">x</a>',
  '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  '<a href="DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
  '<a href=vbscript:msgbox(1)>x</a>',
  '<a href="javascript:alert(1)" href="https://ok.example">x</a>',
  '<a href=https://ok.example onclick=alert(1)>x</a>',
  '<a href="https://ok.example" target=_blank>x</a>',
  '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+">',
  '<img src="data:image/png;base64,iVBORw0KGgo=">',
  '<img src="x" srcset="javascript:alert(1)">',
  '<svg><script>alert(1)</script></svg>',
  '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  '<svg onload=alert(1)>',
  '<svg><foreignObject><img src=x onerror=alert(1)></foreignObject></svg>',
  '<svg><svg><script>alert(1)</script></svg></svg><b>after</b>',
  '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;/mglyph&gt;&lt;img src=1 onerror=alert(1)&gt;">',
  '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  '<style>@import "javascript:alert(1)";</style>',
  '<style><img src="</style><img src=x onerror=alert(1)>">',
  '<title><img src=x onerror=alert(1)></title>',
  '<textarea><img src=x onerror=alert(1)></textarea>',
  '<xmp><img src=x onerror=alert(1)></xmp>',
  '<plaintext><img src=x onerror=alert(1)>',
  '<template><img src=x onerror=alert(1)></template>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<object data="javascript:alert(1)"></object>',
  '<embed src="javascript:alert(1)">',
  '<form action="javascript:alert(1)"><input type=submit formaction=javascript:alert(1)></form>',
  '<button formaction="javascript:alert(1)">x</button>',
  '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
  '<link rel=stylesheet href="javascript:alert(1)">',
  '<base href="javascript:alert(1)//">',
  '<video><source onerror=alert(1)></video>',
  '<details open ontoggle=alert(1)>',
  '<p style="background:url(javascript:alert(1))">x</p>',
  '<p style="background-image:url(https://evil.example/x)">x</p>',
  '<p style="width:expression(alert(1))">x</p>',
  '<p style="color:red;position:fixed;top:0;left:0;width:100%;height:100%">x</p>',
  '<p style="color:&#x72;ed;background:u&#x72;l(javascript:alert(1))">x</p>',
  '<p style="color:\\72 ed;background:\\75 rl(javascript:alert(1))">x</p>',
  '<p style="color:red/*;*/;background:url(x)">x</p>',
  '<p style="font-family:Arial;}</style><script>alert(1)</script>">x</p>',
  '<p style="behavior:url(x.htc);-moz-binding:url(x)">x</p>',
  '<div style="color:rgb(1,2,3);margin:0 auto;padding:10px 20px;text-align:center">ok</div>',
  '<p>unclosed <b>bold <i>italic',
  '<p>a</div></span></b>b',
  '<b><i>cross</b></i>',
  '<div><div><div><div>deep',
  '<p onclick',
  '<p title="unterminated',
  '<a href="https://ok.example"',
  '<',
  '<<script>script>alert(1)<</script>/script>',
  '<scr<script>ipt>alert(1)</scr</script>ipt>',
  '< script>alert(1)</ script>',
  '<p>1 < 2 > 0</p>',
  '<!-- unterminated <script>alert(1)</script>',
  '<!--><script>alert(1)</script>-->',
  '<!---><script>alert(1)</script>-->',
  '<!-- a --!><script>alert(1)</script>',
  '<!--[if IE]><script>alert(1)</script><![endif]-->',
  '<![CDATA[<script>alert(1)</script>]]>',
  '<?php echo 1; ?><b>x</b>',
  '<!DOCTYPE html><html><head><title>t</title><script>alert(1)</script></head><body onload=alert(1)><p>x</p></body></html>',
  '&lt;script&gt;alert(1)&lt;/script&gt;',
  '&#60;script&#62;alert(1)&#60;/script&#62;',
  '<p title="&quot; onmouseover=&quot;alert(1)">x</p>',
  "<p title='\" onmouseover=\"alert(1)'>x</p>",
  '<p title=x onmouseover=alert(1)>x</p>',
  '<p `title=x onmouseover=alert(1)>x</p>',
  '<p onmouseover=alert(1) title=x>x</p>',
  '<P ONMOUSEOVER=alert(1)>x</P>',
  '<p\tonmouseover=alert(1)>x</p>',
  '<p\nonmouseover=alert(1)>x</p>',
  '<p/onmouseover=alert(1)>x</p>',
  '<p ' + C(0x0b) + 'onmouseover=alert(1)>x</p>',
  '<a href="https://ok.example" style="color:red">ok</a><a href="javascript:alert(1)">bad</a>',
  '<table><tr><td onclick=alert(1) background="javascript:alert(1)">x</td></tr></table>',
  '<table><tr><td bgcolor="red;background:url(x)" width="100&quot; onclick=&quot;alert(1)">x</td></tr></table>',
  '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" valign="top" style="padding:10px">layout</td></tr></table>',
  '<font color="red" size="3" face="Arial">f</font>',
  '<font color="red;x" face="a;b">f</font>',
  '<ol start="3" type="a"><li>x</li></ol>',
  '<ol start="javascript:1"><li>x</li></ol>',
  '<p>' + 'a'.repeat(100000) + '</p>',
  '<div>'.repeat(500) + 'x',
  '<'.repeat(2000),
  '<a '.repeat(2000),
  '<p>' + '&'.repeat(1000) + '</p>',
];

describe('sanitizeHtml: allow-list behaviour', () => {
  it('keeps rich-text markup and filters styles / urls', () => {
    const out = sanitizeHtml('<p style="margin:0;color:#333;position:fixed">Hi <b>there</b> <a href="https://x.example" target="_blank">link</a><br><img src="https://x.example/a.png" alt="a" width="50"></p>');
    expect(out).toBe('<p style="margin:0;color:#333">Hi <b>there</b> <a href="https://x.example" target="_blank" rel="noopener noreferrer">link</a><br><img src="https://x.example/a.png" alt="a" width="50"></p>');
  });
  it('drops dangerous containers with their content and unwraps unknown tags', () => {
    expect(sanitizeHtml('a<script>alert(1)</script>b<svg><a>x</a></svg>c<marquee>d</marquee>')).toBe('abcd');
  });
  it('rich profile strips tables, html profile keeps them', () => {
    const t = '<table role="presentation" width="100%"><tr><td align="center" bgcolor="#fff" style="padding:8px">x</td></tr></table>';
    expect(sanitizeHtml(t, 'rich')).not.toContain('<table');
    expect(sanitizeHtml(t, 'html')).toBe('<table role="presentation" width="100%"><tr><td align="center" bgcolor="#fff" style="padding:8px">x</td></tr></table>');
  });
  it('html profile keeps what makes a data table: its role, the scope of a header, a fixed layout', () => {
    const t = '<table role="table" style="table-layout:fixed"><tr><th scope="col">H</th></tr><tr><td>x</td></tr></table>';
    expect(sanitizeHtml(t, 'html')).toBe(t);
    expect(sanitizeHtml('<p role="table">a</p><table role="alert"><tr><td scope="col">x</td><th scope="x">y</th></tr></table>', 'html')).toBe('<p>a</p><table><tr><td>x</td><th>y</th></tr></table>');
  });
  it('closes unclosed tags and drops stray end tags', () => {
    expect(sanitizeHtml('<p>a <b>b</i></p>c</div>')).toBe('<p>a <b>b</b></p>c');
    expect(sanitizeHtml('<div><p>open')).toBe('<div><p>open</p></div>');
  });
  it('is idempotent', () => {
    for (const p of CORPUS) {
      const once = sanitizeHtml(p, 'html');
      expect(sanitizeHtml(once, 'html'), p.slice(0, 80)).toBe(once);
      const r = sanitizeHtml(p, 'rich');
      expect(sanitizeHtml(r, 'rich'), p.slice(0, 80)).toBe(r);
    }
  });
  it('never throws on non-strings', () => {
    for (const v of [undefined, null, 1, {}, []]) expect(sanitizeHtml(v as any)).toBe('');
  });
  it('sanitizeRichText (editor canvas) is the same implementation', () => {
    for (const p of CORPUS.slice(0, 60)) expect(sanitizeRichText(p)).toBe(sanitizeHtml(p, 'rich'));
  });
});

describe('sanitizeHtml: tricky payload corpus', () => {
  for (const profile of ['rich', 'html'] as const) {
    it(`${profile}: output is safe and balanced for all ${CORPUS.length} payloads`, () => {
      for (const p of CORPUS) {
        const out = sanitizeHtml(p, profile);
        assertSafe(`<table><tr><td>${out}</td></tr></table>`, `${profile}: ${p.slice(0, 120)}`);
      }
    });
  }
});

describe('canvas / export parity', () => {
  it('renderBlockContent (canvas) and renderHtml (export) emit identical block markup for every payload', () => {
    for (const p of CORPUS.slice(0, 90)) {
      for (const type of ['text', 'html'] as const) {
        const b: any = createBlock(type);
        b.html = p;
        const canvas = renderBlockContent(b);
        const d = createDesign();
        const r = createRow([1]);
        r.columns[0].blocks.push(b);
        d.rows.push(r);
        // the export only adds the documented break-all spans around long runs (render/wrap.ts, issue #70)
        expect(renderHtml(d), `${type}: ${p.slice(0, 80)}`).toContain(breakLongRuns(canvas));
        // what the browser makes of the canvas markup is itself stable under another sanitize pass
        const el = document.createElement('div');
        el.innerHTML = canvas;
        expect(el.querySelector('script,iframe,object,embed,style,svg,math,form,input'), p.slice(0, 80)).toBeNull();
        for (const e of Array.from(el.querySelectorAll('*'))) for (const a of Array.from(e.attributes)) expect(a.name.startsWith('on')).toBe(false);
      }
    }
  });

  it('text blocks never keep tables; html blocks keep tables', () => {
    const t = '<table><tr><td style="padding:4px">x</td></tr></table>';
    const tb: any = createBlock('text'); tb.html = t;
    const hb: any = createBlock('html'); hb.html = t;
    expect(renderBlockContent(tb)).not.toContain('<table');
    expect(renderBlockContent(hb)).toContain('<table');
  });
});

describe('trustedHtml option', () => {
  const mk = (type: 'text' | 'html') => {
    const b: any = createBlock(type);
    b.html = '<p onclick="x()">hi</p><script>1</script>';
    const d = createDesign();
    const r = createRow([1]);
    r.columns[0].blocks.push(b);
    d.rows.push(r);
    return d;
  };
  it('default sanitizes the html block', () => {
    expect(renderHtml(mk('html'))).not.toContain('<script');
    expect(renderHtml(mk('html'))).not.toContain('onclick');
  });
  it('trustedHtml: true emits the html block verbatim', () => {
    expect(renderHtml(mk('html'), { trustedHtml: true })).toContain('<script>1</script>');
  });
  it('trustedHtml never affects text blocks', () => {
    const out = renderHtml(mk('text'), { trustedHtml: true });
    expect(out).not.toContain('<script');
    expect(out).not.toContain('onclick');
  });
  it('sample design exports contain no sanitizer losses', () => {
    const html = renderHtml(createSampleDesign());
    expect(html).toContain('<b>AUTUMN20</b>');
    expect(html).toContain('<a href="{{unsubscribe_url}}" style="color:inherit;text-decoration:underline">');
  });
});

describe('attribute character references (HTML-spec compatible decoding)', () => {
  const href = (h: string) => /href="([^"]*)"/.exec(sanitizeHtml(`<a href="${h}">x</a>`, 'html'))?.[1] ?? null;
  const parsedHref = (h: string) => {
    const el = document.createElement('div');
    el.innerHTML = sanitizeHtml(`<a href="${h}">x</a>`, 'html');
    return el.querySelector('a')?.getAttribute('href') ?? null;
  };
  /** Raw `&` in URLs must survive exactly as a browser would read the original attribute. */
  const URLS: [string, string][] = [
    ['https://example.com/s?q=mail&num=20', 'https://example.com/s?q=mail&num=20'],
    ['https://example.com/u?id=1&tab=billing', 'https://example.com/u?id=1&tab=billing'],
    ['https://example.com/p?min=1&gt=100&period=7', 'https://example.com/p?min=1&gt=100&period=7'],
    ['https://example.com/a?x=1&copy=2&amp=3&lt=4', 'https://example.com/a?x=1&copy=2&amp=3&lt=4'],
    ['https://example.com/a?x=1&ampfoo', 'https://example.com/a?x=1&ampfoo'],
    ['https://example.com/a?x=1&amp;y=2', 'https://example.com/a?x=1&y=2'],
    ['https://example.com/a?x=1&colon=2&NewLine=3&Tab=4', 'https://example.com/a?x=1&colon=2&NewLine=3&Tab=4'],
  ];
  for (const [input, expected] of URLS) {
    it(`keeps ${input}`, () => {
      expect(parsedHref(input)).toBe(expected);
      // and matches what the browser itself makes of the unsanitized attribute
      const raw = document.createElement('div');
      raw.innerHTML = `<a href="${input}">x</a>`;
      expect(raw.querySelector('a')!.getAttribute('href')).toBe(expected);
    });
  }
  it('keeps raw & in img src', () => {
    const el = document.createElement('div');
    el.innerHTML = sanitizeHtml('<img src="https://cdn.example.com/i.png?w=1&sol=2">', 'html');
    expect(el.querySelector('img')!.getAttribute('src')).toBe('https://cdn.example.com/i.png?w=1&sol=2');
  });
  it('still decodes scheme obfuscations before validating', () => {
    for (const h of ['jav&#x09;ascript:alert(1)', '&#106;avascript:alert(1)', '&#106avascript:alert(1)', 'javascript&colon;alert(1)', 'java&Tab;script:alert(1)', 'java&NewLine;script:alert(1)', '&#x0000000000006a;avascript:alert(1)', 'jav&#0000000097;script:alert(1)']) {
      expect(href(h), h).toBeNull();
    }
  });
  it('legacy names without ; decode only when not followed by = or alphanumeric', () => {
    const title = (t: string) => { const el = document.createElement('div'); el.innerHTML = sanitizeHtml(`<p title="${t}">x</p>`); return el.querySelector('p')!.getAttribute('title'); };
    for (const t of ['a &amp b', 'a&lt;b', '&copy 2026', '&eacute;t&eacute;', '&notanentity; &x', 'a&amp=b', '&#128;', '&#0;']) {
      const raw = document.createElement('div');
      raw.innerHTML = `<p title="${t}">x</p>`;
      expect(title(t), t).toBe(raw.querySelector('p')!.getAttribute('title'));
    }
  });
  it('an unknown named reference is never decoded later by the browser', () => {
    // `&colon` (no ;) is not a reference for browsers either, so the URL is a harmless relative-looking string → dropped
    expect(href('javascript&colon alert(1)')).toBeNull();
    expect(sanitizeHtml('<a href="https://x.example/&foo;">x</a>')).toContain('href="https://x.example/&amp;foo;"');
  });
});

describe('html block: what the default sanitizer strips (documented in README / PR)', () => {
  const html = (h: string) => sanitizeHtml(h, 'html');
  it('drops MSO conditional comments with their content', () => {
    expect(html('a<!--[if mso]><table><tr><td>x</td></tr></table><![endif]-->b')).toBe('ab');
  });
  it('drops <style> with its content, and class / id attributes', () => {
    expect(html('<style>.x{color:red}</style><p class="x" id="y">t</p>')).toBe('<p>t</p>');
  });
  it('drops cid:, relative and foreign merge-tag URLs; keeps {{x}} / *|X|* / %%x%% (whole tag or tag + path)', () => {
    expect(html('<img src="cid:logo@x">')).toBe('');
    expect(html('<img src="images/a.png">')).toBe('');
    for (const u of ['[unsubscribe]', '{% unsub %}', '$unsub$']) expect(html(`<a href="${u}">u</a>`)).toBe('<a>u</a>');
    for (const u of ['{{unsubscribe_url}}', '*|UNSUB|*', '%%unsubscribe%%', '{{site_url}}/blog', '*|ARCHIVE|*?x=1']) expect(html(`<a href="${u}">u</a>`)).toBe(`<a href="${u}">u</a>`);
  });
  it('a merge tag never smuggles a scheme or a protocol-relative host into a URL', () => {
    for (const u of ['{{x}}javascript:alert(1)', '{{x}}//evil.test', '{{x}}/\\evil.test', '*|X|*javascript:alert(1)', '%%x%%data:text/html,x', '{{#if a}}javascript:alert(1){{/if}}', '{{x}}{{y}}:z', '{{x}} javascript:x', '{{#if x}}//evil{{/if}}']) {
      expect(html(`<a href="${u}">u</a>`), u).toBe('<a>u</a>');
    }
    expect(html('<a href="https://e.test/?u={{id}}&amp;m=*|EMAIL|*">u</a>')).toBe('<a href="https://e.test/?u={{id}}&amp;m=*|EMAIL|*">u</a>');
  });
  it('keeps the real-world ESP forms: triple braces, query / host continuations, conditionals, filters with quotes', () => {
    // Postmark, SendGrid / Handlebars, Mailchimp, HubSpot unsubscribe forms + common continuations
    for (const u of ['{{{ pm:unsubscribe }}}', '{{{unsubscribe}}}', '*|UNSUB|*', '{{ unsubscribe_link }}', '{{url}}&amp;utm=1', '{{base}}.example.com/x', '{{#if vip}}https://a.test{{else}}https://b.test{{/if}}', '{{ url | default: &quot;https://a.test&quot; }}', '{{x}}{{y}}']) {
      expect(html(`<a href="${u}">u</a>`), u).toBe(`<a href="${u}">u</a>`);
    }
  });
});
