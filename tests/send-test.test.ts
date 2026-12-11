import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createSampleDesign, defineBlocks, renderPlainText, SendTestError, type EditorInstance, type SendTestOptions, type SendTestRequest } from '../src';
import {
  checkSendTestRequest, cleanDomains, cleanSubject, disallowedRecipients, maxRecipientsOf, normalizeAddress, parseRecipients, SEND_TEST_COOLDOWN_MS,
} from '../src/editor/send-test';
import { createSendTestHost, createSendTestProxy, sendTestCaps, SEND_TEST_HOST_DEADLINE_MS, SEND_TEST_HOST_METHODS } from '../src/embed/send-test-proxy';
import { HOST_METHODS } from '../src/embed/frame';
import { destroyLiveEditors } from './setup/editor-registry';
import { productCard } from '../examples/plugins/acme-product-card';

afterEach(destroyLiveEditors);
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 6; i++) await tick(); };

// ---------------------------------------------------------------- pure
describe('send test: addresses, domains, request check', () => {
  it('addresses: trimmed, domain lower-cased; junk rejected', () => {
    expect(normalizeAddress('  Ann@Example.COM ')).toBe('Ann@example.com');
    for (const bad of ['', 'ann', '@example.com', 'ann@', 'ann@example', 'a b@example.com', 'a@ex ample.com', 'a"b@example.com', '<a@example.com>', 'a@-x.com', 'a@x\u0000.com', 'x'.repeat(65) + '@a.com', 42])
      expect(normalizeAddress(bad), String(bad)).toBeNull();
  });

  it('a typed list: commas / semicolons / spaces / new lines, angle brackets, duplicates (any case)', () => {
    expect(parseRecipients('a@example.com, <b@example.com>;\nA@EXAMPLE.com  nope c@x.org')).toEqual({ valid: ['a@example.com', 'b@example.com', 'c@x.org'], invalid: ['nope'] });
  });

  it('allowed domains: cleaned, subdomains included, look-alikes not', () => {
    const allowed = cleanDomains(['@Example.com.', 'bad domain', 42, 'team.io', 'example.com']);
    expect(allowed).toEqual(['example.com', 'team.io']);
    expect(disallowedRecipients(['a@example.com', 'b@mail.example.com', 'c@evilexample.com', 'd@example.com.evil.io', 'e@TEAM.io'], allowed)).toEqual(['c@evilexample.com', 'd@example.com.evil.io']);
    expect(disallowedRecipients(['x@anything.org'], [])).toEqual([]);
  });

  it('subject is one plain line; recipient cap 1..20 (default 5)', () => {
    expect(cleanSubject(' Hi\n‮there\u0000 ')).toBe('Hi there');
    expect(cleanSubject('x'.repeat(999))).toHaveLength(250);
    expect([maxRecipientsOf(undefined), maxRecipientsOf({ maxRecipients: 0 }), maxRecipientsOf({ maxRecipients: 99 }), maxRecipientsOf({ maxRecipients: 3.7 })]).toEqual([5, 1, 20, 3]);
  });

  it('recipients: duplicates are dropped before counting, too many is an error (never cut), invisible characters removed (m2, nit)', () => {
    const base = { subject: 'S', html: '<p>x</p>', text: 'x', idempotencyKey: 'abcdefgh1' };
    expect(checkSendTestRequest({ ...base, to: Array(25).fill('a@example.com') }, { allowed: [], max: 20 }).to).toEqual(['a@example.com']);
    const many = Array.from({ length: 21 }, (_, i) => `u${i}@example.com`);
    expect(() => checkSendTestRequest({ ...base, to: many }, { allowed: [], max: 20 })).toThrow();
    expect(() => checkSendTestRequest({ ...base, to: Array(201).fill('a@example.com') }, { allowed: [], max: 20 })).toThrow();
    expect(normalizeAddress('a\u200b@example.com')).toBe('a@example.com');
    expect(normalizeAddress('\u202eab@example.com')).toBe('ab@example.com');
  });

  it('checkSendTestRequest: recipients, domains, cap, sizes; a bad idempotency key is replaced', () => {
    const base = { to: ['a@example.com'], subject: 'S', html: '<p>x</p>', text: 'x', sampleData: true, idempotencyKey: 'key-12345678' };
    expect(checkSendTestRequest(base, { allowed: [], max: 5 })).toMatchObject({ to: ['a@example.com'], idempotencyKey: 'key-12345678', sampleData: true });
    const code = (v: unknown, o = { allowed: [] as string[], max: 5 }) => { try { checkSendTestRequest(v, o); return 'ok'; } catch (e) { return (e as SendTestError).code; } };
    expect(code({ ...base, to: [] })).toBe('invalid_recipient');
    expect(code({ ...base, to: ['a@example.com', 'nope'] })).toBe('invalid_recipient');
    expect(code({ ...base, to: ['a@x.com', 'b@x.com'] }, { allowed: [], max: 1 })).toBe('invalid_recipient');
    expect(code({ ...base, to: ['a@other.org'] }, { allowed: ['example.com'], max: 5 })).toBe('not_allowed');
    expect(code({ ...base, html: '' })).toBe('too_large');
    expect(code({ ...base, html: 'x'.repeat(5_000_001) })).toBe('too_large');
    expect(checkSendTestRequest({ ...base, idempotencyKey: 'x y' }, { allowed: [], max: 5 }).idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,}$/);
  });
});

// ---------------------------------------------------------------- dialog
let el: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });

function mount(o: Partial<SendTestOptions> = {}, extra: Record<string, unknown> = {}) {
  const sent: SendTestRequest[] = [];
  const send = vi.fn(async (r: SendTestRequest) => { sent.push(r); });
  ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), sendTest: { send, ...o }, ...extra });
  return { sent, send };
}
const openDialog = async () => { q('[data-action="send-test"]').click(); await flush(); };
const fill = (to: string, subject?: string) => {
  q<HTMLTextAreaElement>('[data-st="to"]').value = to;
  if (subject !== undefined) q<HTMLInputElement>('[data-st="subject"]').value = subject;
};
const submit = async () => { q('.mc-st-dialog').dispatchEvent(new Event('submit', { cancelable: true })); await flush(); };

describe('send test dialog', () => {
  it('no button and no-op API without the option', async () => {
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en') });
    expect(el.querySelector('[data-action="send-test"]')).toBeNull();
    ed.openSendTest();
    await flush();
    expect(el.querySelector('.mc-st-dialog')).toBeNull();
  });

  it('sends the rendered email (samples for merge tags by default), host defaults first, the last list remembered in memory only', async () => {
    const remember = vi.fn();
    const { sent } = mount(
      { defaultRecipients: async () => ['Me@Example.com', 'bad'], subject: () => 'Autumn', rememberRecipients: remember },
      { mergeTags: [{ name: 'First name', value: '{{first_name}}', sample: 'Ann' }] },
    );
    ed.loadDesign({ ...createSampleDesign('en'), rows: [{ id: 'r', columns: [{ id: 'c', blocks: [{ id: 'b', type: 'text', html: '<p>Hi {{first_name}}</p>' }] }] }] } as never);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await openDialog();
    expect(q('.mc-st-dialog').getAttribute('aria-modal')).toBe('true');
    expect(q<HTMLTextAreaElement>('[data-st="to"]').value).toBe('Me@example.com');
    expect(q<HTMLInputElement>('[data-st="subject"]').value).toBe('Autumn');
    expect(q<HTMLInputElement>('[data-st="samples"]').checked).toBe(true);
    await submit();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ['Me@example.com'], subject: 'Autumn', sampleData: true });
    expect(sent[0].html).toContain('Hi Ann');
    expect(sent[0].html).not.toContain('{{first_name}}');
    expect(sent[0].text).toContain('Hi Ann');
    expect(sent[0].idempotencyKey.length).toBeGreaterThanOrEqual(8);
    expect(remember).toHaveBeenCalledWith(['Me@example.com']);
    expect(q('.mc-st-status').textContent).toContain('Me@example.com');
    expect(setItem).not.toHaveBeenCalled(); // addresses never go to the editor's storage
    // the cooldown: a second click does nothing
    expect(q<HTMLButtonElement>('[data-st="send"]').disabled).toBe(true);
    await submit();
    expect(sent).toHaveLength(1);
    q('[data-st="close"]').click();
    expect(el.querySelector('.mc-st-dialog')).toBeNull();
    expect(document.activeElement).toBe(q('[data-action="send-test"]'));
  });

  it('"use sample data" off sends the tags as they are', async () => {
    const { sent } = mount({}, { mergeTags: [{ name: 'First name', value: '{{first_name}}', sample: 'Ann' }] });
    ed.loadDesign({ ...createSampleDesign('en'), rows: [{ id: 'r', columns: [{ id: 'c', blocks: [{ id: 'b', type: 'text', html: '<p>Hi {{first_name}}</p>' }] }] }] } as never);
    await openDialog();
    fill('a@example.com', 'S');
    q<HTMLInputElement>('[data-st="samples"]').checked = false;
    await submit();
    expect(sent[0].sampleData).toBe(false);
    expect(sent[0].html).toContain('{{first_name}}');
  });

  it('validation: bad / missing / too many / outside the allowed domains / empty subject (nothing sent)', async () => {
    const { send } = mount({ allowedRecipients: ['example.com'], maxRecipients: 2 });
    await openDialog();
    expect(q('.mc-st-hint').textContent).toContain('example.com');
    const err = () => q('.mc-sec-err').textContent;
    fill('a@example.com, nope', 'S'); await submit(); expect(err()).toContain('nope');
    expect(q('[data-st="to"]').getAttribute('aria-invalid')).toBe('true');
    fill('', 'S'); await submit(); expect(err()).toContain('at least one');
    fill('a@example.com, b@example.com, c@example.com', 'S'); await submit(); expect(err()).toContain('At most 2');
    fill('a@evil.org', 'S'); await submit(); expect(err()).toContain('a@evil.org');
    fill('a@example.com', ' '); await submit(); expect(err()).toContain('subject');
    expect(send).not.toHaveBeenCalled();
  });

  it('checks with errors ask for "Send anyway" (never block otherwise); host errors show as translated codes; a retry keeps the key', async () => {
    let fail = true;
    const keys: string[] = [];
    mount({ send: async (r) => { keys.push(r.idempotencyKey); if (fail) throw new SendTestError('rate_limited', 'server said <b>no</b>'); } });
    ed.loadDesign({ ...createSampleDesign('en'), rows: [{ id: 'r', columns: [{ id: 'c', blocks: [{ id: 'b', type: 'image', src: '', alt: '' }] }] }] } as never);
    await openDialog();
    const checks = el.querySelector('.mc-st-checks');
    const hasErrors = checks?.getAttribute('data-level') === 'error';
    expect(hasErrors).toBe(true); // an image without src / alt
    fill('a@example.com', 'S');
    if (hasErrors) {
      await submit();
      expect(q('.mc-sec-err').textContent).toContain('Send anyway');
      expect(keys).toHaveLength(0);
      q<HTMLInputElement>('[data-st="confirm"]').checked = true;
    }
    await submit();
    expect(q('.mc-sec-err').textContent).toBe('Too many tests. Try again in a moment.');
    expect(el.querySelector('.mc-st-dialog b')).toBeNull();
    fail = false;
    await submit();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]); // same attempt → same idempotency key
  });

  it('the session keeps the last recipients for the next open (memory), not across editors', async () => {
    mount();
    await openDialog();
    fill('x@example.com', 'S');
    await submit();
    q('[data-st="close"]').click();
    await openDialog();
    expect(q<HTMLTextAreaElement>('[data-st="to"]').value).toBe('x@example.com');
    ed.destroy();
    mount();
    await openDialog();
    expect(q<HTMLTextAreaElement>('[data-st="to"]').value).toBe('');
  });

  it('cooldown lasts SEND_TEST_COOLDOWN_MS', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { sent } = mount();
      await openDialog();
      fill('a@example.com', 'S');
      await submit();
      vi.setSystemTime(Date.now() + SEND_TEST_COOLDOWN_MS + 1);
      await submit();
      expect(sent).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });
});

// ---------------------------------------------------------------- embed proxy
describe('send test over postMessage', () => {
  it('the test email is the export: custom (plugin) blocks included, same options as exportHtml (review M1)', async () => {
    const blocks = defineBlocks([productCard]);
    const { sent } = mount({}, { blocks });
    const design = { ...createSampleDesign('en'), rows: [{ id: 'r', columns: [{ id: 'c', blocks: [{ id: 'b', type: 'acme/product-card', attrs: { name: 'Wool hat', price: '$20' } }] }] }] };
    ed.loadDesign(design as never);
    await openDialog();
    fill('a@example.com', 'S');
    const box = el.querySelector<HTMLInputElement>('[data-st="samples"]');
    if (box) box.checked = false;
    await submit();
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toBe(ed.exportHtml());
    expect(sent[0].html).toContain('Wool hat');
    expect(sent[0].text).toBe(renderPlainText(ed.getDesign(), { blocks }));
    expect(sent[0].text).toContain('Wool hat');
  });

  it('a failed attempt keeps its key across closing and reopening the dialog; a new send after success gets a new one (m3)', async () => {
    let fail = true;
    const keys: string[] = [];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mount({ send: async (r) => { keys.push(r.idempotencyKey); if (fail) throw new SendTestError('network'); } });
      await openDialog();
      fill('a@example.com', 'S');
      await submit();
      q('[data-st="cancel"]').click();
      await openDialog();
      fill('a@example.com', 'S');
      fail = false;
      await submit();
      expect(keys[1]).toBe(keys[0]);
      vi.advanceTimersByTime(SEND_TEST_COOLDOWN_MS + 10);
      await submit();
      expect(keys).toHaveLength(3);
      expect(keys[2]).not.toBe(keys[0]);
    } finally { vi.useRealTimers(); }
  });

  it('host: a duplicate in flight joins the first send; a sent key answers ok without sending; cooldown between emails (m1)', async () => {
    let release!: () => void;
    const send = vi.fn(() => new Promise<void>((res) => { release = res; }));
    const host = createSendTestHost({ send });
    const req = { to: ['a@example.com'], subject: 'S', html: '<p>x</p>', text: 'x', sampleData: false, idempotencyKey: 'abcdefgh1' };
    const a = host.handle('sendTest:send', structuredClone(req));
    const b = host.handle('sendTest:send', structuredClone(req));
    // a different email while one is in flight is refused (parallel requests cannot slip past the cooldown)
    expect(await host.handle('sendTest:send', { ...req, idempotencyKey: 'abcdefgh3' })).toEqual({ error: 'rate_limited' });
    await tick();
    release();
    expect(await a).toEqual({ ok: true });
    expect(await b).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await host.handle('sendTest:send', structuredClone(req))).toEqual({ ok: true }); // late duplicate
    expect(send).toHaveBeenCalledTimes(1);
    expect(await host.handle('sendTest:send', { ...req, idempotencyKey: 'abcdefgh2' })).toEqual({ error: 'rate_limited' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('host: a send that never settles is given up after the deadline; later sends work again (#112 review)', async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn((r: SendTestRequest) => (r.idempotencyKey === 'stuck0001' ? new Promise<void>(() => { /* never */ }) : Promise.resolve()));
      const host = createSendTestHost({ send });
      const req = { to: ['a@example.com'], subject: 'S', html: '<p>x</p>', text: 'x', sampleData: false, idempotencyKey: 'stuck0001' };
      const stuck = host.handle('sendTest:send', structuredClone(req));
      await vi.advanceTimersByTimeAsync(10);
      expect(await host.handle('sendTest:send', { ...req, idempotencyKey: 'other0001' })).toEqual({ error: 'rate_limited' }); // still in flight
      await vi.advanceTimersByTimeAsync(SEND_TEST_HOST_DEADLINE_MS);
      expect(await stuck).toEqual({ error: 'network' });
      expect(await host.handle('sendTest:send', { ...req, idempotencyKey: 'other0002' })).toEqual({ error: 'rate_limited' }); // cooldown after a timeout
      await vi.advanceTimersByTimeAsync(SEND_TEST_COOLDOWN_MS);
      expect(await host.handle('sendTest:send', { ...req, idempotencyKey: 'other0003' })).toEqual({ ok: true });
    } finally { vi.useRealTimers(); }
  });

  it('host: a failed send pauses other emails briefly, its retry is not held', async () => {
    let fail = true;
    const host = createSendTestHost({ send: () => { if (fail) throw new SendTestError('failed'); } });
    const req = { to: ['a@example.com'], subject: 'S', html: '<p>x</p>', text: 'x', sampleData: false, idempotencyKey: 'retry0001' };
    expect(await host.handle('sendTest:send', structuredClone(req))).toEqual({ error: 'failed' });
    expect(await host.handle('sendTest:send', { ...req, idempotencyKey: 'other0001' })).toEqual({ error: 'rate_limited' });
    fail = false;
    expect(await host.handle('sendTest:send', structuredClone(req))).toEqual({ ok: true });
  });

  it('inline SDK fires test:sent once per sent email', async () => {
    const { createMailcraft } = await import('../src');
    const mc = createMailcraft({ container: el, design: createSampleDesign('en'), locale: 'en', sendTest: { send: () => {} } });
    await mc.ready;
    const seen: unknown[] = [];
    mc.on('test:sent', (d) => seen.push(d));
    await mc.openSendTest();
    await flush();
    fill('a@example.com', 'Hello');
    await submit();
    expect(seen).toEqual([expect.objectContaining({ to: ['a@example.com'], subject: 'Hello' })]);
    mc.destroy();
  });

  it('allow-listed; defaults from the host; the host re-checks recipients / domains and remembers', async () => {
    for (const m of SEND_TEST_HOST_METHODS) expect(HOST_METHODS as readonly string[]).toContain(m);
    const sent: SendTestRequest[] = [];
    const remember = vi.fn();
    const hostOpts: SendTestOptions = {
      send: (r) => { sent.push(r); }, defaultRecipients: ['me@example.com', 'junk'], subject: 'Hello', rememberRecipients: remember,
      allowedRecipients: ['example.com'], maxRecipients: 2,
    };
    const host = createSendTestHost(hostOpts);
    const peer = { request: <T>(m: string, p: Record<string, unknown> = {}) => host.handle(m, structuredClone(p)) as Promise<T> };
    const caps = sendTestCaps(hostOpts)!;
    expect(caps).toEqual({ allowedRecipients: ['example.com'], maxRecipients: 2 });
    const proxy = createSendTestProxy(peer, caps);
    expect(await (proxy.defaultRecipients as () => Promise<string[]>)()).toEqual(['me@example.com']);
    expect(await (proxy.subject as () => Promise<string>)()).toBe('Hello');
    const req = { to: ['a@example.com'], subject: 'S', html: '<p>x</p>', text: 'x', sampleData: false, idempotencyKey: 'abcdefgh1' };
    await proxy.send(req);
    expect(sent[0].to).toEqual(['a@example.com']);
    expect(remember).toHaveBeenCalledWith(['a@example.com']);
    // a compromised frame skipping the checks still meets the host's
    await expect(proxy.send({ ...req, to: ['x@evil.org'] })).rejects.toMatchObject({ code: 'not_allowed' });
    await expect(proxy.send({ ...req, to: ['a@example.com', 'b@example.com', 'c@example.com'] })).rejects.toMatchObject({ code: 'invalid_recipient' });
    expect(sent).toHaveLength(1);
    expect(sendTestCaps(undefined)).toBeNull();
  });

  it('inline SDK: openSendTest opens the dialog; React prop calls the latest send', async () => {
    const { createMailcraft } = await import('../src');
    const send = vi.fn();
    const mc = createMailcraft({ container: el, design: createSampleDesign('en'), locale: 'en', sendTest: { send } });
    await mc.ready;
    await mc.openSendTest();
    await flush();
    expect(el.querySelector('.mc-st-dialog')).toBeTruthy();
    mc.destroy();

    const { render, cleanup } = await import('@testing-library/react');
    const { createElement, createRef } = await import('react');
    const { MailcraftEditor } = await import('../src/react');
    const ref = createRef<import('../src/react').MailcraftEditorApi>();
    const a = vi.fn();
    const b = vi.fn();
    const r = render(createElement(MailcraftEditor, { ref, design: createSampleDesign('en'), locale: 'en', sendTest: { send: a } }));
    await ref.current!.ready();
    const editor = ref.current!.editor;
    r.rerender(createElement(MailcraftEditor, { ref, design: createSampleDesign('en'), locale: 'en', sendTest: { send: b } }));
    await ref.current!.openSendTest();
    await flush();
    expect(ref.current!.editor).toBe(editor);
    document.querySelector<HTMLTextAreaElement>('[data-st="to"]')!.value = 'a@example.com';
    document.querySelector<HTMLInputElement>('[data-st="subject"]')!.value = 'S';
    document.querySelector('.mc-st-dialog')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    cleanup();
  });
});
