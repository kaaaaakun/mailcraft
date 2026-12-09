// @vitest-environment node
/**
 * `mailcraft/react` on the server (Next.js / Remix style): importing the module and rendering to a string must not touch
 * `window` / `document`, and the output is the empty container (the editor mounts in an effect on the client).
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

describe('mailcraft/react SSR', () => {
  it('imports without DOM globals and renders the placeholder container', async () => {
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    const { MailcraftEditor, useMailcraft } = await import('../src/react');
    expect(typeof useMailcraft).toBe('function');
    const html = renderToString(createElement(MailcraftEditor, { className: 'mail', minHeight: 640, locale: 'ja', onChange: () => {} }));
    expect(html).toBe('<div class="mail" data-mailcraft-react="" style="display:flex;flex-direction:column;min-height:640px"></div>');
  });

  it('the built ES / CJS files start with "use client" and import the core from the package (no copy)', async () => {
    // Checked on the sources of the build config (dist/ is not built in unit tests; see tests/bundle.test.ts for the bundle).
    const cfg = (await import('../vite.config?raw')).default as string;
    expect(cfg).toContain(`banner: "'use client';"`);
    expect(cfg).toMatch(/external: \(id: string\) => id === 'mailcraft'/);
  });
});
