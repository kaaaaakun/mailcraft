/**
 * mailcraft/react example (Vite + React). Build: `npm run build:examples` (output: examples/react/dist, not committed).
 * Dev: `npx vite --config examples/react/vite.config.ts`.
 *
 * In an app you would `npm i mailcraft react react-dom` and import from 'mailcraft/react' + 'mailcraft/style.css';
 * here vite.config.ts aliases those to the sources of this repository.
 */
import { StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MailcraftEditor, type MailcraftEditorApi } from 'mailcraft/react';
import { createSampleDesign, type AuditResult, type Design } from 'mailcraft';
import 'mailcraft/style.css';

const STORAGE_KEY = 'mailcraft-react-example';
const initial: Design = (() => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return JSON.parse(saved) as Design;
  } catch { /* ignore */ }
  return createSampleDesign();
})();

function App() {
  const editor = useRef<MailcraftEditorApi>(null);
  const [locale, setLocale] = useState('en');
  const [checks, setChecks] = useState<AuditResult | null>(null);
  const [saved, setSaved] = useState('');

  // Uncontrolled: `design` is the initial design only; changes come back through onChange.
  const onChange = (design: Design) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(design));
    setSaved(new Date().toLocaleTimeString());
  };

  const exportHtml = () => {
    // react-email-editor style (callback) — `const { html } = await editor.current!.exportHtml()` works too.
    editor.current?.exportHtml(({ html }) => {
      const w = window.open('', '_blank');
      w?.document.write(html);
      w?.document.close();
    });
  };

  return (
    <div className="app">
      <div className="bar">
        <button onClick={exportHtml}>Export HTML</button>
        <button onClick={() => editor.current?.undo()}>Undo</button>
        <button onClick={() => editor.current?.redo()}>Redo</button>
        <button onClick={() => editor.current?.showPreview('mobile')}>Preview (mobile)</button>
        <select value={locale} onChange={(e) => setLocale(e.target.value)} aria-label="Language">
          <option value="en">English</option>
          <option value="ja">日本語</option>
        </select>
        <span className="status">
          {checks ? `Checks: ${checks.counts.error} errors, ${checks.counts.warning} warnings` : 'Checks: …'}
          {saved ? ` · saved ${saved}` : ''}
        </span>
      </div>
      <MailcraftEditor
        ref={editor}
        className="editor"
        design={initial}
        locale={locale}
        onChange={onChange}
        onAudit={setChecks}
        onReady={(api) => console.info('mailcraft ready', api.editor?.isolation)}
        minHeight={0}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
