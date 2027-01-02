# 🏗️ Mailcraft アーキテクチャ解説(新人エンジニア向け)

> UI の構成・操作感は Unlayer 等のメールエディタに着想を得ていますが、Unlayer とは無関係で、コード・アイコン・ロゴ・文言は一切流用していません(アイコンは `src/editor/icons.ts` の自作 SVG)。

## 全体像

```
 ┌─────────────┐  編集   ┌──────────────┐  変更通知   ┌─────────────────┐
 │  ユーザー    │ ──────▶ │ EditorStore  │ ──────────▶ │ UI (editor/*)   │
 │ (D&D/入力)   │         │ Design JSON  │ ◀────────── │ canvas + panel  │
 └─────────────┘         │ + 履歴(undo) │   読み取り    └─────────────────┘
                         └──────┬───────┘
                                │ renderHtml(design)
                                ▼
                        ┌──────────────────┐
                        │ メール用 HTML     │  ← table + inline style
                        └──────────────────┘
```

**ポイント: 「JSON が唯一の真実 (Single Source of Truth)」**。画面は JSON を描画しているだけで、編集 = JSON の書き換え、書き出し = JSON から HTML への変換です。

## データモデル (`src/core/types.ts`)

```
Design
 ├─ body : 背景色 / 幅 / フォント / プリヘッダー
 └─ rows[]  (Row)         ← 横の帯
      └─ columns[] (Column) ← ratios=[1,2] なら 33% / 67%
           └─ blocks[] (Block)  ← text / heading / image / button / divider / spacer / html
```

## ディレクトリ

| パス | 役割 |
|---|---|
| `src/core/types.ts` | JSON スキーマ(型) |
| `src/core/index.ts` | **`mailcraft/core`**: 画面なしで使う入口(書き出し、保存データの確認と修復、送信前チェック、使えるブロックの一覧)。公開するものを並べるだけで、同じものを `mailcraft` からも出す。守ることは [requirements/headless-core.md](requirements/headless-core.md) にあり、そのままテストとして動く(`tests/headless-core.spec.test.ts`。配る形に組み立てて Node で動かす部品は `tests/helpers/package.ts`) |
| `src/core/block-list.ts` | `getBlockList({ blocks, locale })`: 使えるブロックの種類と名前。組み込みブロックの名前は編集画面の辞書(`src/i18n`)と同じものをここにも持つ(辞書を読み込むと画面の文言が全部入るため)。食い違いは `tests/block-list.test.ts` が止める |
| `src/core/defaults.ts` | ブロック/行の初期値、サンプル |
| `src/core/ops.ts` | 移動・複製・削除などの純粋関数(テスト容易) |
| `src/core/render.ts` | 書き出しの公開窓口(re-export のみ)。実装は `src/core/render/*` |
| `src/core/render/document.ts` | `renderHtml`: JSON → メール HTML(DOM 不要、Node でも動く)。doctype・`<head>`・外枠テーブル。入力は `normalizeDesign` を通し、text ブロックは常に、Custom HTML ブロックは既定でサニタイズする(`renderHtml(d, { trustedHtml: true })` のときだけ html ブロックを素通し) |
| `src/core/render/row.ts` | 1 行の HTML。`stackOnMobile` の行は hybrid 列(inline-block の div + Outlook 用ゴーストテーブル)、そうでない行は % 幅の table |
| `src/core/render/plaintext.ts` | `renderPlainText`: JSON → マルチパート用の text/plain(行・列を直列化、見出しの下線、リンクは `text (url)` か脚注、ボタンは `[ラベル] url`、CJK 対応の折り返し) |
| `src/core/render/dark.ts` | ダークモード: `dark` 色を持つ要素に生成クラス `mc-dkN` を付け、`<head>` に `@media (prefers-color-scheme:dark)` と `[data-ogsc]`/`[data-ogsb]` の上書きを出す |
| `src/core/render/report.ts` | `renderHtmlWithReport`: HTML + バイト数 + 警告(Gmail の 102KB クリップ) |
| `src/core/render/mso.ts` | Outlook(Word エンジン)用の部品: `msoOnly` / `notMso` 条件コメント、`<head>` の `OfficeDocumentSettings`、VML 用の色変換、ボタン幅の見積もり |
| `src/core/render/block.ts` / `render/blocks/index.ts` | `renderBlockContent`(キャンバスと書き出しで共通)。ブロック種ごとの HTML は登録表の定義(`src/core/blocks/*.ts`)から引く |
| `src/core/blocks/*` | **ブロックの登録表**(内部、ROADMAP 0-7)。`registry.ts`(type → 定義)、`types.ts`(`BlockDefinition`)、`fields.ts`(正規化の部品と `LIMITS`)、1 種 1 ファイルの定義(`text.ts` … `html.ts`)。詳細は「ブロックの登録表」 |
| `src/core/ids.ts` | `uid` / `pad`(`defaults.ts` から re-export) |
| `src/core/store.ts` | 状態 + undo/redo(JSON スナップショット方式)。各ステップにラベル(`HistoryLabel`)と時刻、`goTo(index)`(連続 undo/redo を 1 回の通知で)、`subscribeHistory`、ラベル推定のフック `labeler` |
| `src/editor/history.ts` | undo ステップのラベル推定 `inferLabel(before, after, selection)`(差分から「ボタンを追加」「行を削除」「色を変更」…。呼び出し側は何も渡さなくてよい)、表示用の翻訳 `formatLabel`、ツールバーの履歴ボタンとポップオーバー(listbox) |
| `src/embed/*` | Unlayer 風の埋め込み SDK(`mailcraft.init` / `createMailcraft`)。`backend.ts` が `createEditor` をリクエスト表で包み、インラインでは直接、`isolation: 'iframe'` では `protocol.ts` の postMessage(`host.ts` ⇄ `frame.ts`)越しに呼ぶ。詳細は [EMBEDDING.md](EMBEDDING.md) |
| `src/react/index.ts` | `mailcraft/react`(React バインディング、`MailcraftEditor` / `useMailcraft`)。埋め込み SDK の上に載せ、コアは **パッケージ `mailcraft` から import**(ビルドモード `lib-react` で `mailcraft` / `react` を external)するので、コアの複製もメインバンドルへの影響もない(`tests/bundle-react.test.ts`)。エディタはエフェクトで作るので SSR では空のコンテナだけ。`media` / `sections` アダプタは作成ごとに 1 つの安定したラッパー(`latestAdapter`。呼び出しは常に最新の props のアダプタへ)にして渡し、作り直しの判定には任意メソッドの有無だけを使う。ソースでは tsconfig の `paths` と vitest の `alias` で `mailcraft` → `src/index.ts` |
| `src/core/safe.ts` | エスケープ (`esc`)、URL のスキーム allow-list (`safeUrl` / `safeImgSrc`。`//host` と `/\host` は拒否。差し込みタグ `{{x}}` / `*|X|*` / `%%x%%` は URL 全体か、直後が `/`・`?`・`#` のときだけ許可し、`{{x}}javascript:` や `{{x}}//host` は拒否)、色・フォント・数値の検証。DOM 非依存 |
| `src/core/wikimedia-url.ts` | `toDirectImageUrl(url)`: Wikipedia / Wikimedia Commons の **ページ** URL(MediaViewer の `#/media/ファイル:X.jpg`、`/wiki/File:X.jpg`、`/w/index.php?title=File:…`。言語・ローカライズ名前空間・パーセントエンコードを問わない)を `https://<同じウィキ>/wiki/Special:FilePath/<file>?width=1200` に変換する純関数。該当しなければ同じ文字列を返す。ネットワークを使わない。FilePath は upload.wikimedia.org へのリダイレクトで、ブラウザの `<img>` では表示できる(実ブラウザで確認)が、**リダイレクトを辿らないメールクライアントがありうる**。API で upload.wikimedia.org の実 URL に解決する処理は範囲外。画像 URL 欄の確定時に `fixImageUrl`(`core/image-url.ts`)が使う(fix 種別 `wikimedia`) |
| `src/core/sanitize-html.ts` | DOM 非依存の allow-list HTML サニタイザ `sanitizeHtml(html, 'rich' \| 'html')`。トークナイズして allow-list のタグ・属性・CSS だけを再シリアライズする。属性値の文字参照は HTML 仕様どおりに decode してから検証する(`&num=20` のような `;` なしの参照は decode しない)。`rich` は text ブロック用、`html` は Custom HTML ブロック用(table 等も保持)。html ブロックで除去されるもの(MSO 条件コメント、`<style>`、`class`/`id`、`cid:` や相対 URL、`*\|UNSUB\|*` 形式のマージタグ等)は README の Security notes を参照 |
| `src/core/sanitize.ts` | `sanitizeRichText`(エディタ canvas 用の公開名)。中身は `sanitizeHtml` への委譲で DOM 非依存。canvas と export は同じ実装を通る |
| `src/core/audit.ts` / `audit-messages.ts` | `auditDesign`: 送信前チェック(alt 不足・空リンク・プリヘッダー・102KB・配信停止リンク・WCAG コントラスト・ダークモードの色など)。メッセージは en / ja(プレーンテキスト。UI は `textContent` で表示する)。初期文言の一覧は core 内に固定で持ち、i18n には依存しない。差し込みタグの未登録 / 区切り不一致(`merge-tag-unknown` / `merge-tag-unbalanced`。判定は `core/merge-tags.ts` の `findMergeTagProblems`、修正案は `fix`) |
| `src/core/color.ts` | 色のパース(アルファ付き)と WCAG 2.x のコントラスト比。**唯一の実装**で、`auditDesign` とエディタの `editor/color.ts`(再 export)が共有する |
| `src/core/validate.ts` | `validateDesign` / `normalizeDesign`。部分的・不正な JSON を既定値補完・clamp・allow-list で正規化する(throw しない)。`renderHtml` / `createEditor({design})` / `loadDesign` が通す |
| `src/core/keep.ts` | この版が知らないブロックの種類と設定を、読まずに JSON のまま残す([NFR-1](requirements/non-functional.md))。「知らない」は、正規化が一度も読まなかったキー(`Ctx.keep` が渡す Proxy で記録する)なので、新しい設定を足すときに一覧へ書く必要はない。`normalizeDesign` / `validateDesign` と、プラグインのブロックを書き換えるパネル(`panel.ts`)だけが使い、書き出し(`normalizeForExport`)は残さない。送信前チェックは、知らない設定を除いて読む(`normalizeKnown`)。知っている設定の不正な値は、残さず既定値に直す。行の条件の `before` / `after` は、ホストのコードなので残さない |
| `src/core/schema.ts` | `designJsonSchema`(JSON Schema draft 2020-12。範囲は `validate.ts` の `LIMITS` と共通) |
| `src/core/styles.ts` | グローバルスタイル(4-1、`body.styles`。型は `types.ts` の `BodySettings.styles` / `DesignStyles`): パレット・新規ブロックの既定値・Web フォントの型と正規化(`normalizeStyles`。不正値は捨てて報告)、新規ブロックへの適用(`applyStyles`)、既存ブロックへの一括適用(`restyleDesign`。WCAG AA を下回る色は元のまま)、Web フォントの `<link>`(`webFontLinks`: https・許可ホストのみ、`<!--[if !mso]>` の中、`@import` / `url()` は使わない)と Outlook 用フォントスタックからの除外(`withoutWebFonts`)。書き出し(`renderHtml`)は `validate.ts` の `normalizeForExport` 経由で `exportStyles`(Web フォントだけを同じ規則で検証)を使い、パレットや既定値の検証コードはサーバー側レンダラーに入れない(既定値はブロック挿入時にブロックへ書き込む) |
| `src/core/style-variations.ts` | スタイルバリエーション(4-5): `StyleVariation`(`{ id, title, styles }`)の検証(`normalizeStyleVariations`: id の形式と重複、タイトル、`normalizeStyles` を通した styles、12 件まで)と適用(`applyStyleVariation`: `body.styles` を置き換えて `restyleDesign`。`keepLocked` ではコンテンツロック(`edit` が content / none)のブロックを飛ばして `locked` に数える。エディタは 'enforce' のとき指定し、ロックされた見出しがあっても切り替え全体が拒否されない)。UI は `src/editor/style-variations.ts`(「スタイル」セクションの先頭のボタン列。1 回の undo)、組み込み 6 種は `src/templates/style-variations.ts`(`starterStyleVariations`)。`renderHtml` からは読まない |
| `src/editor/editor.ts` | `createEditor` と公開型(`EditorOptions` / `EditorInstance`)。DOM の骨組みを作り、下記モジュールを組み立てるだけ(右パネルの差し替えもここ)。詳細は「エディタのモジュール構成」 |
| `src/editor/context.ts` | モジュール共有の型: `EditorCtx`(store / options / DOM / 共有状態 / `t`)、`Payload`、`DropTarget` |
| `src/editor/canvas.ts` | キャンバス描画(行・列・ブロック)、ロービングタブストップ、リンクを遷移させないガード |
| `src/editor/chrome.ts` | 選択中ブロック / 行の浮動ツールバー(操作ボタンと、はみ出し・重なりを避ける配置)。ブロックより幅が広くなる狭い列では副次操作(親の行を選択・上下移動・複製・削除)を「…」メニュー(WAI-ARIA menu button、`data-act` はそのまま)へ畳む。配置は選択時にレイアウトを一切動かさない: ①他ブロックにも文字にも触れない場所(上 → 下 → 左端 → ブロック内の四隅)、②文字に触れない場所(隣の余白は可)、③どこも文字に囲まれているときだけ「…」に畳んで背景だけ半透明(アイコンは不透明でコントラスト 3:1 以上。ホバー / フォーカスで背景も不透明)で最も文字を隠さない位置。はみ出し判定は実際に見えている帯(`visibleArea()`: スマホの固定ツール帯とボトムシートを除く)で行い、帯の外に隠れるだけの空き場所なら広いツールバーを畳む代わりにキャンバスを少しスクロールする(選択・再描画時のみ。ユーザーのスクロール中はしない)。ブロック自体が帯からはみ出しているときの「一部だけ見える位置」は半分以上見えるものに限り、スクロールでの調整を先に試す。ボトムシートの高さが変わったとき(選択直後の peek → half など)は落ち着いてから置き直す。スクロールは、キャンバスを動かすスクロール要素(キャンバスの祖先と document)のものだけ追従し、プロパティパネルや別のエディタのスクロールは無視する。置き直しは 1 フレーム 1 回にまとめる(#77、#85 m2)。スクロール量は整数に切り上げて 1px 足し、1px 未満のはみ出しは収まっている扱いにする(scrollTop の丸めで半透明の代替位置に切り替わらないように。#85 m1)。スマホで「…」メニューが収まらないときはボトムシートを peek に下げる(`deps.makeRoom`)、それでも足りなければキャンバスをスクロール(#43) |
| `src/editor/dnd.ts` | D&D。マウスは HTML5 D&D(パレット・ハンドル・OS からの画像ファイル)、タッチ / ペンは Pointer Events(長押しで持ち上げ・ハンドルは即時・ゴースト・端での自動スクロール・Esc / キャンセル)。ドロップ位置の計算(`targetAt`)とインジケーターは両方で共通。内部ドラッグの開始 / 終了を入力に関係なく root の `mc:dragstart`(`{ payload, input: 'html5' \| 'pointer' }`)/ `mc:dragend` で通知する |
| `src/editor/keyboard.ts` | ショートカット(undo/redo、Esc、Delete、Alt+↑↓、矢印 / Home / End / Enter、Ctrl/Cmd+C/X/V/D、`?` / Ctrl/Cmd+/、Ctrl/Cmd+K)。キーの判定は shortcuts.ts の `matchShortcut`。キー入力・`copy`/`cut`/`paste` イベントの「どのエディタの・どこからの操作か」の判定(`scopeOf`)もここ |
| `src/editor/clipboard.ts` | ブロック / 行のコピー・切り取り・貼り付け。`text/plain` の JSON 封筒 `{"mailcraft":1,"kind","data"}` の生成と、信頼しない入力としての解析(`parseClip`: サイズ上限 → JSON → `validateDesign` → 再サニタイズ → ID 振り直し)、選択位置への挿入(`insertClip`)、Clipboard API が拒否されたときのメモリ内クリップボード |
| `src/editor/shortcuts.ts` | **ショートカットの唯一の定義**(`SHORTCUTS`: id・グループ・ラベル・キーの組)。`matchShortcut(e, id)` で keyboard.ts が判定し、`shortcutText(id, mac)` でツールバーの tooltip / パレットのヒントを、`shortcutGroups()` で一覧ダイアログを作る。キー処理と一覧が食い違わない。text-toolbar.ts(B / I / U / K / Alt+F10)と list-view.ts(Alt+Shift+↑↓)も id で判定する。キャンバスの矢印 / Home / End / Enter / Esc とリンク入力の Enter / Esc は各ビューの文脈処理(一覧用の定義)。キーは `e.key`(入力される文字)だけで判定し `e.code` は使わない(独語配列などで物理 Slash キーは `-` = Ctrl+- のズームを奪わないため)。`tests/shortcuts.test.ts` が全 combo の一致・ハンドラの有無を列挙して確認する |
| `src/editor/shortcuts-help.ts` | `?` / `Ctrl/⌘+/` で開くショートカット一覧ダイアログ(`role="dialog"`・`aria-modal`・フォーカストラップ・Esc / 背景クリックで閉じてフォーカスを戻す)。中身は `shortcutGroups()`、OS 別のキー表記(⌘ / Ctrl)。先頭の検索欄で全言語のラベルと両 OS のキー表記を対象に絞り込む(`foldSearch`: NFKC・小文字・かな) |
| `src/editor/command-palette.ts` | `Ctrl/⌘+K` のコマンドパレット。WAI-ARIA combobox(入力)+ listbox(グループごとの option、`aria-activedescendant`)。コマンドは `editorCommands()` が組み立てる(ブロック / 行の挿入 → `actions.addBlockByClick` / `addRowByClick`、パターン・保存セクション → `actions.insertRowsAt`、テンプレート・プレビュー・ダークプレビュー・チェック・HTML コピー・undo / redo・履歴・ショートカット一覧)。モーダル(他の子要素は `inert`、読み上げ用の `.mc-live` は除く)、狭い幅ではボトムシート。開いている間は keyboard.ts のショートカットを止める |
| `src/editor/focus.ts` | 再描画をまたいだフォーカス復元(フォーカスキー)、削除後のフォーカス先 |
| `src/editor/actions.ts` | 追加・削除・複製・移動・親行の選択・選択解除のコマンド(読み上げとフォーカス先込み)。パレット / 浮動ツールバー / D&D / キーボード / インサーターで共用。挿入は `insertBlockAt(type, at)` / `insertRowAt(ratios, at)`(`InsertAt` = 列内の位置 or 行間)に集約し、選択・必要時だけスクロール(`reveal`)・位置付きの読み上げまで行う。パレットのクリック追加は「選択中ブロックの直後 → 選択中の行の後 → 末尾」 |
| `src/editor/toolbar.ts` | 上部バー(undo/redo — tooltip と aria-label に「元に戻す: ボタンを追加」—、履歴ボタン、編集キャンバスのデスクトップ/モバイル幅の切替、プレビューを開くボタン) |
| `src/editor/gallery.ts` | テンプレートギャラリー(4-4)。ホストが渡す `templates`(配列 / ローダー)を検索・カテゴリで絞り、ライブサムネイルと大きなプレビューで見せ、1 回の undo ステップで適用する。詳細は「テンプレートギャラリー」 |
| `src/editor/checks.ts` | 送信前チェックの UI: キャンバス右下のバッジ、プレビューの「チェック」タブの一覧、問題箇所への移動、ライブ再計算(`auditDesign` を使用。エディタの `mergeTags` を渡す)、`fix` を持つ問題(差し込みタグ)の「{to} に直す」ボタン(該当フィールドの最初の一致を置換、1 回の取り消し単位)。詳細は「送信前チェックの UI」 |
| `src/editor/preview.ts` | プレビューダイアログ(1-5)。**書き出し HTML** を sandbox 付き iframe に表示。端末プリセット・回転・ダーク表示シミュレーション・受信箱の見え方・HTML サイズ(102KB 警告)。純関数(`buildPreviewDoc` / `htmlBytes` / `sizeLevel` / `inboxInfo`)は再利用可。詳細は「プレビュー」 |
| `src/editor/sidebar.ts` / `palette.ts` | 左サイドバーのタブ(WAI-ARIA tabs: コンテンツ / 行 / リスト表示)/ 追加タイル(ブロック・行レイアウト) |
| `src/editor/list-view.ts` | リスト表示(行 → 列 → ブロックの WAI-ARIA tree)。名前は `DOMParser` の不活性文書で平文化して `textContent` で描画。キャンバスとの選択同期、キーボード操作、ツリー内 D&D(`core/ops` の `moveBlock` / `moveRow`、`actions.moveItem`) |
| `src/editor/statusbar.ts` | キャンバス下のステータスバー(選択位置のパンくず `Body › Row n › Column n › Block`) |
| `src/editor/inserter.ts` | ブロックインサーター(1-1): キャンバスの `+` から開く検索付きポップオーバー(ブロック / 行レイアウト / パターン(予定)タブ、`layout.breakpoints.sheet` 以下の幅ではボトムシート)。検索の純関数 `searchItems` / `foldSearch` / `inserterItems`(英日ラベル・かな読み・別名・ASCII のタイプミス許容)。スラッシュコマンド(1-2)向けの `open(at, { inline, anchor: () => DOMRect, onActive, insert })` / `setQuery` / `handleKey` / `close` / `controlsId` |
| `src/editor/slash.ts` | `/` スラッシュコマンド(1-2): テキストブロックの行頭(または空のブロック)の `/` でインサーターを **インライン一覧**(キャレット位置、検索欄・タブなし、シートにしない)で開き、`/` 以降の入力で絞り込む。挿入は空のブロックなら置き換え、それ以外は直後へ(履歴ラベル付きの undo 1 段)。行頭判定の純関数 `atLineStart`。`text-edit.ts` の `onLiveEditable` フックから接続 |
| `src/editor/text-edit.ts` | テキスト / 見出しブロックの編集化(`attachEditable`。キャンバスから 1 行で呼ぶ)、contenteditable → design への同期、空ブロックのプレースホルダ(`data-empty` / `data-placeholder`)、安全な貼り付け(見出しはプレーンテキスト) |
| `src/editor/merge-tags.ts` | 差し込みタグ(6-1): キャンバスのチップ化(`decorate`。`contenteditable=false` の `span[data-merge-tag]` を DOM API だけで生成)と同期時の逆変換(`serialize`。デザインには常にタグ文字列)、貼り付け HTML のチップ化、ピッカー(`{{` 入力の typed モード = フォーカスはテキストのまま / 書式バー・パネルの `{ }` の search モード)、プレビュー用サンプル置換。`text-edit.ts` の `mergeTags` フック、`text-toolbar.ts` の `addItem`、`panel.ts` の `mergeTagButton` から接続。純粋部分は `src/core/merge-tags.ts`(`resolveMergeTags` / `mergeTagPattern` / `applyMergeTagSamples`)。ボタンのラベルもキャンバス上ではチップ表示(`canvas.ts` の `decorateStatic`。ラベルはその場編集しないので逆変換は不要) |
| `src/editor/special-links.ts` | 特殊リンク(6-2)の候補ボタン列(`specialLinkChips`)。リンクポップオーバー(`text-toolbar.ts`)と、パネルのリンク欄(`panel.ts` の `withSpecialLinks`: `href` と独自ブロックの `url` 欄)で共用。データと検証(`normalizeSpecialLinks`: ラベル必須・`safeUrl` を変えずに通る URL のみ・20 件まで)は `src/core/special-links.ts`。監査の `link-required-missing` と、配信停止リンクとして数える扱い(`unsubscribe`)は `audit.ts` の `specialLinks` オプション |
| `src/editor/text-toolbar.ts` | 浮動書式バー(1-4): 選択範囲の上 / 下に出る WAI-ARIA toolbar(ロービング tabindex、`Alt+F10`)、`Ctrl/Cmd+B/I/U/K`、リンクポップオーバー(`safeUrl` で検証)、ブランド色のスウォッチ、揃え、挿入スロット(`addItem`。差し込みタグの `{ }` が使う)。IME 変換中は状態を凍結 |
| `src/editor/image-upload.ts` | 画像アップロードの流れ(`media` アダプタ → `imageUploader` → data URL の順、アップロード中の表示、`AbortSignal` / `destroy` での中断、`MediaError` コード → 翻訳済みメッセージ)。検証の純関数は `upload.ts` |
| `src/editor/media.ts` | メディアライブラリの型(`MediaAdapter` / `MediaAsset` / `MediaError`)、アダプタの戻り値の検査(`sanitizeAsset` / `sanitizeList`: URL は `safeImgSrc`、名前の制御 / bidi 文字除去、長さ・件数の上限)、マージタグ(`{{…}}` `{%…%}` `*|…|*` `%%…%%`、`hasMergeTag`)を含む URL の拒否、同時実行数の制限 `createLimiter`(エディタは 4 件ずつ、ホスト側は 4 件 + 待ち 16 件で超過は `rate_limited`)、参考実装 `createMemoryMediaAdapter` |
| `src/editor/media-library.ts` | メディアライブラリのダイアログ(5-1): グリッド(listbox + ロービング tabindex、遅延読み込み、カーソルで追加読み込み)、検索、アップロード(ボタン / ドロップ、進捗・キャンセル。閉じても止めずにバックグラウンドで続け、再オープンでタイルを再表示し、完了・失敗は通知)、詳細(alt 編集・削除の確認)、狭い幅ではボトムシート。選択でブロックの src / alt / `assetId` / 幅(拡大しない)を undo 1 段で設定。削除前の「使用中」判定は `assetId`(無ければ URL)。失敗したアップロードは閉じて開き直しても消すまで残る。入口はパネルの「ライブラリから選ぶ」と空の画像プレースホルダ |
| `src/editor/media-http.ts` | `createHttpMediaAdapter`: HTTP プロトコル v1(docs/requirements/image-storage.md §4)のクライアント。presign → ストレージへ POST(multipart)/ PUT(XHR で進捗・中断、API のヘッダと Cookie は送らない)→ complete、一覧・削除。`{error:{code}}` と S3 の XML エラーを `MediaError` コードに変換、401 で `onUnauthorized` → 1 回だけ再試行、ヘッダは毎回評価 |
| `src/editor/select-image.ts` | 「ライブラリから選ぶ」の入口(F13): ホストの `onSelectImage` があればそれ、無ければメディアライブラリ。答えの検査 `sanitizeSelection` と、ブロックへの反映 `applyImage`(src / alt / `assetId` / 拡大しない幅を undo 1 段) |
| `src/embed/select-proxy.ts` | iframe モードの `onSelectImage` 中継: ホスト側 `createSelectHost`(値の上限・中断・1 件ずつ)とフレーム側 `createSelectProxy`(`image:select` / `image:select-abort`、タイムアウト 1 時間) |
| `src/embed/media-proxy.ts` | iframe モードのメディア中継: ホスト側 `createMediaHost`(入力の上限・ファイル再確認・opId ごとの中断・進捗イベント)とフレーム側 `createMediaProxy`(`MediaAdapter` の形でホストへ `media:*` を送る) |
| `src/editor/sections.ts` | 保存セクション(4-2)の型(`SavedSection` / `SectionsAdapter`)、エラーコード、上限(`SECTION_LIMITS`)、検証・無害化(`sanitizeSection` / `sanitizeDraft`)、新しい id での複製、メモリ実装 `createMemorySectionsAdapter` |
| `src/editor/patterns.ts` | パターン(4-2 第 2 段): `EditorPattern` 型、`cleanPatterns`、インサーター / スラッシュ用の項目(カテゴリ名、サムネイル、新しい id での複製) |
| `src/editor/sections-ui.ts` | 保存セクションの UI: 行パネルの「セクションとして保存」ダイアログ(モーダル / 390px はボトムシート)、パレットの Rows タブ「マイセクション」(挿入・名前変更・削除の確認)、インサーター / スラッシュ用の項目(`rows()` フック) |
| `src/editor/revisions.ts` | 自動保存と版の履歴(1-9)の型(`AutosaveOptions` / `RevisionsAdapter`)、エラーコード、上限(`REVISION_LIMITS`)、検証・無害化(`sanitizeStoredDesign` / `sanitizeRevisionList` / `sanitizeDraftResult`)、自動保存の制御 `createAutosave`(デバウンス・同時 1 件・離脱時の保存・離脱警告)、メモリ実装 `createMemoryRevisionsAdapter` |
| `src/editor/revisions-ui.ts` | 自動保存と版の履歴の UI: ステータスバーの保存状態(再試行ボタン)、キャンバス上の下書き復元バナー、版の履歴ダイアログ(ギャラリーの枠を流用。一覧・サンドボックスのプレビュー・復元・名前を付けて保存・削除の確認、390px はボトムシート) |
| `src/editor/thumbs.ts` | ギャラリーと保存セクションで共有するサムネイル部品: `sandbox=""` の iframe(`thumbFrame`)と、画面の近くだけ作って数を上限で抑えるプール(`createThumbPool`) |
| `src/embed/sections-proxy.ts` | iframe モードの保存セクション中継: ホスト側 `createSectionsHost`(下書きの再検証・opId ごとの中断)とフレーム側 `createSectionsProxy` |
| `src/embed/revisions-proxy.ts` | iframe モードの自動保存・版の履歴の中継: ホスト側 `createRevisionsHost`(デザインの再検証・opId ごとの中断)とフレーム側 `createAutosaveProxy` / `createRevisionsProxy`。保存状態は `save:status` イベントでホストへ |
| `src/editor/notices.ts` | スクリーンリーダー向けの読み上げ(`.mc-live`)とエラー通知 |
| `src/editor/layout-controller.ts` | コンテナ幅によるペイン配置の適用(ResizeObserver)、ボトムシートの有効化、compact のパレット・フライアウト。判定の純関数は `layout.ts` |
| `src/editor/bottom-sheet.ts` | 狭い stacked での右パネルのボトムシート(peek / half / full のスナップ、ハンドルのドラッグ・フリック・キーボード、選択への追従、full での inert) |
| `src/editor/panel.ts` | プロパティパネル(アコーディオン式セクション)。文字の書式ボタンは浮動書式バーへ移り、テキストの「文字装飾」セクションは案内のみ |
| `src/editor/upload.ts` | 画像アップロードの検証(`IMAGE_TYPES`、`maxImageBytes` の解決、型/サイズチェック)。パネルと OS ドロップで共用 |
| `src/editor/richtext.ts` | contenteditable が出す HTML の整形(`cleanRichHtml`)、貼り付けの正規化(`normalizePasted`)、キャレット位置の保存・復元、空判定(`isEmptyRich`)、リンク入力の正規化(`normalizeLinkInput`)、色のリセット(`stripColor`)。安全性は `sanitize.ts` 側 |
| `src/editor/color.ts` | OKLCH 計算(ブランドカラー導出用の純関数)。色のパースと WCAG コントラストは `core/color.ts` を再 export |
| `src/editor/theme.ts` | テーマ型 `MailcraftTheme`、`defaultTheme` / `darkTheme`、CSS 変数への反映 |
| `src/editor/icons.ts` | 自作のインライン SVG アイコン |
| `src/editor/styles/*.css` | スタイル。`index.css` が `@import` の順(= カスケード順)で `base` / `toolbar` / `shell` / `canvas` / `sidebar` / `panel` / `layout` / `notices` / `list-view` / `shortcuts` / `preview` / `text-toolbar` / `checks` / `history` / `bottom-sheet` / `inserter` / `gallery` / … / `media-library` を読み込む。ビルド結果は 1 つの `dist/mailcraft.css`。色はすべて `--mc-*` 変数経由(例外はプレビューの端末フレームの描画色など、テーマに依存しない装飾だけ。重大度の色は `--mc-danger` / `--mc-warning` / `--mc-success`) |
| `src/templates/` | スターターテンプレート 8 種(en / ja)。`index.ts` がレジストリ(`starterTemplates` / `createFromTemplate`、別入口 `mailcraft/templates`)、`merge-tags.ts` がマージタグ一覧、`sample.ts` が `createSampleDesign`(メイン入口から re-export)、`kit.ts` が共通の配色(ライト / ダーク)・ブロック部品・ヘッダー / フッター、`starters/*.ts` が各テンプレート、`patterns.ts` がスターターパターン 8 種(`starterPatterns`)。core のみに依存(DOM・i18n 不要)。`createSampleDesign` は `product-launch` を使う |
| `src/i18n/` | `en.ts`(キー定義)/ `ja.ts` / `index.ts`(`createI18n`、`locales`) |

## エディタのモジュール構成

`createEditor`(`editor.ts`)は DOM の骨組みと共有コンテキスト `EditorCtx`(`context.ts`)を作り、各モジュールを **`createX(ctx, deps)` のファクトリ** として組み立てます。
モジュール同士の呼び出しは `deps` に明示的に渡し(`ctx` 経由の暗黙の呼び出しはしない)、イベントリスナーを張るモジュールは `destroy()` を返します。

```
                         editor.ts  (createEditor: 骨組み + 組み立て + 公開 API + 右パネルの差し替え)
                             │ ctx = { store, options, dom, state, i18n, t }   ← context.ts
   ┌──────────────┬──────────┼───────────┬──────────────┬───────────────┬──────────────────┐
 toolbar.ts    sidebar.ts  canvas.ts    keyboard.ts   layout-controller  notices.ts   statusbar.ts
 (上部バー)     ├ palette.ts  ├ chrome.ts (浮動ツールバー)  (document keydown)  (ResizeObserver)   (読み上げ / 通知)  (パンくず)
               │ (追加タイル)  ├ dnd.ts   (D&D, ハンドル)
               └ list-view.ts ├ text-edit.ts (contenteditable 同期・貼り付け・プレースホルダ)
                (アウトライン)  ├ text-toolbar.ts (浮動書式バー・リンク / 色ポップオーバー。.mc-canvas-wrap に配置)
                              ├ inserter.ts (`+` から開く挿入ポップオーバー → actions.insertBlockAt / insertRowAt)
                              └ slash.ts (テキスト内の `/` → inserter をインライン一覧で開く。text-edit.ts のフック経由)
        keyboard.ts (keydown に加え copy / cut / paste も受ける) ├ clipboard.ts (封筒の生成・検証・挿入)
                                                          ├ shortcuts.ts (定義の一元管理: 判定・表記・一覧)
                                                          ├ shortcuts-help.ts (`?` / ⌘/ のダイアログ、検索)
                                                          └ command-palette.ts (⌘K のコマンドパレット)
        media-library.ts (メディアライブラリのダイアログ。panel / canvas の data-media-open から開く → image-upload.ts / options.media)
        共通: actions.ts (追加 / 削除 / 複製 / 移動 / 選択)  focus.ts (再描画をまたぐフォーカス)  image-upload.ts
        純関数・部品: panel.ts  richtext.ts  upload.ts  layout.ts  theme.ts  color.ts  icons.ts  dom.ts
```

- 再描画の入口は 3 つ: `renderAll`(全部)、store の変更通知(`all` = キャンバス + 右パネル、`canvas` = キャンバスのみ)、`withFocus`(`focus.ts`)で包んでフォーカスを保つ。リスト表示(タブが開いているときだけ。`none` = テキスト入力は 1 フレーム 1 回にまとめる)とステータスバー(`statusBar: false` なら無し)は **すべての** 変更通知の後に、`withFocus` の外で再描画する。どちらも自分の要素内のフォーカスを ID / 階層キーで自前で戻す(位置番号で戻す `withFocus` だと並べ替え後に別ノードへ飛ぶため)。キャンバスの再描画は上部バーも描き直す(undo/redo の有効状態のため)。
- 共有の可変状態は `ctx.state`(`device` / `preview` / `focusTextId` / `focusOverride`)だけ。ドラッグ状態は `dnd.ts`、サイドバーのタブは `sidebar.ts`、アップロード中の ID は `image-upload.ts` が持つ。
- 新しい UI 部品は新しいファイル(`createX(ctx, deps)`)として作り、`editor.ts` には組み立ての数行だけを足す。CSS は `styles/<部品>.css` を作り `styles/index.css` に `@import` を 1 行足す(`layout.css` に上書きされる必要がある場合は `layout.css` より前、それ以外は末尾)。

## ブロックの登録表 (`src/core/blocks`, ROADMAP 0-7) 🧱

ブロック種ごとの分岐(`switch (b.type)`)を、**1 種 = 1 つの定義オブジェクト** に集めた。core もエディタも、種類ごとの処理は登録表から引く。
定義には **書き出しに必要なもの**(既定値・正規化・HTML・plaintext・表示名・アイコン)だけを置く。JSON Schema の文面とプロパティパネルの宣言は、`renderHtml` だけを使うサーバー側のバンドルに入らないように別の表へ分けた(PR #39 のレビュー)。それでも定義オブジェクトと参照の分だけ、renderHtml だけのバンドル(minify 後)は main ef2808f の 37,067 B から 37,951 B に増える(+884 B、+2.4%。gzip は +約 0.4KB)。`tests/bundle.test.ts` で main + 3% 以下を確認する。Rolldown がモジュールごとに残すパスのコメントは置き場所で長さが変わるので、取り除いてから測る(基準値 36,657 B)。

```
                    src/core/blocks/registry.ts
                    BUILTIN_BLOCKS = [text, heading, image, button, divider, spacer, html]
                                │  (type → BlockDefinition の Map。並び順 = パレット・schema の順)
        ┌───────────────┬───────┴───────┬──────────────────┐
  defaults.createBlock  validate         render/blocks      render/plaintext
   def.create(id)       def.normalize    def.render(b, x)   def.plainText(b, env)
                        (fieldReader)
  editor/panel.ts : BLOCK_ICON / BLOCK_LABEL = def.icon / def.label からの派生ビュー

  別の表(Record<BlockType, …>。項目が欠けるとコンパイルエラー。登録表との一致はテストでも確認):
    src/core/blocks/schemas.ts   BLOCK_SCHEMAS  ← 各定義ファイルの `<type>Schema`   → schema.ts だけが使う
    src/editor/block-panels.ts   BLOCK_PANELS   ← パネルの宣言(セクション / 部品)  → panel.ts が部品を生成
```

| 項目 | 内容 |
| --- | --- |
| `type` / `label` / `icon` | 種類名、表示名の i18n キー、`editor/icons.ts` のアイコン名 |
| `create(id, labels)` | 既定値(キーの並び = 保存される JSON の並び) |
| `normalize(f, base, d)` | `f` は `fieldReader`(`num` / `str` / `color` / `enum` / `dark`)。id・padding は共通処理で検証済みのものが `base` に入る |
| `render(b, x, trustedHtml)` | HTML。`x`(書き出しの文脈)が無いときはキャンバス用の素の HTML |
| `plainText(b, env)` | text/plain の行。`env` が段落化・見出し・折り返し・リンク表記を提供するので、定義は renderer を import しない(循環しない) |
| `<type>Schema`(定義ファイルの別 export) | JSON Schema のプロパティと説明。範囲は `LIMITS` を共有。normalize と同じファイルに置き、食い違いを防ぐ |
| `BLOCK_PANELS[type]`(editor 側) | プロパティパネルの宣言(セクション id・タイトル・部品 `text` / `number` / `color` / `align` / `select` / `upload` / `hint`)。DOM は panel.ts が作る。間隔(padding)セクションは全種共通で panel.ts が足す |

- **組み込みブロックを 1 種足すには**: `src/core/blocks/<type>.ts`(定義と `<type>Schema`)を 1 つ書き、`BUILTIN_BLOCKS` に 1 行、`BLOCK_SCHEMAS` と `BLOCK_PANELS` に 1 項目ずつ足す(+ `types.ts` の型と i18n の表示名)。後の 2 つは忘れるとコンパイルエラーになる。
- **依存は一方向**: 定義 → `fields` / `ids` / `render/mso` / `render/dark` / `safe` / `sanitize-html`。登録表を import するのは利用側だけ。副作用 import に頼らない(配列から Map を作る)ので、バンドラーが登録を落とすことはない。
- **出力は 1 バイトも変えていない**: ゴールデン(HTML / plaintext)、`designJsonSchema`、`createBlock` / `normalizeBlock` の結果とエラー、パネルの DOM を、移行前の main と突き合わせて確認した。パネルの DOM は `tests/golden/__panel__/*.html` に固定している。
- **まだ登録表を通っていないもの**(後続の PR):
  - `auditDesign`: 種類ごとのチェックが、共通の補助関数(`add` / コントラスト / リンク検査)と絡んでいる。3-3 の `audit.checks` フックでまとめて扱う予定。
  - `editor/canvas.ts`(画像のプレースホルダ)、`editor/palette.ts`(種類の一覧)、`editor/inserter.ts`(#30。`BLOCK_ICON` / `BLOCK_LABEL` を読む)は、この PR では触らず、次の PR で `blockTypes()` / 定義へ寄せる。
  - `list-view.ts` の要約、`text-edit.ts` / `text-toolbar.ts` / `clipboard.ts` の text・heading 専用処理。いずれも未知の種類では何もしないので、新しい種類を足しても壊れない。
- **公開(Phase 3)に向けて**: 形はそのまま `registerBlock()` で受け付けられるようにしてある(`types.ts` は DOM 非依存)。公開 API の案は ROADMAP 3-1 / 3-2 を参照。

## カスタムブロック (`src/core/blocks/custom.ts`, `src/editor/blocks.ts`, Phase 3 第 1 段階) 🧩

詳細と図は [PLUGINS.md](PLUGINS.md)。

- **コア**: `defineBlocks(defs, { trustedBlocks })` が定義を検証して `BlockRegistry`(凍結、`get(type)` / `types()`)を作る。
  `renderHtml` / `renderPlainText` / `auditDesign` は `opts.blocks` を受け、組み込みに無い type をレジストリに回す
  (`render/blocks/index.ts` の 1 行)。レンダラー側が知っているのは `custom-types.ts` のインターフェースだけなので、
  renderHtml だけのバンドルに `custom.ts` は入らない。
- **データ**: `CustomBlock { id, type: 'vendor/name', padding, v?, attrs }`。`normalizeBlock` は `vendor/name` を捨てずに保持
  (attrs は JSON として掃除するだけ。型の正規化はプラグインの `attributes` で描画時に行う)。`BlockType` は組み込みだけのまま。
- **エディタ**: `ctx.blocks`(`createEditorBlocks`)が「このエディタのブロック種」の唯一の窓口。パレット・「+」・「/」・
  リスト表示・パンくず・履歴ラベル・パネルのタイトルは `ctx.blocks.name / icon / types / create` を使う
  (以前の `BLOCK_LABEL` / `BLOCK_ICON` 直参照を置き換え)。プロパティは `panel` の宣言から組み込みと同じ部品で作る。
- **履歴ラベル**: カスタムブロックはラベルに type をそのまま入れ、`formatLabel` がエディタのブロック表で名前に直す。
- **`derive`(ROADMAP 3-3 第 1 段)**: パネルの `write`(`customBlockFields`)が、トップレベルの欄の編集のときだけ
  `CompiledBlock.derive(next, before, key)` を呼び、返った差分を同じ `store.change` の中で正規化して保存する(= 1 回の undo)。
  差分は宣言した属性のうち `key` 以外だけ(コンパイル時に絞る。例外は `console.error` して無視)。正規化がエラーを出す値
  (不正な URL・型違いなど。`Ctx.errors` のその属性のパスで判定)は既定値で上書きせず捨てる。実際に変わった欄は `cbDerived` で
  読み上げ、その欄のノードだけを保存値から作り直して差し替える(`nodes`。注意・文字数・チップ・画像の確認も新しい値に合う。
  捨てた URL の記憶 `rememberDropped` は消す)。パネル全体は作り直さない(入力中の欄のフォーカスと、blur の直後のクリックを
  失わないため。例外: blur で保存する欄から、その編集で作り直される欄そのものをクリックしたときは、そのクリックが失われることがある。PLUGINS.md 参照)。読み込み・ブロックの貼り付け・undo・リスト項目・API では呼ばない。
- **プラグイン無し、新しい版のブロック**: キャンバスはプレースホルダ(`.mc-cb-missing`)、書き出しは出力しない + 監査 `block-unknown`、
  埋め込み SDK の警告 `custom-block-missing`。組み込みでない種類かどうかは `isForeignType`(registry.ts)、文言の使い分けは `EditorBlocks.missing`。
- **埋め込み**: inline は `init({ blocks })`、iframe はフレーム側の `startFrame({ blocks })`(関数は postMessage を越えられない)。
- **公式ブロック** (`src/blocks/*.ts`、エントリ `mailcraft/blocks`、ROADMAP 3-5): 公開 API だけで作り、コアには手を入れない。
  - `list.ts`: 箇条書きと番号付き。マークだけに色を付けるため、`<ul>` ではなく 1 項目 = 1 行の表で書き出す。要件は `docs/requirements/list-block.md`。
  - `table.ts`: 文だけの表(データの表なので `role="table"` と `<th scope="col">`)。等幅の列と途中で折り返せる文で、メディアクエリ無しでもスマホに収まる。パネルの格子は `src/editor/table-field.ts`(`table` 属性ならどのプラグインでも使える)。要件は `docs/requirements/table-block.md`。
  - `menu.ts`: 横並びリンク。
  - `social.ts`: SNS リンク。既定は文字のボタンで、Outlook には表のセル、それ以外には折り返すインライン要素で書き出す。アイコンは `createSocialBlock({ iconBaseUrl })` のときだけ使い、ファイル名は固定、ロゴは同梱しない。
  - `video.ts`: リンク付きサムネイル + 再生の案内。重ね表示なし。YouTube のリンクを入れるとサムネイルを `derive` で埋める(前のリンクの YouTube サムネイル以外は上書きしない)。空のままのものは監査で案内し、書き出しは保存値のみ。
  - 一覧欄の見出し(`titleKey`)が select の場合は、値ではなく選択肢のラベルを表示する(`panel.ts`)。

## ブロックインサーター (`inserter.ts`, ROADMAP 1-1)

```
 canvas.ts が描く入口(すべて absolute 配置 = メールの見た目・レイアウトは変えない)
   ・各ブロックの上端 (+ before) / 下端 (+ after)  … マウス用。縁の内側に幅 64px・高さ clamp(0, 50% - 2px, 4px) の当たり判定
       (ブロック間は 4px + 4px。薄いブロックでも中央 4px 以上は奪わず、4px 未満のブロックは帯なし)。帯にホバーしたときだけ丸い + が
       出てクリックできる。帯はフォーカスを受けない(Esc で閉じるとフォーカスはそのブロックへ戻る)
   ・行の上下端の + … キャンバスの左外(ページ余白)。メールの中身には重ならない
   ・選択中のブロック / 行の浮動ツールバーの + (data-act="insert") … キーボード (Tab → Enter) とタッチの入口
   ・空の列 (button.mc-empty-col) / 空のキャンバス (最初のブロックを追加) / メールの後 (.mc-ins-append, ページ側)
        │ open(at: InsertAt, { anchor, tab, focusSearch })
        ▼
 popover (role=dialog)  検索 (role=combobox + aria-activedescendant) / タブ (blocks | rows | patterns) / listbox
        │ Enter・クリック・タップ
        ▼
 actions.insertBlockAt / insertRowAt ─▶ store.change (undo 1 段) ─▶ 選択 + フォーカス + 見えていなければスクロール + 読み上げ
```

- **InsertAt**: `{ kind: 'col', colId, index }`(ブロックは列のその位置へ、行レイアウトはその列の行の直後へ)/ `{ kind: 'row', index }`(行間。ブロックは 1 列の新しい行になる)。開いている間にデザインが変わって列が消えた場合は末尾に入れる(`resolveAt`)。
- **キーボード**: キャンバスのロービング(1 タブストップ)は維持する。縁の `+` と行の `+` は `tabindex=-1`(マウス用)で、キーボードは選択中のブロック / 行の **浮動ツールバーの `+`**(ツールバーの末尾。狭い列でツールバーが左にはみ出しても右端は画面内に残るため)から開く。空の列のボタンは、その行か行内のブロックが選択中のときだけタブ順に入る。末尾の「ブロックや行を追加」ボタンは常にタブストップ。ポップオーバー内は `Tab` で検索 → タブ → (シートでは閉じる)を巡回、矢印はグリッド移動(ブロック 3 列 / 行 2 列、グループをまたぐ)、文字入力中の `←→` はキャレット、矢印を使った後は候補移動。`Esc` は開いた `+` へフォーカスを戻す。ポップオーバー内の **すべての** keydown を `stopPropagation` する(既定動作は止めない)ので、どの要素にフォーカスがあってもエディタのショートカット(Esc の選択解除・Delete・`?`・Ctrl+Z など)には届かない。件数・「結果なし」は常設の visually-hidden な `role=status` で読み上げる。
- **検索**: `foldSearch` で NFKC・小文字化・カタカナ→ひらがな・空白除去してから、ラベル完全一致 > 前方一致 > 部分一致 > ASCII の部分列(タイプミス)で採点。ラベルは **内蔵の全言語** から取るので UI 言語に関係なく「画像」「image」「がぞう」が通る。先頭の `/` は無視(1-2 用)。メタデータは既存の `BLOCK_ICON` / `BLOCK_LABEL` / `LAYOUTS` から読む(登録表 0-7 は未導入)。
- **狭い画面・タッチ**: エディタ幅または画面幅がホストの `layout.breakpoints.sheet`(既定 600px、以下で。0 ならシートにしない。プロパティのボトムシートと同じ設定値、#47)ならボトムシート(`aria-modal`、背景を暗くして背景のスクロールをロック、幅はエディタのコンテナに合わせる、挿入位置がシートの上に見えるようスクロール)。タッチで開いたときはダイアログ本体にフォーカスする(スクリーンリーダーはダイアログに入り、ソフトキーボードは出ない)。
- **スクロール**: 挿入後・シート表示時のスクロールは `scrollWithinEditor`(エディタ内のスクロール領域だけを動かす)。`scrollIntoView` はホストページの `overflow:hidden` の親までスクロールしてエディタ全体をずらすため使わない。
- **プロパティのボトムシート(#35)との重なり**: 挿入シート(z-index 40、背景 39)はプロパティシート(30)の上に出る。プロパティシートの状態(peek / half)は変えず、Esc は挿入シートだけを閉じて(キーは外へ伝播させない)ツールバーの `+` にフォーカスを戻す。
- **D&D との共存**: ドラッグ中(内部ドラッグは `dnd.ts` の `mc:dragstart` / `mc:dragend` で、マウスもタッチ / ペンも同じ。OS からのファイルだけは HTML5 の `dragenter` → `drop` / `dragend` で検知)は `.mc-ins-dragging` で `+` を `pointer-events:none` にし、ドロップ判定(`dnd.ts`)に一切影響させない。開いていたポップオーバーは閉じ、`onCancel` を呼ぶ(開き直し時も前の要求の `onCancel` を呼ぶ)。
- **安全性**: 検索語は `textContent` でのみ表示(`h()` は文字列を HTML として解釈しない)。
- テスト: `tests/inserter.test.ts`(検索の純関数・挿入位置・キーボード・API)、実ブラウザ `tests/e2e/inserter-real.mjs`(マウスのみ・キーボードのみ・390px タッチ、結果は JSON Lines にも出力)。スクリーンショット: `docs/images/inserter/`。

## スラッシュコマンド (`slash.ts`, ROADMAP 1-2)

```
 テキストブロック(編集中)で input (insertText "/", isComposing=false)
   └─ atLineStart(editable, 位置)? ── いいえ(語中・URL・同じ行に文字)→ 何もしない(ただの文字)
        │ はい
        ▼
 inserter.open(at = そのブロックの直後, { inline: true (縦 1 列), focusSearch: false, anchor: () => キャレットの矩形, onActive, insert })
   ・以降の input で `/` 〜キャレットの文字列を setQuery(IME 変換中の文字も反映)
   ・keydown: ↑↓ / Enter / Esc を inserter.handleKey へ(変換中 = isComposing / keyCode 229 は IME に任せる)。使ったキーは
     preventDefault + stopPropagation(改行やエディタのショートカットに届かない)
   ・閉じる: Esc、`/` を消す、キャレットが `/` より前へ、空白で始まる / 改行 / 33 文字以上、クリック、blur、Tab → 文字はそのまま
        │ Enter・クリック
        ▼
 run(item): DOM から "/query" を消す → store.change(1 段、label = { key: 'histSlashInsert', name })
   ・ブロック: 空になったら置き換え(同じ位置)、文字が残れば直後へ
   ・行レイアウト: 空のブロックが行の唯一のブロックなら行ごと置き換え、それ以外は行の直後へ(空のブロックは削除)
   → 選択(テキストならキャレット、それ以外はブロックにフォーカス)+ 必要ならスクロール(actions.reveal)+ 読み上げ
```

- **対象**: テキストブロックのみ(Gutenberg も段落だけ)。見出しは 1 行のプレーンテキストで「A/B テスト」「2026/12」のように `/` を含むことが多いので、`/` は常に文字として入る(オーナー判断)。
- **一覧の形**: `+` のポップオーバー(1-1)は 3 列 / 2 列のグリッドのまま、スラッシュの一覧は **縦 1 列**(アイコン・ラベル・1 行のヒント、約 8 件を表示して残りはスクロール)。キーボードで絞り込みながら上下に選ぶ操作と、キャレット横の狭い表示に合わせた(Gutenberg / Notion と同じ)。`←→` は常に本文のキャレット移動に使う。ヒントの文言は i18n の `slashHint*`。
- **ARIA**: 編集中の要素は常に `role=textbox`(`aria-multiline=true`)のまま。role を combobox に切り替えると NVDA / VoiceOver がフォーカスを読み直し、複数行の情報も失われるため(#65)。Gutenberg / Lexical と同じく、開いている間だけ `aria-autocomplete=list` / `aria-expanded=true` / `aria-controls`(一覧の **listbox** の id。結果 0 件でも空の listbox を残すので常に解決できる)/ `aria-activedescendant`(現在の候補。`onActive` で同期)を付け、閉じたら外す。インライン一覧のポップアップ自体は dialog ではない(role なし、tabpanel もなし)。フォーカスは常に本文に置く
- **ソフトキーボード**: 一覧の配置は `window.innerHeight` ではなく `visualViewport`(`visibleViewport()`)を基準にする。iOS Safari / Android Chrome はキーボードを出しても visual viewport だけが縮むため、innerHeight 基準だと一覧がキーボードの下に隠れる。`visualViewport` の `resize` / `scroll` で置き直し、閉じるとき(destroy を含む)にリスナーを外す。一覧の下端は見えている範囲の下端を超えない。挿入シートの `bottom` も同様にキーボードの上へ
- **行の後始末**: `/コマンド` だけの行(`<p>/img</p>`、Chrome の `<div>/img</div>`、`text<br>/img`)から挿入したときは、空になった行(空のブロック要素や前後の `<br>`)を消す(`dropEmptyLine`)。テキストブロックに空行が残らない
- **IME**: `/` の判定は `inputType === 'insertText'` かつ `isComposing === false` のときだけ。変換で確定した `/`・全角の `／` では開かない。古い WebKit は `compositionend` のあとに確定文字を別の `insertText` で送るので、スラッシュ(`/` / `／`)を含む確定のあとは 1 回だけのスキップを仕掛け、直後の入力が `/` か `／` の `insertText` なら無視する(ほかの入力や実キーの押下で解除)。時間の窓は使わないので決定的(#65。以前の 50ms 判定は単独実行のテストで落ちていた)。開いた後の日本語(`/がぞう`)は変換中の文字列でも絞り込む。
- テスト: `tests/slash.test.ts`(`atLineStart`・挿入位置・置き換え・Esc / Backspace / blur・IME・ARIA)、実ブラウザ `tests/e2e/slash-real.mjs`(CDP の `Input.imeSetComposition` で日本語変換、390px、結果は JSON Lines)。スクリーンショット: `docs/images/slash/`。

## 設計の判断メモ

1. **キャンバスもメール HTML と同じ `renderBlockContent` を使う** → 編集画面と出力結果のズレを最小化。
2. **undo はスナップショット方式**(JSON 文字列を積む)。実装が単純で壊れにくい。連続入力は `coalesceKey` で 1 ステップにまとめる(800ms。ラベルは最初のステップのもの)。ラベルは `store.change(fn, { label })` で明示もできるが、通常は `store.labeler`(editor.ts が `inferLabel` を設定)が変更前後の差分から決める。各モジュールの `store.change` 呼び出しを書き換えずに済み、新しい操作も自動で名前が付く(判別できなければ「編集」)。ラベルはメッセージキーで保持し表示時に翻訳するので、言語を切り替えると履歴の表示も切り替わる。
3. **再描画スコープ** (`all` / `canvas` / `none`): パネルの input 操作中にパネルを作り直すとフォーカスが飛ぶため、プロパティ編集は canvas のみ再描画、テキスト入力は再描画なし。
4. **D&D はマウスが HTML5 Drag and Drop、タッチ / ペンが Pointer Events**(HTML5 D&D はタッチで動かないため)。タッチは長押し(400ms)で持ち上げ、それより前に動いたらスクロールとみなす。持ち上げ後は非 passive の `touchmove` で画面のスクロールを止め、`elementFromPoint` で指の下の要素からマウスと同じ `targetAt` でドロップ先を決める。`dragover` 中は `dataTransfer` が読めないため、ドラッグ中の中身は `dnd.ts` 内の変数 `drag` に保持。ドロップ位置は「ポインタ Y 座標とブロック中央の比較」でインデックスを決める。
5. **メール HTML は table + inline style**。Outlook 等は `<div>` レイアウトや外部 CSS に弱いため。詳細は下の「書き出し HTML の構造」。

## UI の構成

```
┌ 上部バー: [元に戻す/やり直す]        [デスクトップ|モバイル]            [プレビュー] ┐
├──────────────────┬────────────────────────────┬───────────────────────┤
│ 左: 追加ツール    │ キャンバス(ページ背景>本体) │ 右: コンテキストパネル  │
│ タブ: コンテンツ|行|リスト│ 行・ブロックにホバー/選択で │ ・未選択: 全体設定(Body)│
│ ・コンテンツ:     │ 枠と浮動ツールバー          │ ・選択中: プロパティ    │
│   ツールのタイル  │                            │   (折りたたみ式セクション)│
│ ・行: 列レイアウト │                            │                       │
│                  │ ステータスバー: Body › Row 2 › …│                       │
└──────────────────┴────────────────────────────┴───────────────────────┘
```

- **左サイドバー** (`renderSidebarEl`): 「追加」系のみ。選択状態に依存しないため、選択変更では再描画しません(ドロップ完了時にドラッグ元タイルが差し替わるのを避けるため)。タブ状態は `tab`(`content` | `rows` | `list`)。例外は **リスト表示** タブで、選択と構成を映すため変更通知ごとに `sidebar.renderList()` でツリーだけを描き直す(タイルは描き直さない)。サイドバー要素の `data-active-tab` でレイアウト別の見せ方を切り替える: wide はサイドバー幅、compact はアイコンレールの横に重ねるオーバーレイ(キャンバス幅を変えない。開いている間はルートの `mc-lv-open` でメール本体をオーバーレイの右へずらし、キャンバス領域を横スクロール可能にする。ツリーで選んだブロックはオーバーレイに隠れない位置へスクロール。× / パネル内どこでも Esc / 他タブ / キャンバスの pointerdown で閉じる)、stacked は上部ストリップ内で高さ 260px 上限のスクロール。
- **ステータスバー**(`statusbar.ts`): キャンバスと縦に並ぶ `.mc-center` の下端。パンくずの各段(Body / 行 / ブロック)で選択できる。列は選択単位が無い(設定は行に属する)ので表示のみ。プレビュー中は非表示。
- **右パネル** (`renderPanelEl`): 選択状態から表示を決めます。何も選択していなければ全体設定、行/ブロックを選択すればそのプロパティ(テキストブロックは文字装飾セクション付き)。キャンバスの空白クリックで選択解除すると全体設定に戻ります。`data-view="body|props"` で状態を確認できます。
- アコーディオンの開閉状態は `collapsed` セットに保持し、再描画しても維持します。
- 「プレビュー」はエディタ全体を覆うダイアログを開く(次の「プレビュー」節)。上部バーのデスクトップ/モバイルは **編集キャンバスの幅** の切替のまま。レイアウトの切替は次節。配色は `--mc-*` テーマ変数のみを使うためダークモードにも追従します。

## プレビュー (`preview.ts`, ROADMAP 1-5)

キャンバスの見た目ではなく、**実際に送られる HTML(`renderHtml(design)`)** を iframe で表示します。書き出しの `<head>` の `@media` もそのまま効くので、モバイル幅では `stackOnMobile` の行が縦積みになります。

```
 [プレビュー] ─▶ renderHtml(design) ─┬─▶ htmlBytes ─▶ 「HTML 9.5 KB」(90KB〜 黄 / 102KB 超 赤「Gmail で切れます」)
                                    ├─▶ inboxInfo ─▶ 受信箱の 1 行(件名 = <title> / プリヘッダー。無ければ本文冒頭 + ヒント)
                                    └─▶ buildPreviewDoc(DOMParser の不活性文書で加工 → 再シリアライズ) ─▶ <iframe sandbox="" srcdoc>
                                           ├ CSP meta: default-src 'none'; img-src http: https: data: blob: cid:; style-src 'unsafe-inline'
                                           ├ <meta name="referrer" content="no-referrer"> / <base target="_blank">(リンクの target は除去)
                                           ├ <a>/<area> の target を除去、<meta http-equiv="refresh"> を削除(正規表現ではなく DOM で)
                                           └ ダーク時: <style> 内に prefers-color-scheme: dark があればそれを有効化(本文テキストは触らない)、無ければ色反転
 端末: デスクトップ(ペイン幅、最小 max(640, 本文幅+40)) / タブレット 768×1024 / モバイル 375×667、回転で縦横入替
```

- **セキュリティ**: iframe は `sandbox=""`(allow-* なし = スクリプト・フォーム・ポップアップ・top 遷移不可、opaque origin)。**`allow-scripts` と `allow-same-origin` を同時に付けてはいけない**(iframe が自分の sandbox を外せる)。通信は CSP によりメール内の画像のみ(スタイルシート・フォント・iframe・fetch は遮断)。普通のクリックではリンクは開かない(ポップアップがブロックされる)。中クリック / Ctrl・Shift クリックはブラウザ自身の「新しいタブで開く」で、エディタや iframe は遷移しない(`tests/e2e/preview-real.mjs`・`interactions-real.mjs` B3 で確認)。
- **ダーク表示はシミュレーション** であることを UI(ボタンの「simulated」バッジと説明文)で明示する。実際の各メールソフトの挙動(Apple Mail はメールの CSS を尊重、Gmail / Outlook アプリは独自に反転、など)は再現しない。iframe 要素には `color-scheme: dark` も付ける。
- **操作**: Esc / 閉じるボタンで閉じ、フォーカスは開いたボタンに戻る。ダイアログ外は `inert`、Tab は先頭と末尾の番兵で循環。ダイアログ内の keydown はエディタのショートカット(undo・Delete 等)に届かない。最後に選んだ端末・回転・ダークは `localStorage`(`mailcraft:preview`)に保存(使えなければそのエディタ内だけで記憶)。
- 旧「キャンバスのプレビューモード」(`state.preview` / `.mc-previewing` / `.mc-preview`)はツールバーから使われなくなった。`canvas.ts`・`shell.css`・`canvas.css` の分岐は他 PR の所有範囲のため残置(`exitPreview` の文言は埋め込み SDK の `showPreview` が使用中)。整理は別 PR で。
- **タブ**: HTML / プレーンテキスト / チェック(WAI-ARIA tabs、←→ Home End で移動)。プレーンテキストは `renderPlainText(design, { width })` を `textContent` で表示し、1 行の幅(折り返さない / 60 / 72 / 78。既定 78)とコピー(Clipboard API、使えなければテキストを選択して `execCommand('copy')`)。幅と最後のタブは記憶する。チェックのタブは次節。
- 既知の制限: iframe の中にフォーカスがあると Esc は届かない(sandbox で script 不可のため)。外部 `<link>` の Web フォントは読み込まない(代替フォントで表示)。プレビューは常に安全側(`trustedHtml` なし)の書き出しを表示する。埋め込み SDK の `showPreview()`(`src/embed/preview.ts`)は別実装のままで、上記の純関数への寄せは今後の課題。

## 保存セクション (`sections.ts` / `sections-ui.ts`, ROADMAP 4-2)

```
行パネル「セクションとして保存…」 ─▶ ダイアログ(名前・カテゴリ・含める行) ─▶ sanitizeDraft ─▶ adapter.save
adapter.list ─▶ sanitizeSectionList ─┬▶ インサーター「パターン」タブ / 検索(InserterItem.rows())
                                     ├▶ スラッシュ「/名前」(slash.ts は item.rows() があれば複数行を挿入)
                                     └▶ パレット Rows タブ「マイセクション」(挿入・名前変更・削除)
挿入 = cloneSectionRows(新しい id)→ actions.insertRowsAt を 1 回の store.change(ラベル「セクションを挿入: 名前」)
```

- アダプタが無いと `enabled()` が false で、パネルのボタン・パレットの群・インサーターの項目はどれも作られません。
- アダプタとの間を通るものはすべて信用しない入力として扱います: 行は `validateDesign` で正規化し、テキスト / HTML ブロックは `sanitizeRichText`、名前は制御 / bidi 文字を除いたプレーンテキスト(表示は textContent)。件数・行数・サイズは `SECTION_LIMITS` で上限。エラーはコードだけを見て翻訳した文言を出します。
- サムネイルはセクションの行をメールの body 設定のまま `renderHtml` し、`buildPreviewDoc` を `sandbox=""` の iframe に入れたもの(thumbs.ts、ギャラリーと共通)。600KB を超えるものはアイコン。パレットは `IntersectionObserver` で近くのものだけ作り、同時に 24 個まで。
- スラッシュへの差し込みは最小限のフック: `InserterItem` に `rows?()` を足し、slash.ts はそれがあれば行レイアウトと同じ位置に複数行を入れます。

## 自動保存と版の履歴 (`revisions.ts` / `revisions-ui.ts`, ROADMAP 1-9)

```
store.subscribe ─▶ createAutosave: デザインが前回保存と違えば pending ─(debounceMs、既定 1.5 秒)─▶ autosave.save(design, { reason: 'idle' })
                     ├ visibilitychange(hidden)/ pagehide ─▶ すぐ保存(reason 'hidden')
                     ├ saveNow() / 「再試行」 ─▶ 保存(reason 'manual'、未変更でも保存)
                     └ 保存中の変更 ─▶ 終わってからもう 1 回(同時に 1 件だけ)
状態: idle → pending → saving → saved / error ─▶ ステータスバー `.mc-save`、onStatus、getSaveState()、(SDK)save:status

起動時: autosave.recover() ─▶ sanitizeDraftResult ─▶ 開いたデザインと違い、まだ編集していなければバナー
          復元 = store.change 1 回(ラベル「下書きを復元」)→ markSaved / 破棄 = autosave.discard()

履歴ポップオーバー「版の履歴…」/ openRevisions() ─▶ ダイアログ
   revisions.list ─▶ sanitizeRevisionList(新しい順・重複除去)─▶ 一覧(role=listbox、矢印キー)
   選択 ─▶ revisions.load ─▶ sanitizeStoredDesign ─▶ sandbox="" iframe のプレビュー
   復元 = store.change 1 回(ラベル「版を復元: 名前」)、名前を付けて保存 = revisions.save、削除は確認つき
```

- オプションが無ければ何も作りません(状態表示・バナー・「版の履歴…」とも無し)。
- 返ってくるデザインはすべて信用しない入力として扱います: `validateDesign` で正規化し、テキスト / HTML ブロックは `hardenBlock`(sections.ts と共通、`sanitizeRichText`)、5 MB を超えるものは捨てます。ラベル・作成者はプレーンテキスト(textContent で表示)。
- 一覧・読み込みは世代番号と AbortController で古い応答を捨てます(保存の後に届いた古い一覧で、保存したばかりの版が消えないように)。読み込んだデザインは最近見た 10 件までにし、ダイアログを閉じると捨てます。
- 失わないための約束(#92 レビュー):
  - `destroy()` は未保存の変更を 1 回保存します(fire-and-forget)。React の作り直しでは、新しいエディタに `recover` を渡しません。
  - ページを離れるときの保存は、実行中の保存の後ろに並ばず、すぐに出ます。
  - 下書きが未決定の間(`hold`)は idle 保存を止めます。ページを離れるとき・`saveNow`・`destroy` の保存は `draftPending: true` を付けて出ます。
  - `loadDesign` の後でも下書きと比べ直します。
  - `markSaved` は世代番号を進め、実行中の保存が終わっても `last` を古いデザインに戻しません。
  - 同じ内容の再試行は同じ `meta.id` で出ます。
- 置き換えはギャラリーの適用と同じく、デザインのキーを消して `Object.assign` する 1 回の `store.change` なので、undo 1 回で戻せます。

## パターン (`patterns.ts`, ROADMAP 4-2 第 2 段)

```
EditorOptions.patterns(配列、エディタごと。グローバル登録なし)
   │  cleanPatterns(id 必須・重複除去・200 件まで)
   ▼
 rowsOf(p) = sanitizeSectionRows(p.rows ?? p.create({ locale })) … id + 言語ごとにキャッシュ
   ▼
 InserterItem { group: 'patterns', hint: カテゴリ名, insertLabel: 「パターンを挿入: 名前」, rows(): 新しい id で複製, visual: サムネイル }
   ├▶ インサーター「パターン」タブ(パターン → マイセクションの順。両方あれば見出し付き)
   └▶ スラッシュ(slash.ts は item.rows() があれば複数行を 1 回の store.change で挿入)
```

- 組み込みの 8 種は `src/templates/patterns.ts`(`starterPatterns`、別入口 `mailcraft/templates`)。テンプレートと同じ `kit.ts` の部品・配色で、行ごとにライト / ダークの背景を持つのでどこに挿入しても読めます。
- サムネイルは保存セクションと同じ thumbs.ts(`sandbox=""` の iframe、メールの body 設定でキャッシュ、64 件 LRU)。
- 埋め込み SDK はテンプレートと同じく `patternsToData`(ホスト側で `create()` を呼んで素のデータに)→ フレーム側 `sanitizePatterns`。

## テンプレートギャラリー (`gallery.ts`, ROADMAP 4-4)

```
 入口: 空キャンバスの「テンプレートから始める」(canvas.ts) / editor.openTemplateGallery() / SDK openTemplateGallery()
   │       ※ どれも options.templates があるときだけ
   ▼
 templates: 配列 ──────────────┐
            () => Promise<配列> ┴─▶ cleanTemplates(使えないものを除外・id 重複除去) ─▶ 一覧(初回だけ読み込み、結果を保持)
   ▼
 ┌ dialog(aria-modal、背景の .mc-root 子要素は inert、Tab を閉じ込め、keydown はエディタへ伝えない) ─────────┐
 │ [検索] [すべて|オンボーディング|…]       │  名前 / 説明                    [PC|スマホ]  │
 │ ┌カード┐┌カード┐  ← listbox + roving    │  ┌ 書き出し HTML(大) ────────────┐           │
 │ │thumb ││thumb │    tabindex              │  │ sandbox="" iframe + CSP          │           │
 │ └──────┘└──────┘  ← IntersectionObserver │  └──────────────────────────────────┘           │
 │                     で見えたら iframe 生成│                     [このテンプレートを使う]     │
 └────────────────────────────────────────────────────────────────────────────────────────────┘
   幅 <= layout.breakpoints.sheet: 下からのボトムシート。一覧 → カードを選ぶとプレビュー(「テンプレート一覧」で戻る)
   ▼ 使う
 デザインが空 ─▶ そのまま適用 / 空でない ─▶ 「置き換えますか?」(Esc / キャンセルで戻る)
   ▼
 store.change(デザイン全体を差し替え, { label: 'Apply template: X' })  ← undo 1 回で元に戻る。行・列・ブロックの id は振り直し
```

- **本体のバンドルにテンプレートを含めない**: エディタは `mailcraft/templates` を static にも dynamic にも import しない。テンプレートは
  ホストが `templates` で渡す(デモは `() => import('../src/templates')` のローダーで別チャンクにしている)。`tests/bundle.test.ts`
  の editor-only バンドルにテンプレートの文面が入らないことを確認している。`StarterTemplate` はそのまま `EditorTemplate` として渡せる。
- **サムネイルとプレビュー**: `renderHtml` → `buildPreviewDoc`(プレビュー 1-5 と同じ CSP・リンク無効化)→ `sandbox=""` の iframe。
  サムネイルはメールを 640px 幅で組み、カード幅に `transform: scale()` で縮小(`--mc-gl-ts`、ResizeObserver で追従)。
  生成した srcdoc はテンプレート × 言語ごとにキャッシュする。サムネイルは装飾(`aria-hidden`、pointer-events なし)。
- **文字列は textContent**: 名前・説明・カテゴリ・検索語はすべて `h()` のテキストノードで出す(ホストのデータに HTML を書かれても効かない)。
- **キーボード**: 検索欄で ↓ → カード、←→↑↓ / Home / End で移動(列数は実際の配置から数える)、Enter → 「このテンプレートを使う」。
  Esc は段階的(確認 → シートのプレビュー → 閉じる)。閉じると開いた要素へフォーカスを戻す。
- **埋め込み SDK**: `templates` は SDK 側で `create({ locale })` を呼んで純データにしてから送り、フレーム側の `sanitizeTemplates` が
  型・長さを確認し、デザインを `validateDesign` に通す。メソッド `openTemplateGallery` は `BACKEND_METHODS` の許可リストに追加。
- 既知の制限: ツールバーのボタンは未追加(`toolbar.ts` は別担当。ホストは `openTemplateGallery()` で自前のボタンから開ける)。
  サムネイルの iframe は見えている間だけ作り、画面外に出たら外す(同時に最大 `MAX_LIVE_THUMBS` = 24 個。200 件で e2e 確認)。
- **フォーカス**: サムネイルは `inert`(中のリンクも Tab で辿れない)、iframe はすべて `tabindex=-1`。プレビューの中をクリックして
  フォーカスが iframe に入った場合は、親ウィンドウの `blur` で検知して「このテンプレートを使う」へ戻す(iframe の中では keydown が
  ダイアログに届かず、Esc や Tab の閉じ込めが効かなくなるため)。

## テスト送信 (`send-test.ts` / `send-test-ui.ts`, ROADMAP 6-4)

```
ツールバー「テスト送信」 ─▶ ダイアログ(.mc-sec-* の枠を流用。390px では下からのシート)
  宛先 ─▶ parseRecipients(形式・重複・上限)─▶ 許可ドメイン
  件名 / サンプル値の切替(既定 ON)─▶ renderHtml + renderPlainText(差し込みタグをサンプル値に)
  監査 ─▶ エラーがあるときだけ確認 ─▶ options.send(req) ─▶ 10 秒のクールダウン
```

- 送るのはホストです。エディタは組み立てとチェックだけを行います。
- 宛先は個人情報なので、エディタは localStorage に書きません。直前の宛先はセッション中のメモリにだけ持ちます。覚えるかどうかはホストのフック(`defaultRecipients` / `rememberRecipients`)が決めます。
- 再試行は同じ `idempotencyKey` で出ます。送信中と送信直後(10 秒)はボタンを無効にします。
- エラーはコード(`SendTestError`)から訳した文だけを出します。サーバーの文言は出しません。
- iframe モードでは `send-test-proxy.ts` が要求を中継し、ホスト側で宛先・サイズをもう一度チェックします。

## 送信前チェックの UI (`checks.ts`)

`auditDesign`(core)の結果をエディタに出す部分です。

```
 store の変更 ──(400ms debounce、design / ロケール / 件名が同じなら再計算しない)──▶ auditDesign(design, { locale, ...options.audit })
        │                                                                              │
        │                                                     ┌────────────────────────┼─────────────────────────┐
        ▼                                                     ▼                        ▼                         ▼
 editor.audit(opts) (同期、即時)                   キャンバス右下のバッジ        プレビューの「チェック」タブ     options.onAudit(issues)
                                                (エラー / 警告の件数。クリックで   (重大度ごとのグループ、場所、
                                                 チェックタブを開く)              メッセージ、直し方。クリックで ─▶ プレビューを閉じて
                                                                                                              行 / ブロックを選択・スクロール・フォーカス
                                                                                                              (プリヘッダーは全体設定の入力欄)
```

- メッセージ・`params` にはユーザーの内容(リンクの文言・URL)がそのまま入るので、**すべて `textContent` で描画**する(`innerHTML` は使わない。テストと e2e で `<img onerror>` が文字列のままであることを確認)。
- 「直し方」の文言は i18n の `ckFix-<code>`(en / ja、全コード分。テストで網羅を確認)。
- 件名はデザイン JSON に無いので、`audit.subject`(文字列か関数)を渡したときだけ確認する。渡されていなければタブにその旨を表示する。関数の場合は 1 秒ごとに値を見て、変わっていれば再計算する(デザインを編集しなくてもバッジと `onAudit` が追従する)。
- `onAudit` の初回はエディタ作成直後の microtask で呼ぶ(`createEditor` が返った後なので、コールバック内でエディタのインスタンスを使える)。`editor.audit()` を引数なしで呼ぶと問い合わせとして働く(デザイン / 言語 / 件名が前回と同じならキャッシュを返し、保留中の変更があればその場で再計算してバッジを更新、結果が変わったときだけ `onAudit` を呼ぶ)。`onAudit` の中から呼んでも再帰しない(再入ガード)。引数付きは一回限りの結果を返すだけ(`undefined` の項目は「指定なし」扱い)。
- 重大度の色はテーマ変数 `--mc-danger` / `--mc-warning` / `--mc-success`(と `-contrast` / `-ink` / `-soft` / `-line`)を使う。`theme.ts` がライト / ダーク / ブランドの背景ごとに導出し、`-ink` はパネルと `-soft` の両方に対して 4.5:1 以上、塗りの上の文字(`-contrast`)も 4.5:1 以上(unit テストと `checks-real` のダーク表示で確認)。通知(`notices.css`)とプレビューのサイズ表示も同じ変数に揃えた。
- プリヘッダーの入力欄は `data-field="body.preheader"`(`panel.ts`)で探す(ラベル文言には依存しない)。
- `audit: false` でバッジとタブを出さない(`audit()` と `onAudit` は使える)。ツールバー(`toolbar.ts`)には手を入れず、入口はバッジ(`.mc-center` に追加)とプレビュー内のタブ。
- 埋め込み SDK: `audit(opts)` をメソッドの allow-list(`BACKEND_METHODS`)に追加。postMessage 越しの引数は `subject` / `locale` / `disable`(既知のコードの `true` のみ)/ `placeholders`(文字列のみ、件数・長さ制限)だけを通す。

## レイアウトの切替 (`layout.ts`)

ライブラリは他サイトの一部として埋め込まれるため、**ブラウザ幅(`@media`)ではなくエディタ自身のコンテナ幅**で形を決めます。

```
 ResizeObserver(root) ──幅(px)──▶ resolveLayout(layout, width) ──▶ root.dataset.layout = wide | compact | stacked
                                      ▲                                     │
 createEditor({layout}) / setLayout() ┘ (mergeLayout で検証・累積)           ▼
                                                        CSS: .mc-root[data-layout=compact] .mc-sidebar { ... }
```

- 幅の判定は `auto` のとき `幅 >= breakpoints.compact` → wide、`>= breakpoints.stacked` → compact、それ未満 → stacked(既定 1100 / 820)。`split` / `compact` / `stacked` は幅に関係なく固定。
- **CSS は `data-layout` 属性だけ**を見ます(旧 `@media (max-width:820px)` は廃止)。そのため広い画面の狭いカラムに置いても縦積みになります。
- レイアウト変更では **再レンダリングしません**。属性と CSS 変数(`--mc-left-w` / `--mc-right-w`)を書き換えるだけなので、選択・スクロール・フォーカス・パレットの DOM はそのままです。
- `compact` は左サイドバーをタブだけの細いレールにし、Content / Rows のタブで **パレットのフライアウト**(レールの右に重なるオーバーレイ。キャンバス幅は変わらない)を開きます。開閉は `layout-controller.ts`(サイドバーの `data-flyout` と、タブの `aria-expanded`)。sidebar.ts / palette.ts は変更せず、イベントの委譲だけで扱います。`layout.paletteFlyout: false` で従来の「タイルが常に見える細いレール」に戻せます(root に `data-palette-flyout="off"`)。
- **ドラッグのライフサイクル**: `dnd.ts` は内部ドラッグ(パレットのタイル・ブロック / 行・リスト表示の項目)を、マウスの HTML5 でもタッチ / ペンの Pointer Events でも、root の `mc:dragstart` / `mc:dragend`(CustomEvent、`detail.input` が `html5` / `pointer`)で通知します。タッチでは `dragstart` が発火しないため、ドラッグに反応する部品(compact のフライアウトがポインタを通す処理、挿入ボタンの「+」を無効にしてポップオーバーを閉じる処理)はこちらを購読します。OS からのファイルのドラッグは内部ドラッグではないので発火しません。

```
 mouse ──HTML5 dragstart──┐                     ┌─> layout-controller: フライアウトを pointer-events:none(html5 は dragstart の直後)
                          ├─> dnd.begin() ──mc:dragstart──┤
 touch/pen ──長押し / ハンドル──┘                     └─> inserter: ポップオーバーを閉じ「+」を inert に(mc:dragend で戻す)
 drop / cancel / Esc ──> dnd.clearDrag() ──mc:dragend──> フライアウトを閉じる
```
- `stacked` かつ幅 `<= breakpoints.sheet`(既定 600、0 で無効)では右パネルが **ボトムシート**(`bottom-sheet.ts`、root の `data-sheet`)になります。シートの高さは `--mc-sheet-h`、`.mc-main` の下余白も同じ値にして、選択中の項目をシートの上の見える帯へスクロールできるようにしています。

```
 data-sheet:  peek (72px)          half (50%)               full (上部バーの下まで)
             ┌──────────┐        ┌──────────┐             ┌──────────┐ ← toolbar
             │ palette  │sticky  │ palette  │             │▔▔ grip ▔▔│ role=dialog aria-modal
             │ canvas   │        │ canvas   │             │ panel    │ toolbar / sidebar / canvas は inert
             │          │        │▔▔ grip ▔▔│             │          │
             │▔▔ grip ▔▔│        │ panel    │             │          │
             └──────────┘        └──────────┘             └──────────┘
   選択 → peek なら half へ / 選択解除 → peek / peek から下へスワイプ → 選択解除
   full に入るとフォーカスをシート内(ハンドル)へ / シート内の Esc → peek(ハンドルへ)
   ハンドルにフォーカスがある状態で幅が広がりシートが解除される → 右パネルの最初のコントロールへ(BODY に落とさない、#42)
```
- `sidebars.left/right = false` は `hidden` 属性で非表示にします(DOM は残す)。左を隠すとパレットからの追加はできなくなるため、ホスト側で別の追加手段を用意してください。
- **jsdom / 古いブラウザ**: `ResizeObserver` が無ければ `window` の `resize` で再計測するフォールバックを使い、幅が不明(0)なときは wide とします。SSR では DOM が無いのでそもそも `createEditor` は動きません(HTML 書き出しの `renderHtml` は DOM 不要)。
- 入力は `mergeLayout` で防御的に検証します(不正値は無視・幅は clamp・`compact < stacked` の組は無視)。`setLayout` は `setTheme` と同様に部分指定を累積します。
- テスト: `tests/layout.test.ts`(ResizeObserver をモック)。実ブラウザ: `tests/e2e/layout-real.mjs`(ビューポートのリサイズ、広いページ内の狭いコンテナ、固定モード、サイドバー、各モードでの D&D)。

## テーマ (`theme.ts`)

- エディタのルート要素 `.mc-root` に `--mc-accent` などの **CSS カスタムプロパティ**を書き込むだけの設計です。`createEditor` の `theme` と `setTheme()` はどちらも同じ `applyTheme()` を通ります。
- `mode: 'dark'` は `darkTheme` プリセットを土台にし、ユーザー指定値で上書きします。`setTheme` は指定値を累積して保持します(アクセント色を変えたあとにダークへ切り替えてもアクセントは保たれます)。
- 選択枠・ホバー枠・フォーカスリング・淡い塗りは `color-mix()` で `--mc-accent` から導出しているので、色を 1 つ変えれば全体が追従します。`accentSoft` を指定したときだけ上書きします。
- **テーマが影響するのはエディタの外枠だけ**です。メール本文の色は Design JSON の値であり、ダークモードでも書き出す HTML は変わりません(キャンバスは常に実際のメールの見た目)。

### ブランドカラーからの導出 (実験的・issue #4 で議論中)

`theme.brand = { primary, secondary, normal }`(重要度順の 3 色)から残りのトークンを自動導出します。実装は `src/editor/color.ts`(色計算)と `theme.ts` の `deriveTheme()`(純関数)です。

```
 brand.normal ──► 無彩色寄りの階調 (OKLCH: 色相は保持 / 彩度は上限付き / 明度だけ再配置)
                    └─► --mc-bg / --mc-panel / --mc-border / --mc-text / --mc-muted
 brand.primary ─► --mc-accent (+ contrast / soft / line / hover / active / ink / focus-ring / outline)
 brand.secondary► --mc-secondary-* (行 chrome・タイルの hover 面・アイコン色 --mc-icon)
        mode 'light' | 'dark' ─ 同じ 3 色から明度だけ変えて再導出
```

- **色空間**: 明度のずらし・混色は OKLab / OKLCH(知覚的に均等)。sRGB に収まらない場合は彩度を下げて収めます(色相・明度は保持)。
- **コントラスト**: `onPrimary` / `onSecondary` は白か黒のうち AA(4.5:1)を満たす方(どちらも満たせない場合は高い方)。hover/active は文字色から遠ざける向きにずらすので、文字とのコントラストは下がりません。ダークでは primary/secondary をパネル上で 4.5:1 になるまで明るくします。ライトでは指定色をそのまま使い、パネル上で見えにくい(< 3:1)場合は `warnings` に出します。ただし **選択枠とフォーカスリング** は `--mc-accent-outline` / `--mc-secondary-outline`(パネル上で 3:1 になるまで暗く / 明るくした色。WCAG 1.4.11)を使うので、黄色などの明るい primary でも選択中のブロックが見えます(#12)。アクセント(`accent`、brand なし)だけを指定したときも両方を導出します(行の色はアクセントと同じなので、`--mc-secondary-outline` はアクセントの補正色)。補正はパネル基準ですが、選択枠はメール本文の上に描かれる(ダークのエディタでも本文は明るいことが多い)ので、枠の内側に 1px のハロー(`--mc-outline-halo`、既定はパネル色)を重ねた 2 色リングにしています。背景が明るくても暗くても、枠かハローのどちらかが見えます。
- **優先順位**: 明示キー(`background` / `panel` / `text` ...)> brand からの導出 > light/dark プリセット。`brand` も `accent` も無いときはプリセットそのままで、ブランド用の追加変数は書きません(CSS 側のフォールバックは `--mc-secondary: var(--mc-accent)`)。例外は、状態の色と、文字に使う `--mc-accent-ink`(次の「初めの見た目の文字の濃さ」)です。
- **`accent` エイリアス**: `accent` は `brand.primary` の別名で、`mergeThemeInput` が「後の呼び出しで指定した方が勝つ」よう累積します。1 回の patch に両方ある場合は記述順に関係なく `brand.primary` が勝ちます。
- **`accent` の後方互換**: `brand` 未使用時の `accent` は従来どおり `--mc-accent` にそのまま書きます(ダークでも明るくしない)。`steelblue` / `oklch()` / `var(--x)` / `#rrggbbaa`(アルファ付きのまま)も従来どおり効きます。`parseColor` で読める形式なら派生トークン(hover / active / focus-ring / AA の accentContrast)も作り、読めない形式なら派生だけ省いて CSS の `color-mix()` フォールバックに任せ、`warnings` に `accentNotDerived` を出します。
- **入力の検証**: `brand.*` は `parseColor` で検証し、不正値は無視して前の値を保持します(例外は投げません)。素通しする `accent` は `isSafeCssColor`(`;` `{` `}` `<` `>` バックスラッシュ・制御文字を拒否し、ブラウザでは `CSS.supports('color', v)` も要求)を通ったものだけで、書き込みは常に `style.setProperty` 経由です。拒否した値は `deriveTheme` が `invalidColor` として報告し、`mergeThemeInput` は前の値を保持します。`setTheme` / `createEditor` は `mergeThemeInput` を通ります。`{ mode: undefined }` は mode を消して light プリセットに戻します。
- **状態トークン**: `--mc-accent-hover` / `-active`、`--mc-secondary-hover` / `-active`、`--mc-disabled-bg` / `-text`、`--mc-accent-outline` / `--mc-secondary-outline` は `base.css` に `color-mix()` のフォールバックがあり、ブランド指定時は `deriveTheme` の値で上書きされます。使っている所: 塗りのボタン(ツールバーの「プレビュー終了」、書式バーの適用)の hover / active、行ガターの hover、パネルの無効な入力欄、選択枠と全フォーカスリング(行の選択・フォーカス、インサーターの行ボタン、ギャラリー、ショートカット一覧を含め、生の `--mc-accent` / `--mc-secondary` で outline を描く規則はありません。テストで検査)。パレットのタイルの hover 影は secondary 系です。
- **往復**: `setTheme(getTheme())` は何も変えません。解決済みテーマは元の入力を `input`(素のオブジェクト)として持ち、`mergeThemeInput` は解決済みテーマ(`vars` と `palette` を持つ)を見分けると `input` を使ってマージします。`input` は `structuredClone` / JSON / `postMessage` を経ても残るので、保存したテーマを後で戻しても、導出色(secondary やダークで明るくした primary)が入力に変わることはありません(値は通常どおり検証します)。`input` を持たない古い解決済みテーマだけは、見えている値(mode / radius / font と、brand モードなら brand 3 色・それ以外は accent)から復元します。
- **初めの見た目の文字の濃さ**: ブランド色を指定しないときの `muted` と `--mc-accent-ink`(`PRESET_INK`)は、どの面(パネル、地、`--mc-accent-soft`、入力欄、その上の `--mc-hover`)でも 4.5:1 以上になる色にしています([NFR-6](requirements/non-functional.md))。面の割合を `base.css` で変えたら `tests/brand-theme.test.ts` が見ます。`PRESET_INK` は初めの面に合わせた色なので、ホストが `background` / `panel` / `text` / `accentSoft` を変えたときは書かず、CSS のフォールバック(`--mc-accent`)のままです。`muted` も同じで、面を変えて `muted` を渡さないホストでは前からの灰色(`HOST_SURFACE_MUTED`)のままです。選択中の行など、面に色が付くところの文字は `opacity` で薄くしません。
- **既存キーの検証**: `background` / `panel` / `border` / `text` / `muted` / `accentContrast` / `accentSoft` も `parseColor` か `isSafeCssColor` を通った値だけを使います。`mergeThemeInput` は前の値を保持し、`deriveTheme` は `invalidColor` 警告を出して導出値に戻します。

## 送信前チェック (`auditDesign`) ✅

```
design ─▶ normalizeDesign ─┬─ メール全体: 空 / 件名 / プリヘッダー / サイズ(renderHtmlWithReport)/ 配信停止リンク / 画像だけ / ダーク色が使われない
                           └─ ブロックごと(行 → 列 → ブロックの順)
                                 text・html : sanitizeHtml した結果の <a> を見る(空・#・http・「こちら」)、初期文言、WCAG コントラスト、ダーク時のコントラスト
                                 heading    : 空・初期文言・コントラスト(太字 19px 以上は大きい文字扱いで 3:1)
                                 button     : リンク無し・http・文言・ラベルとボタン背景のコントラスト(ダーク時も)
                                 image      : src 不正・alt・data URL・サイズ・http
─▶ AuditIssue[] { severity, code, message(en/ja), path, rowId, columnId, blockId, params }
```

- 背景色の決め方: 行の背景 → 本文の背景 → ページの背景 の順に重ね(半透明は合成)、その上の文字色と比べる。ダーク時は `body.dark` / `row.dark` / ブロックの `dark` を使い、書き出しと同じ条件(`colorScheme` が `auto` なら `body.dark` に背景色があるときだけ)で有効になる。
- `path` は `normalizeDesign` 後のデザインでの位置。エディタが作ったデザインならそのまま一致するので、UI は `blockId` で該当ブロックを選択できる。
- エディタ UI(件数バッジ・クリックで選択)は別 PR(プレビュー担当)で載せる。コアは DOM 非依存。
- 限界: リッチテキスト内の `<span style="color">` の色、リモート画像の実サイズ、リンク先の存在は確認しない(ヒューリスティック)。

## 多言語 (i18n)

- メッセージ辞書は `src/i18n/en.ts` が **キーの定義元**で、`Messages` 型(全キー必須)を `ja.ts` が実装します。キーが足りないと型エラーになり、さらにテストでも `en` と `ja` のキー一致を検証します。
- 翻訳は `createI18n(locale, custom)` が返す `t(key, params)` で行います。探索順は `messages[完全一致] → messages[言語のみ] → 内蔵[完全一致] → 内蔵[言語のみ] → messages.en → en → キー文字列` で、**欠けたキーでも落ちません**。`{n}` 形式のプレースホルダを置換できます。
- ロケール未指定時は `navigator.language` から推定し、見つからなければ `en`。
- `setLocale()` は `i18n` を差し替えて全体を再描画します(キャンバスの内容=メール本文は翻訳対象外)。
- 新規ブロックの初期文言(`defaultText` など)も辞書から取り、`createBlock(type, labels)` に渡します。`defaultText` は既定で空文字(1-4): 新しいテキストブロックは空で始まり、CSS のプレースホルダ(`phText`)を表示します(書き出しには出ない)。初期文言を入れたいホストは **ロケールごとに** `messages.<locale>.defaultText` を指定する(組み込みの `ja` も空文字で、ロケール自身の値が `en` より優先されるため、`en` だけ指定しても `ja` では空のまま)。コア(`src/core`)は DOM にも i18n にも依存しません。

## ドラッグ&ドロップの仕組み

ドロップ先の判定は `canvasWrap` 上の単一の `dragover` ハンドラ(`updateDropTarget`)で行います。

| ドラッグ中のもの | 列の上 | 列の外(行の余白・行間・ページ余白・空のキャンバス) |
|---|---|---|
| ブロック(新規/移動) | その列の挿入位置 | **1 列の新しい行**として行の位置に挿入 |
| 行(新規/移動) | 行の位置(列には入らない) | 行の位置 |

キャンバス外(パネルなど)ではドロップ不可にし、`dragleave` で挿入インジケーターを消します。`dragend` / `drop` はドキュメントレベルでも捕捉して、ドラッグ状態とインジケーターを必ず後始末します(以前はポインタが列からパネルへ出てもインジケーターが残る不具合がありました)。`tests/dnd.test.ts` が各組み合わせを検証します。

### 実ブラウザでの落とし穴(対策済み)

- **ドロップ先は `drop` イベント自体から再計算する**。直前の `dragover` の結果に頼ると、WebKit では `dragleave` の `relatedTarget` が常に `null` のため、子要素を跨ぐたびにターゲットが消え、素早く離すと「何も起きない」状態になった。`dragleave` も座標で判定し、パネル等の上では document レベルの `dragover`(capture)でインジケーターを消す。
- **OS からの画像ファイルのドロップ**(`dataTransfer.types` に `Files`)は画像ブロックとして挿入し、アップロード後に `src` を設定する。エディタのクローム部分(ツールバー等)に落としてもブラウザがファイルへ遷移しないよう `preventDefault` する。
- **タッチ端末**: HTML5 D&D はタッチで不安定なため、タイルの **クリックで追加** を併用する(ポインタイベント版は未実装)。
- **実ポインタ E2E**: `tests/e2e/dnd-real.mjs`(`npm test` には含まれない)。`npm i --no-save playwright-core` の上で `BROWSER=chromium|firefox node tests/e2e/dnd-real.mjs`(`BASE_URL` でデモ URL を指定、`SAFARI_SIM=1` で WebKit 風の `relatedTarget=null` を再現)。

## 書き出し HTML の構造(メールクライアント対策) 📮

```
<html lang dir xmlns:v xmlns:o>             ← lang/dir: オプション > design.body > en/ltr。VML / Office 名前空間
<head>
  meta color-scheme / supported-color-schemes ← auto: body.dark に背景色があれば light dark、無ければ light
  <!--[if mso]> OfficeDocumentSettings: PixelsPerInch=96, AllowPNG    ← 高 DPI の Windows で画像が拡大されない
                <style> mso-line-height-rule:exactly; font-family(-apple-system 等を除いた stack) <![endif]-->
  <style> :root{color-scheme} + リセット + @media (max-width: 幅+20px) { .mc-col / .mc-img を 100% に }
          + (light dark のときだけ) .mc-wrap a{color:#0000ee}(本文エリアが実際に暗ければ dark 時 #8ab4f8)と @media (prefers-color-scheme:dark){ .mc-dkN{…!important} } [data-ogsc]/[data-ogsb] … </style>
  [headHtml オプション(信頼できる入力のみ・素通し)]
<body>
  [プリヘッダー(非表示) + 埋め草文字 &zwnj;&#847;&nbsp;…]           ← 受信箱のプレビューに本文が混ざらない
  div role=article aria-roledescription=email aria-label=title lang dir ← スクリーンリーダー向け。<html> を捨てるクライアント対策で lang を再掲
      (light dark のときは class=mc-wrap style=color:#000000 も付ける。本文エリアが実際に暗ければ mc-dkN で dark 時 #ffffff / body.dark.color。明暗が逆の行は行のクラスで戻す)
  table 100% (背景色)
   └ table.mc-container width=600 (本文背景)
      └ <tr> 行 ─┬ stackOnMobile=true  : hybrid 列(下図)
                 └ stackOnMobile=false : <td width="50%"> の普通の table(縦積みしない)
```

### hybrid 列 + ゴーストテーブル

```
<td style="font-size:0">                                  ← inline-block 間の隙間を消す
  <!--[if mso]><table width=576><tr><td width=192><![endif]-->   ← Outlook だけが見る「ゴースト」
  <div class="mc-col" style="display:inline-block;width:100%;max-width:192px">…列 1…</div>
  <!--[if mso]></td><td width=192><![endif]-->
  <div class="mc-col" …>…列 2…</div>
  <!--[if mso]></td></tr></table><![endif]-->
</td>
```

| クライアント | 何が効くか | 結果 |
|---|---|---|
| Outlook (Windows, Word エンジン) | div の inline-block / max-width を無視 → ゴーストテーブルの px 幅のセル | 常に横並び・固定幅 |
| `@media` 対応 (Apple Mail, iOS, Gmail Web/アプリ等) | 幅 ≤ 本文幅+20px で `.mc-col` を `display:block; max-width:100%` | 縦積み・全幅 |
| `@media` 非対応 (Gmail アプリ + 他社アカウント等) | `max-width` のおかげで幅が足りなくなると自然に折り返す | 縦積み(全幅にはならないことがある) |

列の px 幅は `floor((本文幅 - 行の左右 padding) * 比率 / 合計)`。合計が本文幅を超えないよう切り捨てる。

### ブロックごとの対策

- **画像**: `<img width="px">` を「列幅 - ブロックの左右 padding」× `widthPercent` で計算(Outlook は % の width を無視して原寸で出すため)。他のクライアント向けに `style="width:%;max-width:px;height:auto;display:block"`、`border="0"`。
- **ボタン**: Outlook には VML `<v:roundrect>`(角丸・塗り・全体がクリック可能)を `<!--[if mso]>` で、他のクライアントには従来の HTML ボタンを `<!--[if !mso]><!-->` で出す。VML は固定幅が必要なので、文字幅を見積もって(CJK は 1em、他は 0.62em)列幅を上限に決める。`arcsize` = 角丸半径 / 短辺(上限 50%)。色は VML が読める `#rrggbb` に変換。
- **スペーサー**: Outlook は div の height を無視するので `<td height>` の table。
- **長い URL・単語(issue #70、`render/wrap.ts`)**: 書き出し時、ブロックの HTML のうち**空白を含まない 30 文字以上の連続**だけを
  `<span style="word-break:break-all;">` で包む(`breakLongRuns`)。タグ・属性値(`href` など)・コメント(`<!--[if mso]>` を含む)・
  `<style>` / `<script>` の中は触らない。CJK 文字は連続を区切る(もともと文字間で折り返せるので日本語は無変更)。差し込みタグ
  (`{{x}}` / `*|X|*` / `%%x%%`)は span の外に残すので途中で切れない。`&nbsp;` も U+00A0 と同じく区切り。差し込みタグは不可分: 空白を含むタグ(`{{ name | default: "x" }}` / `{% if x %}`)は空白と同じく run を区切り、そのまま出す(span がタグ内に入ると ESP もプレビューのサンプルもタグを見つけられない、#94)。`{{{x}}}` も同様。独自区切りは `RenderOptions.mergeTagSyntax` で渡す(エディタの export / プレビュー、埋め込み SDK、React の renderHtml は自動で渡す)。indexOf で探し、閉じの位置を使い回すので線形。走査は線形(`<` ごとにループで閉じを探す。正規表現は `+` か上限つきの繰り返しだけ: `{30,}` は数百万文字の run で V8 のスタックを溢れさせた、#96。閉じられないタグ・引用符・コメント・style 等があればそこから先は手を付けない)。`trustedHtml: true` の Custom HTML は約束どおり素通し(span を足さない)。ブロックの `<td>` には `overflow-wrap:break-word` を付ける。
  ```
  セル全体に overflow-wrap:anywhere(初版)       長い連続だけ span(現行)
  ┌──────────┬────────┐                     ┌────────────┬───────┐
  │ Item      │ $12,345.│ ← 最小幅が縮み       │ Item        │$12,345.67│ ← 列は中身の幅
  │           │ 67      │   金額が途中で折返し │             │          │
  └──────────┴────────┘                     └────────────┴───────┘
  ```
  `anywhere` / `word-break:break-word` をセルに付けると、そのセル内の**すべての語**の min-content が縮むため、スマホ幅で 2 列の行が
  中身に合わせて広がらなくなり、金額(`$12,345.67`)や差し込みタグが途中で折り返された(PR #74 レビュー)。`overflow-wrap:break-word`
  は min-content を変えないので、短い語の挙動は従来と同じ。キャンバスは `.mc-block-content{overflow-wrap:break-word;min-width:0}`
  (列幅が固定なので break-word で足りる)。ゴールデン `long-words` が 3 列 + 長い URL / 単語、e2e `wrap-real` が受注明細・ニュースレター
  テンプレートの 375 / 320px で main と同じ表示になることを確認する。
  - **メールクライアント(caniemail、実機未確認)**: Outlook for Windows は `word-break` を対応と記載(`overflow-wrap` は不明)。
    Gmail Web は長い語に 30 文字ごとの `<wbr>` を自前で入れる。Apple Mail / iOS Mail、Gmail アプリ、Outlook.com / macOS / モバイル、
    Samsung などは `word-wrap:break-word` を既定で当てる。長い URL はリンクの文字にせず、短い文言にリンクを付けるのが確実。
- キャンバス(`renderBlockContent` に書き出しコンテキストを渡さない場合)は従来どおりのシンプルなマークアップのまま。

### セキュリティ上の約束

- 条件コメント・VML は **レンダラが生成したものだけ**。ユーザー入力(text / html ブロック)のコメントは従来どおり `sanitizeHtml` が除去する(`trustedHtml: true` を除く)。
- VML に入る値はすべて `esc()` 済み(ラベル・URL・色・フォント)か数値。URL は `safeUrl` を通す(不正なら `#`)。`<head>` の MSO 用 `<style>` に入るフォント名は検証済み + 文字種フィルタ(`msoFontStack`)。
- MSO 用 `<style>` のフォント指定(`!important`)は、レンダラが付けた `.mc-font` クラス(ブロックの `<td>`、text ブロックの `<div>`、見出し `<h1-3>`、VML の `<center>`)だけが対象。Outlook は見出しなどへフォントを確実には継承しないため、レンダラが出す要素には直接付ける。作成者が text / html ブロックの中で指定したフォント(`<span style="font-family:…">`、`<font face>`)は Outlook でもそのまま効く。
- 透明なボタン背景(`transparent`、alpha 0)は VML で `filled="f"`(塗らない)にする。VML の幅は列幅を超えない。
- 文言に差し込みタグがあるボタンは、Outlook 向けに VML ではなく **テーブルのボタン** を出す。
  - 判定は `render/wrap.ts` の `hasMergeTagText`。プリセットの書式(`{{x}}` / `{{{x}}}` / `{% %}` / `*|X|*` / `%%x%%`)に加え、独自の区切り(`RenderOptions.mergeTagSyntax: { open, close }`)も対象。独自の区切りは `ExportCtx.delims` でブロックに渡し、indexOf で探す(ホストの入力から正規表現は作らない。閉じの位置を使い回すので線形)。
  - 理由: VML の図形は幅が固定で、タグの文字列から見積もった幅では、ESP が入れる実際の値が長いと切れる。
  - 中身: 塗った `<td bgcolor>` に padding を付ける(Word は `<a>` の padding を無視する)。文字に合わせて伸びる。
  - 色: `bgcolor` は VML と同じ変換(`msoBgcolor`: `rgb()` / `hsl()` / 8 桁 hex → `#rrggbb`、alpha 0 なら `bgcolor` を付けない)。
  - 角は四角で、クリックできるのは文字の部分だけ。これは技術的な限界ではなく、今後の改善点: `mso-padding-alt` + `mso-font-width` / `mso-text-raise` のスペーサーでボタン全体をクリック可能にできる見込み(実機の Outlook で未検証のため #122 で扱う)。
  - 他のクライアントには従来どおりの HTML ボタン。

### ダークモード

```
design JSON の dark 色(任意)          書き出し
body.dark.backgroundColor   ──▶  <body class="mc-dk0">  ┐
row.dark.backgroundColor    ──▶  <td class="mc-dk2">     ├─ <head> に
text.dark.color             ──▶  <div class="mc-dk3">    ┘   @media (prefers-color-scheme:dark){ .mc-dk0{background-color:…!important} … }
                                                               [data-ogsb] .mc-dk0{…}  /  [data-ogsc] .mc-dk3{…}   ← Outlook.com
```

- 対応: Apple Mail / iOS Mail / Outlook (Mac・iOS・Android) などは `prefers-color-scheme`、Outlook.com / 新 Outlook は `data-ogsc`(文字色)/ `data-ogsb`(背景)。ただし `data-ogs*` は **非公式の挙動で、このプロジェクトでは未検証**。Gmail は `prefers-color-scheme` 非対応で独自に色を反転する(制御不可)。
- **いつ有効になるか**: `colorScheme: 'auto'`(既定)では、`body.dark` に背景色があるときだけ `light dark` を宣言し、上書き CSS を出す。行やブロックだけに dark 色があっても `light` のまま(上書きは出さない)。`'light dark'` を指定すれば常に有効、`'light'` / `'light only'` では dark 色をすべて無視する。
- **なぜ**: `light dark` を宣言すると、クライアントは既定の文字色・リンク色を明るい色に切り替える。本文の背景が白のままだと、色指定のない文字(Custom HTML など)が白地に白になる。そのため `light dark` のときはラッパーに light 用の既定色(文字 `#000000`、リンク `#0000ee`)を固定する(golden `dark-partial-forced`)。ダーク時の既定色は **色が設定されているかではなく、実際に塗られる背景の明るさ** で決める(issue #23 / PR #54 レビュー)。`render/dark.ts` の `backdrops()` / `rowBackdrop()` が dark 色をページ・本文・行の順に合成し(`auditDesign` と同じ関数)、`isDarkBg`(相対輝度 < 0.18)なら `darkDefaults()` は文字 `#ffffff`(`body.dark.color` で指定可)・リンク `#8ab4f8`、そうでなければ `#000000` / `#0000ee` を返す。
  - 本文エリアが暗い → ラッパーに `mc-dkN`(文字色、`!important`)と `.mc-wrap a` の dark 用規則(`<style>` 本体、行の規則より前)。クラスは行の後に登録するので既存の番号は変わらない。
  - 行の明暗が本文と逆(暗い本文の中の白い行、白いカードの中の暗い行)→ その行のクラスに文字色と `.mc-dkN a{color}`(`!important` なし。同じ詳細度で後に出るので行の中では行の規則が勝つ)。
  - 既定色は **継承する要素があるところだけ** 出す(issue #59、`render/inherits.ts`)。何が色を継承するかは **ブロック定義の `inheritsColor(b)`**(必須メンバー。新しいブロック種で書き忘れるとコンパイルエラー)で宣言する: html → 文字・リンク、image → alt があれば文字(画像ブロック時に表示される)、リンク付きならリンクも、text → サニタイズ後の HTML に色のない `<a>` があればリンク(`var()` / `currentColor` はサニタイザが落とすので色なし扱い)、heading / button / divider / spacer → なし。結果はブロックオブジェクトごとに WeakMap でキャッシュ。したがって出力が変わるのは「ダーク時にどこか(本文または行、`colorScheme: 'light dark'` 強制を含む)が暗い」**かつ**「そこに継承する要素がある」デザインだけ。
  - このためレンダラーも CSS 色パーサ(`core/color.ts`)を使う(renderHtml だけのバンドルで gzip +1.4 KB。`tests/bundle.test.ts` は issue #59 から gzip(再 minify 後)で予算を見る)。
  - `dark-html-uncolored` は同じ計算で継承色を求め、行の背景とのコントラストが 4.5:1 未満なら警告する(暗すぎる `body.dark.color` など)。
  - `dark-html-own-bg` は同じ継承色を、Custom HTML が自分で塗る背景(サニタイズ後の `bgcolor` / `background(-color)`)と比べる。ダークで白くなる文字が白いカードに乗るケース。行の背景が暗いので `dark-html-uncolored` では見つからない。タグを 1 回走査し、塗った要素の中に文字があるかを数える。文字のない要素と、高さ 4px 以下の区切り線・スペーサーは除く(PR #145 レビュー m1)。文字が塗りのどの階層に乗るかまでは解析しないので、文字を含む塗りが 1 つでも読めなければ報告する(ヒューリスティック)。
- **限界**: `text.dark.color` は text ブロックの `<div>` にだけ効く。リッチテキスト内でインラインの色を持つ `<a>` / `<span>`(サンプルの Unsubscribe リンクなど)は、ダーク時もライトの色のまま。
- 色は `normalizeDesign` で `isSafeColor` を通ったものだけ(`;{}<>` を含められない)、クラス名は連番の生成物なので `<style>` を抜けられない。
- **ライト用の色だけ持つ text / heading**(`autoDarkText`、レンダーマトリクス #107 で発見): ダークで背景だけ暗くなり、ライト用の文字色が残ると読めない(例: `#1f2937` on `#161a22` は約 1.2:1)。そこで次の条件をすべて満たすときだけ、その背景のダーク既定色(`body.dark.color`、なければ `#ffffff`)を `mc-dkN` で出す。
  - ブロックに `dark.color` がない。
  - ダークで塗られる背景がライトと違う。
  - ライトの色がその背景で AA 未満(本文 4.5:1、大きい文字 3:1。audit の large 判定と同じ)。
  - 既定色のほうが読みやすい。

  ```
  renderRow ──dark.backdrop = { body, light: 行のライト背景, dark: 行のダーク背景 }──▶ DarkSink
  text / heading ──x.dark.add({ color: b.dark?.color || x.dark.autoText(b.color, large) })
  auditDesign の dark-contrast-low ──同じ autoDarkText で「実際に出る色」を判定
  ```
  - `colorScheme: 'light'` では何も出ない(sink が無効)。
  - スターターテンプレートは全部 dark 色を持つので出力は不変。golden で変わるのは `dark-mode` だけで、右列の 2 ブロックが白になり、audit の `dark-contrast-low` 2 件が消えた。
  - #93 の restyle(M1)は、この変換を通した色で dark 側を検証する。
- エディタ UI からはまだ編集できない(デザイン JSON で指定する)。

### 書き出しオプション

`RenderOptions`(`src/core/render/shared.ts`): `title` / `lang` / `dir` / `preheader` / `colorScheme` / `minify` / `headHtml` / `trustedHtml`。詳細は README の Export options。`headHtml` と `trustedHtml` だけは素通しなので、開発者の設定値以外(デザイン作成者・エンドユーザー・LLM 由来の値)を渡さないこと。

### Outlook での手動確認手順

自動テストは構文(`htmlProblems`)と構造(golden)まで。Word エンジンの描画は実機かサービスで確認する。

1. 確認用の HTML を用意する: テストの出力 `tests/golden/__output__/*.html` をそのまま使うか、`renderHtml(design)` の結果をファイルに保存する。
2. Litmus / Email on Acid などのプレビューサービス、または Outlook 2016/2019/365 (Windows) に HTML を送る(例: ESP のテスト送信)。
3. 確認項目: 列が横並びのまま崩れない / 画像が列からはみ出さない / ボタンが角丸の塗りで、全体がクリックできる / 120 DPI 環境で画像や列幅が拡大されない / 行間が詰まりすぎない。
4. 新しい Outlook (Windows, Chromium 系) と Outlook.com は条件コメントを使わず通常の HTML ボタン・div 列で表示される。

### レンダーマトリクス(Outlook / Gmail 向けの自動チェック) 🧮

実機の代わりに「書き出した全パターンを規則で検査する」仕組み。実機確認(上)の前の網として使う。

```
tests/fixtures/render-matrix.ts                       scripts/email-lint.mjs(依存ゼロ・CLI 可)
  全スターターテンプレート × en/ja/light only/minify ─┐   ┌ 通常ビューと Outlook(MSO)ビューを別々に読む
  全パターン × en/ja                                 ├─▶ │  タグの開閉 / 条件コメント / VML ボタン ↔ HTML ボタン
  全ブロック・全列構成 / RTL / 長いニュースレター     │   │  caniemail 的 CSS(flex / grid / position は error。style 属性と <style> の両方)
  差し込みタグ(Liquid / Mailchimp / %%)/ 悪意の入力 │   │  画像 alt / width / display:block、リンクの scheme
  カスタムブロック(acme/product-card)               ┘   │  Gmail 102KB・<style> 16KB、ダークの meta / class 対応
                                                          └  危険なマークアップ(script / iframe / form / on* / meta refresh / CSS expression)
                    │
                    ├─ tests/render-matrix.test.ts: 指摘を case ごとに「rule/severity → 件数」で KNOWN と完全一致で比較
                    │    (新しい指摘 = 退行で失敗。直したら KNOWN から消さないと失敗 = リストは減る一方)
                    ├─ tests/email-lint.test.ts: 各規則が壊れた例で必ず発火し、直した例では黙ることを確認
                    ├─ tests/email-lint-perf.test.ts: 病的な入力 21 種で、入力 2 倍(512 KB → 1 MB)の時間が 3 倍未満(#113)
                    ├─ tests/email-lint-cli.test.ts: CLI の JSON Lines / 終了コード / "#" を含むパス
                    ├─ examples/render-matrix.html: 一覧 + 指摘表 + 600 / 320 px × ライト / ダークのプレビュー
                    └─ tests/e2e/render-matrix-real.mjs: 実ブラウザで横スクロールなし・320 px で列が縦積み・
                         ダーク CSS が効く・文字のコントラスト 3:1 以上(既知の例外は件数で固定)
```

- リンクの規則: `https:` / `mailto:` / `tel:` / `sms:` / `#アンカー` / 差し込みタグは OK、`http:`・相対・空・`#` だけは warn、`javascript:` などの危険な scheme と `data:` は error。属性値の文字参照(`&#106;avascript:`、`&colon;`、先頭 0 がいくつ付いた `&#x000000006a;` も)はブラウザと同じく先に展開してから判定する。`<a href>` / `<img src>` 以外の URL 属性(SVG の `xlink:href`・`<animate>` / `<set>`、VML の `href`、`background`、`srcset` の各候補)に `javascript:` などがあれば `unsafe-markup`(error)。画像の `cid:`(MIME 埋め込み)は OK。
- 省略できる終了タグ(`</p>`、`</li>`、`</td>` など。HTML として正しい)が暗黙に閉じられたら warn、本当に閉じていない要素と、終わらないタグ(`>` や引用符が閉じない = 以降が消える)は error。同じ問題が通常ビューと Outlook ビューで重なるときは 1 件にまとめる。コメントはブラウザと同じ位置で終わる(`<!-->`・`<!--->` は空のコメント、`--!>` でも閉じる)。
- 計算量: すべて線形(トークン化は 1 回、小文字化は 1 回、表・VML ボタンは 1 パス、差し込みタグの検出・`url(…)` の除去・CSS のコメント除去も正規表現を使わず線形)。#113 以前は「`<a` が 50 万個」「`<table>` が 15 万個」などの病的な入力で 60 秒以上かかっていた。同じ規則・重大度の指摘は 500 件までで、残りは「… and N more」の 1 件にまとめる。
- ダークのプレビューは、メールの `@media (prefers-color-scheme: dark)` を常に効かせた HTML(Apple Mail / iOS Mail のダーク相当)。e2e で本物の `prefers-color-scheme: dark` と色が一致することを確かめている。Outlook(Word)の描画はブラウザでは再現できないので、規則(条件コメント・VML)で見る。
- CLI: `node scripts/email-lint.mjs a.html b.html` → 1 指摘 1 行の JSON Lines、error があれば終了コード 1。
- 今の既知の指摘(直すのは別 PR):
  - ~~`sms:` リンクがサニタイザで落ち、href のない `<a>` になる。~~ → `safeUrl` が `sms:` を通すようにして解消(`tel:` と同じく、番号や本文は検証しない)。
  - ~~Mailchimp `*|TAG|*` / `%%tag%%` の URL が落ちる(本文リンクは href なし、ボタンは `#`)。~~ → #89 の `safeUrl` で解消(KNOWN `fixture/merge-tags` は指摘 0。custom block の `ctx.url` も同じ: #123 の回帰テスト)。
  - ~~ボタンの文言が差し込みタグだと、VML の幅はタグの文字列から見積もるので Outlook で切れることがある。~~ → そのボタンは Outlook でテーブルのボタンにして解消(「ブロックごとの対策」のボタン)。
  - ~~ブロックに明るいモード用の文字色だけを指定し、ダーク用の色がないと、ダークで背景だけ暗くなり文字が読めない(fixture/all-blocks で 20 か所)。~~ → `autoDarkText` で解消(「ダークモード」節)。
  - Custom HTML が自分で明るい背景(`bgcolor` など)を塗り、その中の文字に色がないと、ダーク時に本文エリアの既定色(`#ffffff`)を継承して読めない(fixture/all-blocks で 1 か所)。レンダラーは作者 HTML の中の背景を見ないので限界。その文字に色を付けること。

## 表示条件 (`src/core/conditions.ts`, ROADMAP 6-3) 🎯

行を一部の受信者にだけ送る機能。ホストが条件の一覧(`{ id, label, before, after, description? }`)を渡し、行パネルで選ぶ。

```
デザイン JSON:   row.condition = { id: 'vip', label: 'VIP 会員' }      ← id とラベルだけ(コードは持たない)
ホストの設定:    displayConditions: [{ id: 'vip', before: '{% if customer.vip %}', after: '{% endif %}', … }]
                         │  書き出し時に id で引く(renderHtml / renderPlainText / 送信前チェック)
                         ▼
書き出し HTML:   <!--{% if customer.vip %}--><tr>…行…</tr><!--{% endif %}-->
ESP が送信時に評価 → 偽なら <tr> ごと消える(HTML としては常に正しい表のまま)
```

- **安全性**: 読み込んだデザインに `before` / `after` があっても捨てる(`normalizeRowCondition` は `{ id, label }` だけ残す)。コードは常にホストの一覧から。ホストのコードもコメントを抜けられるもの(`-->`・`--!>`・`<!-`・先頭の `>` / `->`・末尾の `-`)は使わない(`conditionsById` が理由付きで除外)。
- **置き場所**: `<tr>` の間の生テキストは HTML パーサーが表の外へ追い出す(foster parenting)ので、コメントの中に置く。テンプレートエンジンは HTML を解釈する前に動くのでコメント内でも評価される。キャンバス・プレビュー・email-lint にはただのコメントに見える(全行表示・指摘は増えない)。**コメントが消されると条件も消えて全員に送られる(fail-open)**: 圧縮・インライン化ツールや ESP 自体(Marketo はテンプレート承認時に全コメントを削除)。README に ESP ごとの既知の挙動と「条件に合わない宛先へテスト送信して確かめる」を明記。コメント外に生のコードを置く `conditionPlacement: 'raw'` は今回入れていない(HTML として不正になりプレビューとずれるため。必要になれば opt-in で追加)。
- **コードの拒否**: `--`(古いパーサーではコメント終了)、`<!`、先頭の `>` / `->`、末尾の `-`、Outlook の条件コメントに見えるもの(`[if mso]>`、`[endif]`)、タブ・改行以外の制御文字。
- **一覧に無い id**: 書き出しでは条件なし(全員に送られる)。キャンバスのバッジ・パネルで「使用不可」と表示し、`auditDesign` が `condition-unknown`(warning)を出す。
- **プレーンテキスト**: 行のテキストの前後に、コードだけの行を置く。条件付きの行のリンクは `links: 'footnotes'` でも本文中に `text (url)` で書く(脚注リストは条件の外にあり、VIP 限定の URL が全員に届いてしまうため)。
- **エディタ**: `EditorOptions.displayConditions`(`setOptions` で差し替え可)、行パネルの「表示条件」、キャンバスの行バッジ(行の aria-label にも入る)。埋め込み SDK(`conditionsData` で文字列だけに絞って iframe へ)・React の props も同じ。

## コンテンツのロック (`core/lock.ts`) 🔒

テンプレートの作成者が行・ブロックをロックし、利用者には変えてよい所だけを変えてもらう(ROADMAP 4-6)。

```
row.lock / block.lock = { move?: true, remove?: true, edit?: 'content' | 'none' }
        │
        ▼ EditorStore.change(mutator)
  ┌──────────────────────────────────────────────────────────┐
  │ guard.watch(before)   … ロックが 1 つもなければ安い経路  │
  │ mutator(design)                                          │
  │ guard.check(before, after)                               │
  │   ├ dropNewLocks: 新しい行・ブロックのロックを外す        │
  │   │   (貼り付け・パターン・保存セクション。trusted=テンプレート・版の復元は除く) │
  │   └ violations(before, after) → 1 件でもあれば           │
  │        design を同じオブジェクトのまま before に戻す・   │
  │        undo 段を作らない・emit('revert')(再描画のみ)・  │
  │        subscribeRefused → 理由を通知(role=status)       │
  └──────────────────────────────────────────────────────────┘
  undo / redo / goTo / replace(loadDesign)はガードを通らない
```

- **判定は 1 か所**: UI・キーボード・クリップボード・D&D・ギャラリー・版の復元・将来の API は、すべて `store.change` を通るので、ストアのガードが最後の砦になる。UI 側の表示(下)は「押せない理由を先に見せる」ためのもので、漏れてもここで止まる。
- **UI の表示(第 2 段)**: `lockIndex(design)`(全項目を 1 回の走査で。単体は `itemLock`)が「その項目で何ができないか」(移動・削除・複製・編集の範囲。ブロックは行の `edit` も反映。上下移動は、自分か、入れ替わる隣が位置固定なら不可で、その id を `up` / `down` に持つ)を返し、各所はそれだけを見る。ガードの `violations` と同じ規則なので、UI が出す操作はガードが通し、出さない操作はガードも拒否する(テストで全項目・上下を突き合わせる)。
  - 禁止される操作のボタンは `disabled` ではなく `aria-disabled="true"` + `aria-describedby`(理由)。フォーカスでき、押すと理由を読み上げるだけ。
  - 挿入: 内容ロックの行の列には `data-no-blocks`(D&D はその列を飛ばして行の間に新しい行)、空の列に「ここにドロップ」を出さない。パレットのクリック / ⌘K の挿入(`clickTarget`)は行の後ろへ。`/` はその行ではメニューを開かない。
  - テキストツールバー: 揃えと見出しの色は content ではないので、内容ロックのブロックでは off(太字・リンク・本文の文字色は html の一部なので可)。
  - キャンバス(canvas.ts): ロックバッジ(行はページ余白、ブロックは右上、どちらも `pointer-events:none`)、名前に「(locked)」、固定位置の項目はハンドルが鍵アイコン(ドラッグ不可)、内容のみ・凍結の行には中に `+` を出さない、凍結ブロックはその場編集しない。
  - ツールバー(chrome.ts): 禁止される操作のボタンを disabled にし、title に理由。タッチの長押しドラッグ(dnd.ts)とリスト表示のドラッグも固定位置なら始めない。
  - パネル(panel.ts): 冒頭に「ロック中: …」(role=note)。固定される欄は `<fieldset disabled aria-describedby=注記>` で囲む(内容のみなら `CONTENT_KEYS` 以外の欄だけ)。`edit` のロックが付いた行は、レイアウト・スタイル・表示条件(6-3)・余白の欄を固定する(表示条件も行の設定なので、コアのガードでも変更は拒否される)。author モードでは行・ブロックに「ロック」節(位置を固定・削除を禁止・編集: すべて可 / 内容だけ / 不可)。
  - スタイルの一括適用(「既存のブロックに適用」・スタイルバリエーション): 'enforce' では `restyleDesign(d, { keepLocked: true })` がコンテンツロックのブロックを飛ばし(スタイルは content ではない)、残りだけを 1 回の undo で変える。飛ばした数は読み上げに足す。飛ばさないとガードが切り替え全体を拒否してしまう。
- **判定の中身**: 変更前後の 2 つのデザインを比べる(`violations`)。キーの順は無視する(`stable` で並べ替えて比較)。`move` は「元からあった兄弟の中での順位」と親(ブロックは列)で見る。新しい項目を周りに入れるのは可、ロックされた項目をまたいで動かすのは不可。
- **計算量は O(n)**: 順位は行の並びと列ごとのブロックの並びを 1 回ずつ走査して `Map<id, 順位>` にする(列ごとに 1 度だけ作る)。打鍵のたびに走るので、項目ごとに並びを走査する形(O(n²))にしない。`tests/lock.test.ts` で増え方の指数を測る(`tests/helpers/perf.ts`、#126 と同じ方式)。
- **拒否は「変更なし」**: 拒否した変更は `emit('revert')` で知らせる。エディタは再描画だけ行い、`onChange`・チェック・プレビュー・自動保存(revisions.ts)は動かさない。`store.design` は同じオブジェクトのまま中身を戻す(image-edit.ts は同一性で `loadDesign` を検出する)。
- **呼び出し側の規則**: `store.change()` は拒否されると `false` を返す。読み上げ・選択・ホストへの副作用(alt の書き込み、アップロード)は `true` のときだけ行う。アップロードのように先に副作用が出るものは `store.allows(mutator)`(写しで試すだけ。拒否なら理由も通知)で先に確かめる。`tests/lock-editor.test.ts` が、src/editor の `store.change(` の呼び出しが結果を読んでいるかを走査する(パネルの入力欄・打鍵などの例外は一覧)。
- **content-only の画像**: `widthPercent` は content ではないので、画像の差し替え(選択・ライブラリ・画像エディタ)は `keepsField()`(editor/locks.ts)で幅を書かない。
- **モード**: `locking: 'author'` はホストのオプションでだけ選べる(SDK・React も `'author'` 以外は捨てる)。デザインの中身では選べない。author ではガードを付けない。
- **セキュリティ境界ではない**: ロックはデザイン JSON の一部なので、JSON を持っている人は書き換えられる。保存側で守るには `lockViolations(stored, submitted)`(正規化してから比較、DOM 不要)を使い、保存するのは生の JSON ではなく `normalizeDesign(submitted)`(正規化で落ちる部分は比較に現れないため)。
- **`move` だけでは複製は止まらない**: 複製 → 元を削除 → 複製を残す、は `remove` も無ければ通る(Gutenberg と同じ)。
- **凍結したテキスト**: 凍結(`edit: 'none'`)したテキスト / 見出しはキャンバスでは編集可能にしない(打鍵のたびの拒否と再描画でキャレットを失うため)。パネルの入力欄・ツールバーのボタン・`+` は第 2 段(下記 UI)で無効化 / 非表示にする。
- **書き出しへの影響なし**: レンダラーは `normalizeForExport` で読み、ロックは読まない(`Ctx.lock` を渡すのは `normalizeDesign` / `validateDesign` だけ)。描画のみのバンドルは +48 B gzip。ロックがあってもなくても HTML は同じバイト列。

## プレーンテキスト版 (`renderPlainText`) 📝

```
Design ─▶ normalizeDesign ─▶ 行 → 列 → ブロックの順に直列化(左の列が先)
   heading  ─▶ 本文 + 下線 (h1 "===", h2/h3 "---")
   text/html ─▶ sanitizeHtml(書き出しと同じ allow-list)─▶ 簡易トークナイザで段落に分解
                 p/div → 段落、<br> → 改行、ul/ol → "- " / "1. "、blockquote → "> "、tr → "A | B"、<a> → "text (url)" か "text [1]"
   button   ─▶ "[ラベル] url"     image ─▶ "[alt]"(リンクがあれば URL も)     divider ─▶ "-----"
   ─▶ 折り返し(既定 78 桁、CJK は 2 桁と数える。URL・差し込みタグは、空白入りでも和文の中でも分割しない。和文は文字間で折り、
      「、。」」や小書きの仮名(っ ゃ …)を行頭に置かない)
```

- HTML 版で見えない要素(`display:none` / `opacity:0` / `max-height:0`)は中身ごと飛ばし、プリヘッダー用の不可視文字(`&zwnj;` `&#847;` ソフトハイフン)も消す。`hidden` 属性・`aria-hidden`・`mso-hide` はサニタイザが先に消すので、ここでは見えない。
- `<li><p>…</p><p>…</p></li>` でも先頭の段落に記号(`- ` / `5. `)を付け、続く段落は記号の幅だけ字下げする。`<ol start / type>` に対応。表のセル内の段落は空白でつなぐ。
- 幅の計算は書記素クラスタ単位(`Intl.Segmenter`、無い環境ではコードポイント単位にフォールバック)。結合文字・異体字セレクタ・ゼロ幅文字は 0 桁、絵文字と CJK は 2 桁。
- 処理は入力サイズに対して線形になるようにしている(リンクごとの段落の再走査をしない、行の幅を逐次更新する、脚注の重複判定は Map、非表示判定の正規表現 `HIDDEN_STYLE` は隣り合う量指定子でバックトラックしない形 `0*(?:\.0*)?`)。サイズの上限は設けていない。
- 幅の計算で一番重いのは `Intl.Segmenter`。結合しうる文字(`\p{M}` / `\p{Cf}` / 絵文字 / 国旗 / 結合用ハングル字母 / CR など、`CLUSTERING`)を含まないトークンでは各コードポイントが 1 書記素なので、Segmenter を呼ばずに `[...s]` で分ける(issue #33。全コードポイントで Segmenter と一致することを確認済み)。
- text/plain は HTML として描画されないので、見出しやボタンのラベルに `<` などが含まれていてもそのまま出す(エスケープしない)。text / html ブロックは書き出しと同じサニタイザを通すので、`<script>` / `<style>` の中身は出ない。
- golden: `tests/golden/__plaintext__/*.txt`(`tests/plaintext.test.ts`)。fixture は明示リストで指定している(HTML 用 fixture を追加しても .txt が無くて落ちることはない)。

## スターターテンプレート (`src/templates`) 🧩

```
starterTemplates[i].create({ locale, brand })
   └─ starters/<id>.ts : 文言表 { en, ja } ─▶ kit.ts の部品(heading / text / button / row / header / footer)
                         └─ core の createDesign / createRow / createBlock(毎回新しい id)
```

- 配色は `kit.ts` の `C`(スレート系)と `ACCENTS`(テンプレートごとのアクセント 1 色)。ダーク用の色も同じ表に持ち、本文・行・文字・ボタンに `dark` を付ける。
- リンクの色は `color:inherit`。テキストブロックの色(とそのダーク色)をリンクも引き継ぐので、ダークモードでも読める。
- 画像は使わない(ホストする画像が無くても見た目が完成する)。リンクと個人情報はすべてマージタグ。
- 依存は一方向: `templates/` → `core/`。core は templates を import しない(`createSampleDesign` は `templates/sample.ts` にあり、`src/index.ts` が re-export する)。
- tree-shaking: 文言表は `create()` の中で組み立てる(モジュール読み込み時に何も実行しない)。レジストリは `/* @__PURE__ */` 付き。メイン入口はレジストリを出さず、`mailcraft/templates` から出す。
- dist の構成(`npm run build:lib`。#38):

  | ビルド | 出力 | 中身 |
  | --- | --- | --- |
  | `--mode lib`(ES、4 入口を 1 回で) | `mailcraft.js` / `templates.js` / `blocks.js` / `core.js` / `shared-*.js` / `mailcraft.css` | 2 つ以上の入口が使うコードは `shared-*.js` に 1 回だけ入る。ファイルは「どの入口が使うか」の組ごとに分かれるので、`core.js` が編集画面やテンプレートのコードを読み込むことはない |
  | `--mode lib-umd` | `mailcraft.umd.cjs` | `<script>` と `require('mailcraft')` 用。UMD は入口を 1 つしか持てないので、すべてを 1 ファイルに含む |
  | `--mode lib-templates` | `templates.cjs` | `require('mailcraft/templates')` 用。UMD のファイルとはチャンクを共有できないので、自己完結にしている(重複するのは約 15KB。CJS で両方を読む場合だけ) |
  | `--mode lib-blocks` / `--mode lib-core` | `blocks.cjs` / `core.cjs` | `require('mailcraft/blocks')` と `require('mailcraft/core')` 用。どちらも自己完結 |
  | `tsc -p tsconfig.build.json` + `scripts/dts-dual.mjs` | `*.d.ts` と `*.d.cts` | パッケージが `"type": "module"` なので `.d.ts` は ESM として読まれる。`require` 側(`node16` / `nodenext` の CommonJS)用に、全ファイルの CJS 版 `.d.cts`(相対指定子 `./a.js` → `./a.cjs`)を作り、`exports[...].require.types` から指す。あわせて `.d.ts` から CSS の副作用 import(`import './styles/index.css'`)を取り除く(型には不要で、TS からは解決できない)。`moduleResolution: node10` は `exports` を読まないので、`typesVersions` で `mailcraft/templates` → `dist/templates/index.d.ts` を案内する。`npm run check:types`(arethetypeswrong。CI への追加はワークフローの変更が必要なので別途)で node10 / node16 の CJS・ESM / bundler を確認する |
`renderHtml` / `createEditor` だけを使うアプリにはテンプレートの文面が入らない(`tests/bundle.test.ts` で回帰を防ぐ)。

```
src/index.ts ──▶ core/* , editor/* , templates/sample.ts ─▶ starters/launch.ts   (サンプル 1 種だけ)
src/templates/index.ts ──▶ starters/*.ts (8 種) ─▶ kit.ts ─▶ core/defaults.ts
```
- 見出しは h1 から始め、レベルを飛ばさない。ブランド名は見出しではなく太字のテキスト。
- テスト: `tests/templates.test.ts`(全テンプレート × en / ja で、検証・HTML の問題・サイズ・マージタグ一覧と `TEMPLATE_MERGE_TAGS`・見出しの順序・フォントサイズ・ライト / ダークの WCAG コントラスト)、`tests/bundle.test.ts`(tree-shaking)。golden は `template-welcome-en` と `template-order-receipt-ja`。スクリーンショットは `tests/e2e/template-shots.mts`。

## 検証方法 🧪

```bash
npm run typecheck   # 型
npm test            # core / editor smoke / D&D / theme / i18n / layout(jsdom)+ 書き出しのゴールデンテスト
npm run build       # デモのビルド
```

### テストでのエディタの後始末

`createEditor` で作ったエディタは、作ったテストファイルの中で必ず `destroy()` する。生きたままのエディタは、検査のデバウンス(`AUDIT_DEBOUNCE_MS`)などのタイマーやリスナーを持ち続ける。それが jsdom の破棄後に発火すると、たまたまその時に走っていた別のファイルで `document is not defined` として失敗する。

- 時間を測るテスト(入力を増やしたときの伸び方、待ち時間の上限など)のファイルは、ほかの全部が終わったあとに 1 つずつ実行する(`vite.config.ts` の `TIMING_TESTS`)。同時に動くテストの負荷を、コードの遅さと取り違えないため。一覧から漏れると `tests/timing-tests.test.ts` が赤になる。
- `tests/setup/editor-registry.ts`(vitest の `setupFiles`)が `createEditor` を包み、生きているエディタを作成箇所付きで記録する。ファイルの最後に残っていれば、それらを破棄したうえでそのファイルを失敗させる。
- 直し方は 2 通り。各テストで `afterEach(() => ed?.destroy())` とするか、同じモジュールの `afterEach(destroyLiveEditors)` を使う。
- 埋め込み(iframe)のテストでは、ループバックのフレームが同じ window で動く。実際のフレームならエディタは iframe ごと消えるが、テストでは消えないので、後始末で `backend.destroy()` を呼ぶ。
- `checks.ts` も防御として、`destroy()` 後は `run()` / `schedule()` が何もしない(最後の結果を返すだけ)。

### 書き出し HTML のゴールデンテスト

```
tests/golden/fixtures/*.json  ─┐
createSampleDesign('en'|'ja') ─┴─▶ renderHtml() ─▶ tests/golden/__output__/<name>.html と 1 バイト単位で比較
                                        │
                                        ├─ htmlProblems(): parse5 で WHATWG のパースエラー 0 件 / タグの開閉の釣り合い / <!--[if]--> と <![endif]--> の数
                                        └─ サイズ < 102KB(Gmail のクリップ閾値)
```

- 出力を意図して変えたときは `npx vitest run tests/golden.test.ts -u` で更新し、**コミット前に必ず `git diff tests/golden/__output__` を自分で読む**(`-u` は差分を無条件に受け入れるので、意図しない変化もそのまま通ってしまう)。その差分を PR でレビューしてもらう。
- `__output__/*.html` は読みやすさのため `<tr` と `<!--[if` の直前に改行を入れた形(`pretty()`)で保存している。製品の出力は変えていない。改行の挿入は可逆なので、比較はバイト単位のまま(`unpretty(pretty(html)) === html` もテストしている)。
- fixture には、壊れた / 攻撃的なデザイン(`malformed.json`: 不正な色・数値・型、未知のブロック、`<script>` 入りの文字列)と、`trustedHtml: true` の書き出し(`blocks-trusted-html`)も含めている。正規化や trusted 経路の変化も golden の差分に出る。
- `htmlProblems` は「Outlook から見た HTML」(`[if mso]` の中身を出し、`[if !mso]` 部分を消したもの)のタグの釣り合いも確認する。ゴーストテーブルや VML の閉じ忘れを検出するため。
- 見た目の確認: `npm i --no-save playwright-core && node tests/e2e/export-shots.mjs` で `__output__` の HTML を Chromium で 700px / 600px / 375px 幅に描画し、`docs/images/export/*.png` に保存する(画像は `img.example.com` をローカルのプレースホルダ SVG に差し替えるのでネット不要)。
ブラウザでの D&D は Playwright(headless Chromium)で確認済み。
