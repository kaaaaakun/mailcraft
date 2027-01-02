# 🗺️ Mailcraft ロードマップ — 「Unlayer を置き換えられる」×「メール版 WordPress」

> 作成: 2026-12-10 / 状態: **提案(🟡 オーナー未承認)**。この文書は計画であり、ここに書いた API 名・PR 名はすべて仮です。
> 実装に入る前に、§7「オーナー判断が必要な論点」を確認してください(設計判断は WORKFLOW.md §7、運用上の確認範囲は WORKFLOW.md §6)。
> 前提: #8 ブランドカラー・#9 レンダラ堅牢化・#10 エディタ操作の修正はマージ済み。下の進捗表は 2026-12-13 時点の実際の PR に合わせています。

### 進捗状況(2026-12-13 時点)

| 状態 | 項目(PR) |
| --- | --- |
| ✅ 規約・文書 | #7 作業規約 / #11 デザイン要件 / #13 #14 本ロードマップ / #73 進捗の更新(テーマの追補 #12 を含む) |
| ✅ Phase 0 土台 | 0-1 ESLint・knip・Prettier 設定(#88。既存の違反は基準ファイルで抑制し、領域ごとに解消中 #119 #129 #136、残りは #87)/ 0-3 + 0-5 エディタ・スタイル分割(#20)/ 0-6 render 分割 + 2-1 ゴールデン(#15)/ 0-7 ブロック登録表(#39)/ CJS 型 `.d.cts`(#51) |
| ✅ Phase 1 編集 UX | 1-1 インサーター(#30)/ 1-2 スラッシュ(#50、ソフトキーボード対応 #61、a11y・IME #67)/ 1-3 履歴ラベル(#36、明示ラベル #49)/ 1-4 書式バー(#27)/ 1-5 プレビュー(#28)/ 1-6 リスト表示(#26、#31)/ 1-7 クリップボード(#24)/ 1-8 タッチ・ボトムシート(#35)/ 1-9 自動保存・下書き復元・版の履歴(#92)/ ブロックツールバーのはみ出し(#43、#53、#85)/ ショートカット一覧・コマンドパレット ⌘K(#80、#104) |
| ✅ Phase 2 書き出し | 2-2 Outlook(#18、差し込みタグ入りラベルの表ボタン #120)/ 2-3 プレーンテキスト(#25)/ 2-4 送信前チェック(#29、UI #37、アクセシビリティのチェック #145 #147 #148)/ 2-5 ダーク + 2-6 書き出しオプション(#19)/ 修正 #54 #58 #60 #116 / レンダーマトリクス・メールの lint(#107、#117) |
| 🔄 Phase 3 プラグイン | 3-1 カスタムブロック API 第 1 段(#62、リスト項目のフィールド #128、差し込みタグの { } ボタン #114)/ 3-3 フック第 1 段: ブロックの `derive`(#151。動画のサムネイル自動入力)/ 3-5 `mailcraft/blocks` のメニュー(#121、#133)・SNS(#144)・動画(#146) |
| ✅ Phase 4 の大半 | 4-1 グローバルスタイル(#93)/ 4-2 保存セクション(#76)+ 組み込みパターン(#81、#100)/ スターターテンプレート 8 種(#34、#45)/ 4-4 テンプレートギャラリー(#57)/ 4-5 スタイルバリエーション(#141)/ 4-6 ロック(コア #137、編集画面 #143) |
| ✅ Phase 5 | 5-1 メディアライブラリ(#64、第 2 段 #82)/ 5-2 参考サーバー `server/` + MinIO E2E(#86、#109)/ 5-5 画像の簡易編集(#101、#108)。5-4 の CI ジョブは #52 待ち(YAML は `server/README.md`) |
| ✅ Phase 6 の大半 | 6-1 差し込みタグ UI(#68、ボタンのラベル・リンク URL・タグの検出 #89)/ 6-2 特殊リンク(#125、`sms:` #132)/ 6-3 行の表示条件(#130)/ 6-4 テスト送信(#99、#112) |
| ✅ Phase 7 の一部 | 7-0 埋め込み SDK(#16、#21)/ 7-1 React ラッパー `mailcraft/react`(#66、#78)/ 7-2 画面なしの入口 `mailcraft/core` |
| ✅ 品質 | #40 #46 #56 #83 #126(テストの安定化・no-op の移動を履歴に残さない) |
| ⏳ 未着手 | 0-2 ts-stricter / 0-4 ci-lint-e2e(ワークフローの変更はオーナー作業)/ 3-2〜3-4 / 3-5 の残り(`columns-image-text` など)/ 4-3 同期ブロック / 5-4 MinIO E2E の CI ジョブ(#52 待ち)/ 6-5 / 7-3〜7-5 |

> 所有範囲の注意: Phase 2 グループ A(`src/core/render*`)と埋め込み SDK は完了したので、`render*` の「他の PR で触らない」制約は解除済み。2026-12-13 時点でレビュー中の PR は無い。

## 目次

1. [ゴールと考え方](#1-ゴールと考え方)
2. [機能ギャップ表(Unlayer / WordPress / Mailcraft)](#2-機能ギャップ表)
3. [UX 監査(実ブラウザ)](#3-ux-監査実ブラウザ)
4. [フェーズ全体図](#4-フェーズ全体図)
5. [フェーズ別の作業項目(PR 単位)](#5-フェーズ別の作業項目pr-単位)
6. [並列化の早見表](#6-並列化の早見表)
7. [オーナー判断が必要な論点](#7-オーナー判断が必要な論点)
8. [参考リンク](#8-参考リンク)

---

## 1. ゴールと考え方

オーナーのゴールは 2 つあります。

| ゴール | 意味 | 一言でいうと |
| --- | --- | --- |
| **A. Unlayer を置き換えられる** | 他社の SaaS に埋め込める **エディタ SDK** として、Unlayer と同等の API・出力品質・拡張性を持つ | 「組み込む開発者」が満足する |
| **B. メール版の WordPress** | ブロックエディタ・パターン・テーマ・プラグイン・メディアライブラリ・リビジョンなど、WordPress(Gutenberg)の **作る体験** をメールに持ち込む | 「メールを作る非エンジニア」が満足する |

```
                 ┌─────────────── 組み込む開発者 (ゴール A) ───────────────┐
                 │  createEditor() / exportHtml() / registerBlock() / hooks │
                 │  React ラッパー / MCP (AI) / 画像ストレージアダプタ      │
                 └───────────────────────────┬─────────────────────────────┘
                                             │ 同じ Design JSON
                 ┌───────────────────────────┴─────────────────────────────┐
                 │  メールを作る人 (ゴール B)                              │
                 │  '/' と '+' で挿入 / パターン / テンプレート / 履歴 /    │
                 │  プレビュー (モバイル・ダーク) / テスト送信 / 監査       │
                 └─────────────────────────────────────────────────────────┘
                                             │ renderHtml()
                                             ▼
                 Outlook / Gmail / Apple Mail で崩れない HTML (ゴール A・B 共通の土台)
```

**優先順位の考え方(なぜこの順番か)**

1. **土台(lint / 型の厳しさ / ファイル分割)が先**。いま `src/editor/editor.ts` は約 860 行の 1 つのクロージャで、どの UI 作業もこのファイルを触ります。分割しないと並列で作業できません(WORKFLOW.md §2)。
2. **毎日触る編集体験(コア UX)** が次。挿入・取り消し・キーボード・文字編集・プレビューは、どんなに機能を増やしても毎回使う部分です。
3. **メールとして正しく届くこと(書き出し品質)**。Outlook で崩れるエディタは Unlayer の代わりになりません。
4. その上に **拡張(プラグイン / カスタムブロック)** を乗せ、組み込みブロックもその API で作る(ドッグフーディング)。
5. 拡張の仕組みができてから **テンプレート・テーマ・パターン**、**メディアライブラリ**、**マージタグ・表示条件**、最後に **React ラッパーと AI(MCP)**。

---

## 2. 機能ギャップ表

凡例: ✅ ある / 🟨 一部ある / ❌ 無い。「Unlayer」列は公式ドキュメント(docs v1.531.0、2026-12 時点)で確認した内容で、[U1] などは §8 の参考リンク番号です。💰 は Unlayer の有料プランの機能です(プランの境界は [U30] で再確認してください)。
「WordPress」列は Gutenberg のどの考え方に当たるかを示します。「Phase」はこの文書の §5 で対応する作業項目です。
「Mailcraft 現状」列は 2026-12-10 の進捗更新で実装済みの PR 番号を付けました。「差」列は初版時点の評価のまま(優先順位付けの記録として残す)です。

### 2.1 編集体験(ゴール B 寄り)

| 機能 | Unlayer | WordPress(Gutenberg) | Mailcraft 現状 | 差 | Phase |
| --- | --- | --- | --- | --- | --- |
| ブロック挿入(パレット) | ✅ 左右どちらかに固定できるツールパネル [U6] | Inserter(ブロック / パターン / メディアのタブ)[W1] | ✅ 左パレット(7 種)+ クリック追加 | 小 | — |
| その場で挿入(`+` / `/`) | ❌(ドキュメントに記載なし) | ✅ `+` ボタンと `/` の挿入 [W2] | ✅ `+` インサーター(#30)と `/` スラッシュ(#50) | **大** | 1-1, 1-2 |
| コマンドパレット | ❌ | ✅ Ctrl/Cmd+K [W1] | ✅ ⌘K のコマンドパレット(#80、プラグインのブロックも #104) | 中 | 1-7 の後 |
| アウトライン(リストビュー) | ❌ | ✅ List View / Document Overview [W3] | ✅ リスト表示 + パンくず(#26) | **大** | 1-6 |
| 書式バー(文字の近く) | ✅ テキスト編集時のツールバー(※ドキュメント上の出典は未確認) | ✅ ブロックツールバー | ✅ 浮動書式バー・リンクポップオーバー(#27) | **大** | 1-4 |
| undo / redo | ✅ `undo()` / `redo()` / `canUndo()` [U14] | ✅ | ✅ スナップショット 100 段 | 小 | — |
| 履歴の一覧・リビジョン | ❌(バージョン履歴の記載なし)[U14] | ✅ Revisions + Autosave [W12] | ✅ ラベル付き履歴 + 履歴ポップオーバー(#36 #49)、自動保存・下書き復元・版の履歴(#92) | 中 | 1-3, 1-9 |
| キーボードショートカット | ❌(記載なし) | ✅ 一覧あり(Shift+Alt+H)[W4] | ✅ #10 で大幅改善。1-7 で `?` の一覧ダイアログ(OS 別表記) | 小 | 1-7 |
| コピー&ペースト(ブロック) | ✅ 複製 | ✅ | ✅ 1-7 でブロック / 行のコピー・切り取り・貼り付け(別タブ・別エディタ間も可)、`Ctrl/Cmd+D` | 中 | 1-7 |
| ブロックのロック / 権限 | ✅ Selectable / Draggable / Deletable / Locked など [U18] 💰 | ✅ `templateLock` / `lock` [W11] | ✅ 移動不可・削除不可・内容のみ編集 / すべて固定(コア #137、編集画面 #143)。`locking: 'author'` で作成者が設定 | 中 | 4-6 |
| 共同編集・コメント | ✅ 行・ブロック単位のコメント [U19] 💰 | ✅ Notes(WP 7.x)[W1] | ❌ | 中(将来) | 7-5 |
| 狭い画面・タッチ | 🟨 | 🟨 | ✅ 1-8 でボトムシート・compact のフライアウト・タッチ D&D | 中 | 1-8 |
| アクセシビリティ | ❌(記載なし) | ✅ ガイドラインあり [W15] | 🟨 #10 の roving tabindex・aria-live に加え、各ダイアログのフォーカストラップ、スラッシュの autocomplete ARIA(#67) | 中 | 1-x 全般 |

### 2.2 コンテンツ(ブロック・テンプレート・メディア)

| 機能 | Unlayer | WordPress | Mailcraft 現状 | 差 | Phase |
| --- | --- | --- | --- | --- | --- |
| ブロックの種類 | ✅ 15 種(Button, Carousel, Columns, Divider, Form, Heading, HTML, Image, Menu, Paragraph, Social, Table, Text, Timer, Video)[U2] | コアブロック多数 | 🟨 組み込み 7 種(text, heading, image, button, divider, spacer, html)+ `mailcraft/blocks` のメニュー(#121)・SNS(#144)・動画(#146)。リスト・表(要件つき)も追加 | **大** | 3-5 |
| 行・列 | ✅ Columns ツール、デバイス別に隠す [U3] | Columns / Group | ✅ 1〜4 列、比率、モバイルで縦積み | 小(デバイス別非表示が無い) | 3-5 / 6-3 |
| 保存ブロック・同期ブロック | ✅ User Saved Blocks / Synced Blocks / `registerProvider('blocks')` [U15] | ✅ 同期 / 非同期パターン [W7] | 🟨 保存セクション(非同期。ホストの `sections` アダプタ、インサーター / パレット / スラッシュから挿入)と組み込みパターン(`patterns` オプション、スターター 8 種)。同期は未着手 | **大** | 4-2, 4-3 |
| テンプレート | ✅ テンプレート管理・権限・多言語 [U16] | テーマのテンプレート / パターンディレクトリ | 🟨 組み込みテンプレート 8 種(en / ja、`starterTemplates`)+ ギャラリー UI(#57、ホスト提供の `templates`) | **大** | 4-4 |
| グローバルスタイル | 🟨 本文設定(フォント等)[U4] | ✅ `theme.json`、スタイルバリエーション [W9][W10] | 🟨 本文の背景・幅・フォント・プリヘッダー。`body.styles`(パレットのスウォッチ・新規ブロックの既定値・既存ブロックへの一括適用・Web フォント、#93)、スタイルバリエーション(#141)| 中 | 4-1, 4-5 |
| 画像アップロード | ✅ `registerCallback('image')` で進捗・エラー [U20] | Media Library | ✅ `imageUploader` / `registerCallback('image')`、`media` アダプタ経由(#64) | 小 | 5-1 |
| メディアライブラリ | ✅ `selectImage` コールバック、File Manager、S3 [U21][U22] 💰 | ✅ Media Library、Openverse [W13] | ✅ 第 1 段(#64): `media: MediaAdapter` + ライブラリのダイアログ(検索・追加読み込み・進捗 / キャンセル・alt・削除・シート)、iframe 越しの中継、S3 署名付き URL の例。第 2 段(#82): `assetId`・`createHttpMediaAdapter`・`onSelectImage`。参考サーバー(#86) | 中 | 5-x |
| 画像エディタ・ストック画像 | ✅ 切り抜き・リサイズ・効果 / ストック [U22] 💰 | 🟨 画像の切り抜き | 🟨 簡易編集(切り抜き・回転・注目点・2 倍画素、#101)。ストック画像は未 | 中 | 5-5 |

### 2.3 動的コンテンツ

| 機能 | Unlayer | WordPress | Mailcraft 現状 | 差 | Phase |
| --- | --- | --- | --- | --- | --- |
| マージタグ | ✅ 入れ子、サンプル値、繰り返し(`rules.repeat`)、オートコンプリート [U9] | (ブロックバインディング) | ✅ チップ表示・挿入 UI・サンプル値(#68)、ボタンのラベル・リンク URL、未知 / 閉じていないタグの検出(#89) | **大** | 6-1 |
| 表示条件 | ✅ `setDisplayConditions`(行を `{% if %}` で囲む)[U10] 💰 | (Visibility 系プラグイン) | ✅ 行の表示条件(#130。ホストが渡した条件だけを出力) | **大** | 6-3 |
| デザインタグ | ✅ `[[name]]` をエディタ内だけで置換 [U11] | — | ❌ | 小 | 6-1 の後 |
| 特殊リンク・リンク種別 | ✅ `specialLinks`、URL / メール / 電話 / SMS / ファイル [U12] | — | ✅ ホスト定義の特殊リンク(#125)、mailto / tel / sms(#132) | 中 | 6-2 |

### 2.4 書き出し・品質(ゴール A の土台)

| 機能 | Unlayer | WordPress | Mailcraft 現状 | 差 | Phase |
| --- | --- | --- | --- | --- | --- |
| HTML 書き出し | ✅ `exportHtml`(cleanup / minify / `outlookSupport` 既定 ON / `inlineStyles` / mergeTags)[U7] | — | ✅ table + インライン style、レスポンシブ、プリヘッダー | — | — |
| Outlook(MSO / VML) | ✅ `outlookSupport` [U7] | — | ✅ ゴーストテーブル・VML ボタン・px 幅の img(#18) | **大** | 2-2 |
| ダークモード対応 | ❌(記載なし) | — | ✅ `color-scheme`、ダーク時の色(#19 #54 #60) | 中 | 2-5 |
| プレーンテキスト | ✅ `exportPlainText` [U8] | — | ✅ `renderPlainText`(2-3) | 中 | 2-3 |
| 画像 / PDF / ZIP 書き出し | ✅ Cloud API 経由 [U13] 💰 | — | ❌ | 小(ホスト側で可能) | 対象外 |
| AMP | ✅ Carousel [U2] | — | ❌ | 小 | 対象外 |
| 送信前チェック(監査) | ✅ `audit()`、alt 不足・リンク不足、`setValidator` で追加 [U17] 💰 | — | ✅ `auditDesign`(#29)+ バッジ・チェックタブ・`editor.audit()`(#37) | 小 | 2-4 |
| プレビュー | ✅ desktop / tablet / mobile、`previewHtml` 差し替え、実クライアントのスクショ(有料)[U23] | ✅ プレビュー | ✅ 書き出し HTML を sandbox iframe で(desktop / tablet / mobile + 回転、ダーク表示シミュレーション、102KB 警告、プレーンテキストタブ) | 小 | 1-5 |
| テスト送信 | ✅ サーバー API [U24] | — | ✅ ホストの `send` フック(#99) | 中 | 6-4 |
| 構造の検証(安全性) | — | — | ✅ `validateDesign` / `normalizeDesign` / JSON Schema / サニタイザ(#9) | **Mailcraft が先行** | — |

### 2.5 組み込み・拡張(ゴール A)

| 機能 | Unlayer | WordPress | Mailcraft 現状 | 差 | Phase |
| --- | --- | --- | --- | --- | --- |
| カスタムツール(ブロック) | ✅ `registerTool`(Viewer / Exporter / Head / property groups)[U5] 💰 | ✅ `registerBlockType` + `block.json` [W5][W6] | ✅ カスタムブロック API 第 1 段(#62)、リスト項目のフィールド(#128) | **大** | 3-1 |
| カスタムプロパティエディタ | ✅ `registerPropertyEditor` [U5] | ✅ Block Supports / InspectorControls | ❌ | **大** | 3-2 |
| フック・フィルタ | 🟨 イベント(`design:updated` など)とコールバック | ✅ `addFilter` / `addAction`、SlotFill [W8] | 🟨 `onChange` / `onLayoutChange` のみ | **大** | 3-3 |
| カスタム CSS / JS | ✅ `customCSS` / `customJS` [U25] 💰 | ✅ | 🟨 CSS 変数のテーマ | 小 | — |
| エディタの見た目 | ✅ 4 テーマ + カスタムテーマ [U26] | — | ✅ ライト / ダーク / アクセント、#8 でブランドカラー | 小 | — |
| 多言語(UI) | ✅ 30 言語 + `translations` [U27] | ✅ `@wordpress/i18n` | 🟨 en / ja + 辞書の差し替え | 小(言語数) | 3-4 |
| RTL | ✅ `textDirection` [U4] | ✅ | 🟨 `exportHtml({ dir })`(#19)。エディタ UI の RTL は未 | 中 | 2-6 |
| React / Vue / Angular | ✅ React(MIT)/ Vue / Angular [U29] | — | ✅ `mailcraft/react`(#66)。埋め込み SDK(#16)でどの FW からも使える | 中 | 7-1 |
| AI | ✅ AI Assistant、テンプレートインポート、MCP [U31] 💰 | 🟨 プラグイン | 🟨 `docs/for-ai.md`・`llms.txt`・JSON Schema のみ | 中 | 7-3, 7-4 |
| ランタイム依存 / 自己ホスト | ❌ Unlayer のクラウドから読み込む | ✅ 自己ホスト | ✅ **依存 0・自己ホスト・オフライン可** | **Mailcraft が先行** | — |

### 2.6 ギャップ上位 10(影響 × 利用頻度で順位付け)

| 順位 | ギャップ | なぜ重要か | Phase |
| --- | --- | --- | --- |
| 1 | Outlook 対応の書き出し(MSO ゴーストテーブル・VML ボタン・px 幅の画像) | 崩れて届くと置き換え候補にすらならない | 2-2 |
| 2 | その場で挿入(`+` / `/`)と挿入位置の分かりやすさ | 毎回使う操作。Gutenberg 体験の中心 | 1-1, 1-2 |
| 3 | 浮動の書式バーとリンクポップオーバー | テキスト編集は最頻操作。`prompt` は埋め込み先で問題になる | 1-4 |
| 4 | 本物のプレビュー(書き出し HTML を iframe で、モバイル・ダーク) | 「エディタと実物の差」をなくす | 1-5 |
| 5 | カスタムブロック API + プロパティ部品 + フック | Unlayer の `registerTool` 相当。プラグイン生態系の前提 | 3-1〜3-4 |
| 6 | ブロックの種類(SNS・メニュー・表・動画など) | Unlayer からの移行で再現できないメールがある | 3-5 |
| 7 | パターン / 保存ブロック / 同期ブロック / テンプレートギャラリー | 非エンジニアが「最初の 1 通」を作れる | 4-2〜4-4 |
| 8 | マージタグと表示条件 | ESP / CRM に組み込むときの必須要件 | 6-1, 6-3 |
| 9 | 送信前チェック(監査)とプレーンテキスト | 品質事故の防止。Unlayer では有料 | 2-3, 2-4 |
| 10 | メディアライブラリ(S3)とアウトライン / 履歴の可視化 | 繰り返し使う画像の管理、長いメールでの迷子防止 | 5-x, 1-3, 1-6 |

---

## 3. UX 監査(実ブラウザ)

### 3.1 方法

- 対象: PR #10 の監査時点の head(`917f0f6`、#10 マージ後の UI に相当)を `npx vite --port 5199` で起動。
  注: これは現在の #10 head(`26d80cc`)ではなく、#9(レンダラ堅牢化)と #8(ブランドカラー)も含みません。UI の傾向をつかむための監査で、細部は現在の main と異なる場合があります。
- 操作: `playwright-core` + headless Chromium で自動操作し、スクリーンショットと JSON Lines ログを保存。
  スクリプトは [`docs/images/ux-audit/audit.mjs`](images/ux-audit/audit.mjs)、ログは [`audit-log.jsonl`](images/ux-audit/audit-log.jsonl)(1 操作 = 1 行)。
  ログの `text-select.panelFormatButtons` は **右パネルの書式ボタン** の数です(浮動バーではありません。初版では `floatingFormatBar` という誤解を招く名前だったため改名)。
- 画面幅: 1440 / 1024 / 768 / 390px、ロケール ja、ライト / ダーク。

再現手順(Chromium は `npx playwright-core install chromium` で入れるか、`CHROME=/path/to/chrome` で指定):

```bash
npm ci && npm i --no-save playwright-core
npx vite --port 5199 &                     # 別シェルでも可
cp docs/images/ux-audit/audit.mjs ./audit-tmp.mjs   # playwright-core を解決させるためリポジトリ直下で実行
OUT=/tmp/mc-ux node audit-tmp.mjs && rm audit-tmp.mjs
fuser -k 5199/tcp                          # 停止 (pkill -f は使わない)
```

### 3.2 スクリーンショット

| # | 画面 | 画像 |
| --- | --- | --- |
| 01 | 初回表示(サンプル入り、1440px) | ![](images/ux-audit/01-first-run-ja.png) |
| 02 | 空のキャンバス | ![](images/ux-audit/02-empty-canvas.png) |
| 03 | 「テキスト」をクリックで追加 | ![](images/ux-audit/03-add-text-click.png) |
| 04 | テキスト内で `/画像` と入力(何も起きない) | ![](images/ux-audit/04-slash-attempt.png) |
| 05 | ボタンをドラッグ中(挿入線) | ![](images/ux-audit/05-dnd-indicator.png) |
| 06 | ドロップ後(紺の行に既定の青ボタン) | ![](images/ux-audit/06-dnd-dropped.png) |
| 08 | テキスト編集中(書式は右パネル) | ![](images/ux-audit/08-text-editing.png) |
| 10 | ボタン選択時のプロパティ | ![](images/ux-audit/10-button-selected.png) |
| 12 | 「モバイル」切替(編集キャンバスが狭くなるだけ) | ![](images/ux-audit/12-mobile-preview-mode.png) |
| 13 | プレビュー | ![](images/ux-audit/13-preview.png) |
| 14 | 1024px(compact) | ![](images/ux-audit/14-compact-1024.png) |
| 16 | 390px(stacked) | ![](images/ux-audit/16-phone-390.png) |
| 17 | 390px で画像を追加した直後 | ![](images/ux-audit/17-phone-after-add.png) |
| 18 | ダークテーマ | ![](images/ux-audit/18-dark-chrome.png) |

### 3.3 良い点(残すべきもの)

- 初回からサンプルメールが入っていて、何ができるかすぐ分かる。空キャンバスにも説明がある(02)。
- 左 = 追加、右 = 選択中の設定、という役割分担が明快。アコーディオンで情報量が抑えられている。
- ドラッグ中の挿入線が太く見やすい(05)。クリック追加とドラッグ追加の両方がある。
- #10 によりキーボード操作・aria-live・フォーカス復元・数値欄の挙動が大きく改善している。
- コンソールエラー 0 件(ログ `errors` 行)。

### 3.4 UX の課題(優先度順)

| # | 課題 | 根拠 | 影響 | 対応する作業項目 |
| --- | --- | --- | --- | --- |
| U1 | **キャンバス上で挿入できない**。追加は左パレットのみ。ブロック間の `+`、`/` コマンドが無い。テキストで `/画像` と打っても文字が入るだけ | 04、ログ `slash-insert.popup=0` | Gutenberg / Notion に慣れた人ほど迷う。狭い画面ではパレットが遠い | 1-1, 1-2 |
| U2 | **クリック追加の位置が分からない**。390px では追加した画像が画面外(パネルは y=1691px)に入り、スクロールもされない | 17、ログ `phone-add` | 「押しても何も起きない」と感じる | 1-1, 1-8 |
| U3 | **文字の書式ツールが右パネルにある**。テキストを選択しても近くにツールバーが出ない。リンクは `window.prompt` | 08、`panel.ts` の `prompt(` | 視線移動が大きい。prompt は埋め込み先でブロックされることもあり、URL 検証の説明もできない | 1-4 |
| U4 | **新しいテキストの初期文言が「本文そのもの」**(`ここに文章を入力してください…`)。プレースホルダではないので消し忘れがそのまま送信される | 03 | 誤送信リスク | 1-4, 2-4 |
| U5 | **新しいブロックがメールの雰囲気を引き継がない**。紺色のヒーロー行にボタンを落とすと既定の青ボタンになる | 05 → 06 | 毎回手で色を直す必要。グローバルスタイルが無い | 4-1 |
| U6 | **「モバイル」とプレビューが本物の出力ではない**。キャンバスの幅を変えるだけで、書き出し HTML(`@media`)を iframe で表示していない。ダークモード表示・Gmail 風表示・テスト送信も無い | 12, 13 | 「エディタでは良かったのに届いたら崩れた」が起こりうる | 1-5, 2-2, 6-5 |
| U7 | **履歴が見えない**。undo/redo はあるが、何が取り消されるか分からない。リビジョン(保存版)・自動保存の仕組みはホスト任せ | ツールバー 2 ボタンのみ | 大きな操作の取り消しが怖い | 1-3 |
| U8 | **構造が見えない**。行・列・ブロックの一覧(List View / アウトライン)やパンくずが無く、入れ子の選択は gutter / `Shift+↑` 頼み | 01, 08 | 長いメールで迷子になる | 1-6 |
| U9 | **狭い画面の編集が苦しい**。390px でパレットが横スクロールで切れ、プロパティは本文の下(遠い)。デモのヘッダーが 3 段に折り返す | 16, 17, 14 | タブレット・スマホでの軽微修正ができない | 1-8(O1〜O4) |
| U10 | **テンプレート・パターンの入口が無い**。空のキャンバスから始めるか、デモの「サンプルを読込」だけ | 02 | 非エンジニアの最初の 1 通が作れない | 4-2, 4-4 |
| U11 | **ブロックの種類が少ない**(7 種)。SNS アイコン・メニュー・表・動画サムネイル・リストなどが無い | ログ `palette-labels` | Unlayer 移行時に再現できないメールがある | 3-5 |
| U12 | **プリヘッダーなどの重要項目が目立たない**。件名・プリヘッダー・alt 不足などを確認する「送信前チェック」が無い | 01 右パネル | 品質事故 | 2-4 |
| U13 | フォント選択が汎用の数種類のみ。Web フォント + フォールバックの指定ができない | 01 右パネル | ブランド表現の制限 | 4-1 |
| U14 | 色は 16 進のカラーピッカーのみ。ブランドカラーのスウォッチ(#8 の brand)をメール本文の色選びに出していない | 10 | 色のばらつき | 4-1 |

> 補足: U9 のうちデモのヘッダー折り返しはデモページ(`demo/main.ts`, `index.html`)の問題で、REQUIREMENTS-design.md の P1(デモ設定のポップオーバー化)で扱われる予定です。

---

## 4. フェーズ全体図

```mermaid
flowchart LR
  P0[Phase 0<br/>土台<br/>lint・型・分割] --> P1[Phase 1<br/>コア編集 UX]
  P0 --> P2[Phase 2<br/>メール安全な書き出し]
  P1 --> P3[Phase 3<br/>プラグイン / カスタムブロック API]
  P2 --> P3
  P3 --> P4[Phase 4<br/>テーマ・パターン・テンプレート]
  P3 --> P5[Phase 5<br/>メディアライブラリ S3]
  P3 --> P6[Phase 6<br/>マージタグ・表示条件]
  P4 --> P7[Phase 7<br/>React ラッパー / AI・MCP]
  P5 --> P7
  P6 --> P7
```

- Phase 1 と Phase 2 は **触るファイルが違う**(1 = `src/editor/*`、2 = `src/core/render*`)ので、Phase 0 の後は **並列** に進められます。
- Phase 5(メディア)は要件書 [`docs/requirements/image-storage.md`](requirements/image-storage.md) が先行しており、ライブラリ側 API の PR は Phase 3 を待たずに着手可能です(ただし `panel.ts` の画像欄を触るため 1-4 とは順番を調整)。
- 4・5・6 は **大半を並列** にできます。ただし `src/core/types.ts` を触る 4-1 / 4-3 / 4-6 / 5-1 / 6-3 だけは 1 本ずつ順番に入れます(§6.2)。

### 4.1 目標アーキテクチャ(Phase 3 完了時点)

```
 src/
 ├─ core/                      DOM 非依存。Node でも動く
 │   ├─ types.ts               Design JSON(version 2: 未知ブロックを保持)
 │   ├─ registry.ts       ★新  ブロック定義の登録表 (type → defaults / render / validate / panel)
 │   ├─ hooks.ts          ★新  addFilter / addAction (WordPress の @wordpress/hooks 相当)
 │   ├─ render/           ★分割 document.ts / row.ts / blocks/*.ts / mso.ts / text.ts
 │   ├─ audit.ts          ★新  送信前チェック (alt 不足・空リンク・102KB 超…)
 │   └─ validate.ts / schema.ts / sanitize-html.ts / safe.ts
 ├─ blocks/               ★新  組み込みブロック 1 つ = 1 ファイル (text, heading, image, button, social …)
 ├─ editor/
 │   ├─ editor.ts              組み立てだけ (createEditor)
 │   ├─ context.ts / canvas.ts / chrome.ts / dnd.ts / keyboard.ts / focus.ts / actions.ts   ★分割 (0-3)
 │   ├─ toolbar.ts / sidebar.ts / palette.ts / text-edit.ts / image-upload.ts / notices.ts / layout-controller.ts ★分割 (0-3)
 │   ├─ inserter.ts       ★新  '+' と '/' の共通ポップオーバー
 │   ├─ text-toolbar.ts   ★新  浮動書式バー + リンクポップオーバー
 │   ├─ preview.ts        ★新  iframe プレビュー (desktop / mobile / dark)
 │   ├─ list-view.ts      ★新  アウトライン
 │   ├─ slash.ts / history.ts / checks.ts / bottom-sheet.ts / media-library.ts   ★新 (1-2 / 1-3 / 2-4 / 1-8 / 5-1)
 │   ├─ panel.ts / controls/*.ts ★分割  プロパティ部品 (color, number, align …) = カスタムプロパティエディタの土台
 │   └─ styles/*.css      ★分割
 └─ i18n/
```

---

## 5. フェーズ別の作業項目(PR 単位)

各項目の書式:

- **目的** / **触るファイル(所有範囲)** / **依存** / **受け入れ条件** / **並列**(同じグループ内の項目は同時に進めてよい)
- 並列グループは `G<フェーズ>-<文字>` で表します。**同じ文字のグループは互いにファイルが重ならない** ように切っています。
- すべての PR は WORKFLOW.md §3 の条件(typecheck / test / build / build:lib、UI 変更はスクリーンショット、README・ARCHITECTURE 更新)を満たすこと。

### Phase 0 — 土台(lint / 型の厳しさ / 分割)

> ねらい: 以降の PR を **並列で安全に** 進めるための下準備。見た目・挙動は変えない。

| ID | PR(仮) | 目的 | 触るファイル | 依存 | 受け入れ条件 | 並列 |
| --- | --- | --- | --- | --- | --- | --- |
| 0-1 ✅ #88 | `chore/eslint`(実際は `chore/strict-lint`。ESLint は `tools/lint/` に分離し、既存の違反は基準ファイルで抑制。解消は #87) | ESLint(flat config + typescript-eslint の type-aware ルール)を devDependency で導入。`npm run lint` を追加 | `package.json`, `package-lock.json`, `eslint.config.js`(新), 既存の違反修正は **自動修正できる範囲のみ** | #8 #10 マージ | `npm run lint` が 0 error。ランタイム依存は 0 のまま(`dependencies` 無し)。CI への追加は 0-4 で行う | G0-A |
| 0-2 | `chore/ts-stricter` | `noUncheckedIndexedAccess` / `exactOptionalPropertyTypes` / `noImplicitOverride` / `noFallthroughCasesInSwitch` を有効化し、出た型エラーを直す | `tsconfig.json`, `src/core/*`(型修正のみ。`src/core/render*` を含む: グループ A は完了済みなので衝突しない。着手前に origin/main を merge) | 0-1 | typecheck 通過。`src/core` の公開型(`dist/index.d.ts`)に互換性のない変更が無い | G0-A(0-1 の後) |
| 0-3 ✅ #20 | `refactor/split-editor` | `editor.ts`(約 860 行)を分割。ロジックは移動のみ。**実際の分割**: `context.ts`(共有の型・状態)/ `canvas.ts` / `chrome.ts`(選択中ブロックの浮動ツールバー)/ `dnd.ts` / `keyboard.ts` / `focus.ts` / `actions.ts`(当初案の `selection.ts`。追加・削除・移動・選択のコマンド)/ `sidebar.ts` / `palette.ts` / `toolbar.ts` / `text-edit.ts` / `image-upload.ts` / `notices.ts` / `layout-controller.ts`。0-5 と同じ PR | `src/editor/editor.ts` → 新ファイル群 | 0-1 | 既存の jsdom テスト・`tests/e2e/*-real.mjs` が全て無変更で通る。`editor.ts` は 250 行以下 | G0-B(単独で先に) |
| 0-4 | `chore/ci-lint-e2e` | CI に `npm run lint` を追加。E2E 用の共通ヘルパー(`tests/e2e/lib.mjs`: ブラウザパス解決・JSON Lines ログ・スクショ)と `npm run e2e` | `.github/workflows/ci.yml`, `tests/e2e/lib.mjs`(新), `package.json` scripts | 0-1 | CI 緑。e2e スクリプトが `CHROME` / `BASE_URL` を共通で受け取る。ワークフロー変更の確認範囲は WORKFLOW.md §6 に従う。`permissions:` の拡大・シークレットの追加はしない | G0-C |
| 0-5 ✅ #20 | `refactor/split-styles` | `styles.css` を役割別に分割(REQUIREMENTS-design.md の P4 と同一)。**0-3 と同じ PR**(`refactor/split-editor`)で実施: `styles/index.css`(`@import` の順 = カスケード順)+ `base` / `toolbar` / `shell` / `canvas` / `sidebar` / `panel` / `layout` / `notices` | `src/editor/styles.css` → `src/editor/styles/*.css` | — | 見た目のピクセル差分なし(e2e のスクショ比較) | G0-C |
| 0-6 ✅ #15 | `refactor/split-render` | `render.ts` を `render/document.ts` / `render/row.ts` / `render/blocks/*.ts` に分割(出力文字列は 1 バイトも変えない) | `src/core/render.ts` → `src/core/render/*` | —(当初は 0-2 の後の予定だったが、#15 で 0-2 を待たずに実施) | サンプル + fixture の `renderHtml` 出力がスナップショットと完全一致 | G0-B と並列可(core のみ) |
| 0-7 ✅ #39 | `refactor/block-registry-internal` | ブロックごとの分岐(`BLOCK_ICON` / `BLOCK_LABEL` / panel の switch / render の switch / defaults / validate / schema / plaintext)を **内部の登録表** に集約。公開はまだしない。audit・canvas・palette は後続(ARCHITECTURE「ブロックの登録表」) | `src/core/blocks/*`(新: `registry.ts` / `types.ts` / `fields.ts` / 種類ごとの定義), `src/core/ids.ts`(新), `src/core/defaults.ts`, `src/core/validate.ts`, `src/core/schema.ts`, `src/core/render/blocks/*`, `src/core/render/plaintext.ts`, `src/editor/panel.ts` | 0-3, 0-6 | 組み込みブロックを 1 種足す手順が「定義ファイル `src/core/blocks/<type>.ts`(定義 + `<type>Schema`)1 つ + `BUILTIN_BLOCKS` に 1 行 + `BLOCK_SCHEMAS` と `BLOCK_PANELS`(`src/editor/block-panels.ts`)に 1 項目ずつ(+ `types.ts` の型と i18n の表示名)」になる。後の 2 つは忘れるとコンパイルエラー。出力は不変、renderHtml だけのバンドルは main + 3% 以内。全テスト通過 | 単独 |

```
 #8 #10 マージ
      │
      ▼
 0-1 eslint ──┬── 0-2 ts-stricter ── 0-6 split-render ──┐
              ├── 0-3 split-editor ─────────────────────┼── 0-7 block-registry-internal
              └── 0-4 ci-lint-e2e   0-5 split-styles    ┘
                   (G0-C: 0-4 と 0-5 は並列)
```

### Phase 1 — コア編集 UX

> ねらい: Gutenberg の「その場で挿入・その場で書式・構造が見える・怖くない取り消し」を、メールの行→列→ブロック構造で実現する。

| ID | PR(仮) | 目的 | 触るファイル | 依存 | 受け入れ条件 | 並列 |
| --- | --- | --- | --- | --- | --- | --- |
| 1-1 ✅ #30 | `feat/block-inserter` | ブロック間・空の列・行間にホバーで出る **`+` ボタン** と、検索付きの **挿入ポップオーバー**(ブロック / 行レイアウト / 将来のパターン タブ)。クリック追加は「選択中ブロックの直後」に入れ、追加後は **スクロールして選択** | `src/editor/inserter.ts`(新), `src/editor/canvas.ts`(`+` の差し込み), `styles/inserter.css`(新。`styles/index.css` に `@import` 1 行), i18n キー追加 | 0-3, 0-5, 0-7 | マウスだけ・キーボードだけ(`Tab`→`Enter`、矢印で候補選択、`Esc` で閉じる)の両方で 7 種のブロックと 1〜4 列の行を挿入できる。390px でも挿入位置が画面内に表示される(U1, U2)。e2e 追加 | G1-A |
| 1-2 ✅ #50 | `feat/slash-command` | テキストの **行頭(または空のブロック)で `/`** を打つと 1-1 のインサーターをキャレット位置の一覧で開き、`/ima` のように絞り込み → Enter で **空のブロックなら置き換え、文字があれば直後へ挿入**(Gutenberg と同じ。分割はしない。見出しは対象外) | `src/editor/richtext.ts`, `src/editor/inserter.ts`(API 追加のみ) | 1-1 | IME 変換中は発火しない。`/` の後に Esc で文字がそのまま残る。日本語(`/がぞう` → 画像)でも検索できる | G1-A(1-1 の後) |
| 1-3 ✅ #36 | `feat/history-labels` | undo の各ステップに **ラベル**(「ボタンを追加」「行を削除」)を付け、ツールバーの undo/redo の tooltip と **履歴ポップオーバー**(一覧からその時点へ戻る)に出す。`onChange` に加え `onHistoryChange` を追加 | `src/core/store.ts`, `src/editor/toolbar.ts`(0-3 で分離した部分), i18n | 0-3 | 100 ステップの上限・800ms の coalesce を維持。ラベルは en / ja 両方。既存 API 互換 | G1-B |
| 1-4 ✅ #27 | `feat/text-toolbar` | テキスト選択時の **浮動書式バー**(B / I / U / リンク / 文字色 / 揃え / マージタグ挿入の差し込み口)。リンクは `window.prompt` をやめ **ポップオーバー**(URL 検証メッセージ、新しいタブ、解除)。空のテキストは **プレースホルダ表示**(本文に初期文言を入れない) | `src/editor/text-toolbar.ts`(新), `src/editor/richtext.ts`, `src/editor/text-edit.ts`(テキストブロックの編集・貼り付け), `src/editor/panel.ts` の書式セクション(削除 or 縮小), 初期文言(実体は `src/i18n/{en,ja}.ts` の `defaultText`。`createBlock` が受け取る), `styles/text-toolbar.css` | 0-3, 0-5 | ツールバーはブロック外にはみ出さず、スクロールで追従。キーボード(`Ctrl+B/I/U/K`)対応。プレースホルダ文字は書き出し HTML に出ない(U3, U4) | G1-B |
| 1-5 ✅ #28 | `feat/preview-iframe` | プレビューを **書き出し HTML を iframe(`sandbox`)で表示** する方式に変更。幅プリセット(デスクトップ 600+ / タブレット / モバイル 375)、**ダーク表示シミュレーション**、プレーンテキスト表示タブ(2-3 の後)、HTML サイズ表示(102KB 警告) | `src/editor/preview.ts`(新), `src/editor/toolbar.ts`, `styles/preview.css`(新) | 0-3, 0-5 | モバイル幅で `stackOnMobile` の行が縦積みになることを iframe 内で確認できる(U6)。iframe は `sandbox` で script 不可 | G1-C |
| 1-6 ✅ #26 | `feat/list-view` | **リストビュー**(行 → 列 → ブロックのツリー)とステータスバーの **パンくず**。ツリーで選択・ドラッグ並べ替え・名前表示 | `src/editor/list-view.ts`(新), `src/editor/statusbar.ts`(新), `styles/list-view.css`(新), `editor.ts`(組み立てに数行) | 0-3, 0-5 | キーボードで WAI-ARIA tree として操作できる。キャンバスとの選択同期(U8) | G1-C |
| 1-7 ✅ #24 | `feat/clipboard-shortcuts` | ブロック / 行の **コピー&ペースト**(`Ctrl+C/V`、Design JSON 断片をクリップボードへ。別エディタ間でも可)、`Ctrl+D` 複製、`?` で **ショートカット一覧** | `src/editor/keyboard.ts`, `src/editor/shortcuts-help.ts`(新) | 0-3 | 貼り付けたブロックは ID を振り直し、`normalizeDesign` を通る(不正 JSON を拒否)。テキスト編集中は通常のコピペ | G1-A と並列可(keyboard.ts のみ) |
| 1-8 ✅ #35 | `feat/layout-touch` | 狭い画面: プロパティの **ボトムシート**、compact の **フライアウト**、**Pointer Events の DnD**(REQUIREMENTS-design O1〜O4 / P9) | `src/editor/layout.ts`, `src/editor/layout-controller.ts`, `src/editor/dnd.ts`(+ `palette.ts` の dragstart), `styles/layout.css` | 0-3, 0-5 | 390px で「追加 → 選択 → プロパティ変更」が縦スクロールなしで完結(U9)。タッチで並べ替えできる | G1-D |
| 1-9 ✅ #92 | `feat/autosave-revisions` | ホストに保存を任せる `autosave`(save / recover / discard、デバウンス・離脱時保存・離脱警告・状態表示・下書き復元バナー)と `revisions` アダプタ(list / load / save? / delete?)の版の履歴ダイアログ。SDK(iframe 中継 `revisions-proxy.ts`)・React の props も | `src/editor/revisions.ts` / `revisions-ui.ts`(新), `src/embed/revisions-proxy.ts`(新), `history.ts` / `statusbar.ts`(小) | 1-3 | アダプタ未指定なら何もしない(後方互換)。デモでは localStorage 実装 | G1-B(1-3 の後) |

```
 Phase 0 完了
   │
   ├─ G1-A: 1-1 inserter ──> 1-2 slash (1-4 のマージ後: richtext.ts)   (+ 1-7 clipboard は keyboard.ts のみで並列)
   ├─ G1-B: 1-3 history ──> 1-9 revisions      1-4 text-toolbar (別ファイル)
   ├─ G1-C: 1-5 preview-iframe   1-6 list-view
   └─ G1-D: 1-8 layout-touch
```

### Phase 2 — メールクライアントで崩れない書き出し

> ねらい: 「Outlook / Gmail / Apple Mail / ダークモードで崩れない」を **テストで保証** する。
> 現状の出力(ログ `export` 行): MSO 条件コメント **無し**、VML ボタン **無し**、`color-scheme` **無し**、`<html lang>` は常に `en`、`<img>` の幅は % のみ(Outlook はピクセルの `width` 属性が必要)。

| ID | PR(仮) | 目的 | 触るファイル | 依存 | 受け入れ条件 | 並列 |
| --- | --- | --- | --- | --- | --- | --- |
| 2-1 ✅ #15 | `test/email-golden` | 書き出しの **ゴールデンファイル** テスト(fixture デザイン → HTML)、サイズ予算(サンプル < 102KB)、HTML の構文検査 | `tests/render-golden.test.ts`(新), `tests/fixtures/*.json`(新) | 0-6 | 以降の 2-x がすべてこのテストで差分を見せる | 先頭(単独) |
| 2-2 ✅ #18 | `feat/export-outlook` | **MSO 対応**: 列を `<!--[if mso]>` のゴーストテーブルで固定幅に、ボタンを **VML `v:roundrect`**(bulletproof)、`<img width="px">` を列幅から計算、`xmlns:v/o`・`OfficeDocumentSettings`(PixelsPerInch 96)、`mso-line-height-rule` | `src/core/render/row.ts`, `render/blocks/button.ts`, `render/blocks/image.ts`, `render/mso.ts`(新), `render/document.ts`(head のみ) | 2-1 | Outlook 2016+ 相当で列が崩れない(手動確認手順を docs に)。サニタイザが MSO コメントを **書き出し側の生成物としてのみ** 出す(ユーザー入力からは引き続き除去) | G2-A |
| 2-3 ✅ #25 | `feat/export-plaintext` | `renderText(design)`: プレーンテキスト版(見出し・リンク URL・ボタン → `[ラベル](URL)` 形式) | `src/core/render/text.ts`(新), `src/index.ts`(export 1 行) | 0-6 | マルチパートメール用に十分な可読性。fixture で確認 | G2-B |
| 2-4 ✅ #29 #37 | `feat/design-audit`(コアは #29、UI は #37) | `auditDesign(design)` → `{ level, code, path, message }[]`: alt 不足・空 / `#` リンク・初期文言の残り・プリヘッダー空・102KB 超過予測・低コントラスト文字・画像幅未指定。エディタに **送信前チェック** パネル(件数バッジ、クリックで該当ブロック選択) | `src/core/audit.ts`(新), `src/editor/audit-panel.ts`(新), i18n | 0-6(UI 部分は 0-3) | コアは DOM 非依存で Node から使える。各チェックに単体テスト(U4, U12) | G2-B |
| 2-5 ✅ #19 | `feat/export-dark-mode` | `<meta name="color-scheme" content="light dark">` / `supported-color-schemes`、行・ブロック単位の **ダーク時の色**(任意)を `@media (prefers-color-scheme: dark)` と `[data-ogsc]` で出す | `src/core/render/document.ts`, `src/core/types.ts`(任意フィールド追加), `validate.ts`, `schema.ts` | 2-2(document.ts の head を共有するため後) | 既存デザインの出力はダーク指定が無ければ head 以外不変。Apple Mail / Outlook.com で確認手順 | G2-A(2-2 の後) |
| 2-6 ✅ #19 | `feat/export-options` | `exportHtml({ title, lang, dir, minify, headHtml })`、`<html lang>` をロケール / 指定値から設定、minify オプション | `src/core/render/document.ts`, `src/editor/editor.ts`(引数の受け渡し) | 2-5 | `lang` 既定はデザインの言語(未指定なら `en` のまま=互換) | G2-A(最後) |

```
 0-6 split-render ─> 2-1 golden ─┬─ G2-A: 2-2 outlook ─> 2-5 dark ─> 2-6 options   (render/document.ts を順番に)
                                  └─ G2-B: 2-3 plaintext   2-4 audit              (新規ファイルのみ → 並列)
```

### Phase 3 — プラグイン / カスタムブロック API(WordPress の `registerBlockType` + hooks 相当)

| ID | PR(仮) | 目的 | 触るファイル | 依存 | 受け入れ条件 | 並列 |
| --- | --- | --- | --- | --- | --- | --- |
| 3-1 ✅ #62(第 1 段) | `feat/register-block`(実際は `feat/custom-blocks` 第 1 段) | 0-7 の登録表を公開: `registerBlock({ type, title, icon, category, defaults, render, validate, controls, keywords, i18n })`。Design JSON を `version: 2` にし **未知のブロックを捨てずに保持**(マイグレーション `1 → 2`) | `src/core/registry.ts`, `src/core/types.ts`, `validate.ts`, `schema.ts`, `src/index.ts` | Phase 0・2-1・1-1・1-2(`+` / `/` に出すため) | カスタムブロックがパレット・`/`・`+`・書き出し・監査に自動で出る。未登録の type を読み込んでも消えない(安全なプレースホルダ表示)。`render` の戻り値もサニタイズ可能(オプション) | G3-A |
| 3-2 | `feat/property-controls` | プロパティ部品を公開: `color` / `number` / `align` / `text` / `url` / `select` / `toggle` / `image` / `padding`。`registerControl(name, factory)` で独自エディタ(Unlayer の custom property editor 相当) | `src/editor/controls/*.ts`(panel.ts から抽出), `src/editor/panel.ts` | 0-7 | 組み込みブロックのパネルもこの部品だけで組まれている | G3-A(3-1 と別ファイル) |
| 3-3 🔄 #151 | `feat/hooks` | `addFilter` / `addAction`(`@wordpress/hooks` と同じ考え方、依存なしの自作): `render.block`, `render.document`, `editor.blockAdded`, `palette.items`, `audit.checks` など。**実際(第 1 段、#151)**: ブロック定義の `derive(attrs, { key, previous })`(パネルの編集に合わせて自分の属性を埋める。同じ undo、宣言した属性のみ、例外は無視)。グローバルな `addFilter` / `addAction` は未着手 | `src/core/hooks.ts`(新), 呼び出し点(1 行ずつ) | 3-1 | フィルタの例外はエディタを落とさず `onError` へ。優先度順に実行 | G3-B |
| 3-4 | `feat/plugin-bundle` | `createEditor({ plugins: [ { name, blocks, controls, filters, messages } ] })` でまとめて登録。プラグインの i18n 辞書をマージ | `src/editor/plugins.ts`(新), `src/i18n/index.ts` | 3-1〜3-3 | サンプルプラグイン(例: 「カウントダウン画像」)を `demo/` に同梱し e2e で確認 | 単独 |
| 3-5 🔄 #121 #144 #146 | `feat/blocks-*` | 新ブロックを **公開 API で** 追加(1 ブロック = 1 PR): `social`(SNS リンク。**実際**: 既定は文字のボタン、アイコンはホストの `iconBaseUrl` のみ。ロゴは同梱しない)、`video`(**実際**: サムネイル + 再生の案内。YouTube のサムネイル URL は監査で案内し、書き出しは保存値のみ。パネルで YouTube のリンクを入れるとサムネイルを `derive` で自動入力(#151)。前のリンクの YouTube サムネイル以外は上書きしない)、`menu`(横並びリンク)、`list`(**実際**: 要件 `docs/requirements/list-block.md` から作った最初のブロック。1 項目 = 1 行の表、マークの色、項目は文字だけ)、`table`(**実際**: 要件 `docs/requirements/table-block.md` から作成。セルは文字だけ、6 列 50 行まで、列は等幅)、`columns-image-text` 等 | `src/blocks/<name>.ts`(新), `src/editor/icons.ts`(アイコン追加のみ), i18n キー | 3-1, 3-2 | ブロックごとに render の golden テスト・監査ルール・en/ja ラベル | **G3-C: ブロック同士は並列**(icons.ts と i18n は追記のみ、後発が merge) |

> **状況(第 1 段階)**: `feat/custom-blocks`(PR #62)で 3-1 の中身を **`defineBlocks` + エディタ / レンダリングごとのレジストリ**
> として実装(グローバルな `registerBlock` ではない。下の注意点 1・2・3 を反映)。宣言的なパネル部品・未知ブロックの保持・
> `version` / `migrate`・埋め込み(フレーム側登録)まで。3-2(独自部品)・3-3(フック)・3-4(まとめ登録)は未着手。
> 使い方は [PLUGINS.md](PLUGINS.md)。

#### Phase 3 の公開 API 案(下書き。0-7 の内部定義が土台)

```ts
import { registerBlock, registerControl } from 'mailcraft';

registerBlock({
  type: 'acme/countdown',            // 名前空間付き(組み込みと衝突しない)。Design JSON の version 2 で未知の type も保持
  title: { en: 'Countdown', ja: 'カウントダウン' },   // 内部定義の label(i18n キー)の公開版
  icon: '<path d="…"/>',             // 24x24 のストロークアイコン(SVG の中身)。組み込みアイコン名も可
  category: 'content', keywords: ['timer', 'タイマー'],
  defaults: { until: '', color: '#111111', fontSize: 28 },          // create() の公開版(id / type / padding は共通)
  attributes: {                      // normalize と schema を 1 つの宣言から作る(内部の fieldReader / SchemaParts を利用)
    until: { type: 'string' }, color: { type: 'color' }, fontSize: { type: 'number', range: [10, 64] },
  },
  render: (b, ctx) => `<img src="https://img.example/countdown?until=${ctx.esc(encodeURIComponent(b.until))}" alt="">`, // URL の値は encodeURIComponent してから属性エスケープ。戻り値は既定でサニタイズ(html プロファイル)
  plainText: (b, env) => env.line(`Ends ${b.until}`),
  panel: [{ id: 'content', title: { en: 'Content', ja: '内容' }, fields: [{ kind: 'text', key: 'until', label: { en: 'Ends at', ja: '終了日時' } }] }],
  audit: (b, report) => { if (!b.until) report('text-empty'); },   // 3-3 の audit.checks フックと同じ形
});

registerControl('acme/date', (ctx, value, onChange) => /* HTMLElement */);   // panel の fields に { kind: 'acme/date' } で使う
```

- 内部定義との差分: 表示名 / ラベルは i18n キーの代わりにロケール別の文字列も受け付ける(`{ en, ja }`)。**ロケールの選び方**: エディタのロケールに完全一致(`pt-BR`)→ 言語部分(`pt`)→ `en` → 最初に書かれたロケール、の順に探す。どれも無ければ `type` を表示する。`normalize` / `schema` は `attributes` から生成(手書きも可)。`render` の戻り値は信頼しない(既定でサニタイズ)。
- **PR #39 レビューで挙がった設計上の注意点**(3-1〜3-4 で必ず扱う):
  1. **派生 export は関数 / getter にする**: いまの `designJsonSchema` / `BLOCK_TYPES` / `BLOCK_ICON` / `BLOCK_LABEL` は読み込み時に作る値なので、実行時の `registerBlock` を反映できない。`getDesignJsonSchema()` / `getBlockTypes()` などに置き換える(旧名は組み込みだけの値として非推奨で残す)。
  2. **信頼はホストが与える**: ブロック自身が `trusted: true` を宣言して素通しにする形にはしない。素通しを許すかは、ホストが `createEditor` / `renderHtml` のオプション(例: `trustedBlocks: ['acme/countdown']`)で決める。
  3. **安全な部品を渡す**: MSO 条件コメント・VML ボタン・ダーク用クラス(`classAttr` / `dark.add`)・`esc` / `safeUrl` を `ctx` 経由で提供し、プラグインに生の `<!--[if mso]>` を書かせない(サニタイザは引き続きユーザー入力の MSO コメントを除去する)。
  4. **SVG アイコン**: 文字列の SVG は許可リストで検証する(`path` / `circle` / `rect` などと幾何属性だけ。`<script>`・イベント属性・外部参照は不可)。組み込みアイコン名も指定できる。
  5. **登録表はエディタごとにする**: 1 ページに複数のエディタがある場合や iframe 分離、マルチテナントで混ざらないよう、グローバルの単一の表ではなく `createEditor({ blocks })` / `renderHtml(d, { blocks })` に渡す形を基本にする(組み込みは共有の既定値)。
  6. **未知の type は捨てずに保持する**: 読み込んで保存し直しても消えないこと(往復で同じ JSON)。キャンバスには安全なプレースホルダを出し、書き出しでは出力しないか、ホストの選択に従う。
  7. **ブロックごとの `version` と `migrate`**: 属性を変えたときに旧データを移行できるようにする(Design JSON 全体の `version: 2` とは別)。
  8. **`registerControl` の作法**: 破棄時のクリーンアップ(返り値の `destroy`)、ラベルと `aria-*` を必須に、文言は i18n 辞書から。
- 未決: 名前空間の規則、`version: 2` へのマイグレーション、未登録 type のプレースホルダ表示、プラグイン同士の type 衝突時の扱い(後勝ち / エラー)。

### Phase 4 — テーマ・パターン・テンプレート(theme.json / Patterns / テンプレートギャラリー)

| ID | PR(仮) | 目的 | 触るファイル | 依存 | 受け入れ条件 | 並列 |
| --- | --- | --- | --- | --- | --- | --- |
| 4-1 ✅ #93 | `feat/global-styles` | Design JSON に `styles`(WordPress の `theme.json` 相当): ブランド色パレット、見出し / 本文 / ボタンの既定スタイル、フォント(Web フォント + フォールバック)。新規ブロックはこれを使い、色ピッカーにスウォッチ表示 | `src/core/types.ts`(`styles` 追加), `validate.ts`, `schema.ts`, `src/core/defaults.ts`, `src/editor/controls/color.ts` | 3-2 | `styles` を変えると「既定値のままの」ブロックが一括で追従(上書き済みは維持)(U5, U13, U14) | G4-A |
| 4-2 ✅ #76 #81 | `feat/patterns` | **パターン**(複数行の部品。非同期 = 挿入後は独立)。`registerPattern({ name, title, category, design })`、挿入ポップオーバーに「パターン」タブ、選択中の行を「パターンとして保存」→ ホストの `patterns` アダプタへ | `src/core/patterns.ts`(新), `src/editor/inserter.ts`(タブ追加) | 1-1, 3-1 | ID は挿入時に振り直す。ホスト未設定なら組み込みパターンのみ。2026-12-10: まずユーザーの保存セクション(`sections: SectionsAdapter`、パレット / インサーター / スラッシュ、iframe 中継)を `feat/saved-sections` で実装。組み込みパターン(`registerPattern`)は後続。第 2 段 `feat/builtin-patterns`: `registerPattern` のグローバル登録ではなく `EditorOptions.patterns`(エディタごとの配列、`defineBlocks` と同じ考え方)にし、`mailcraft/templates` にスターターパターン 8 種(en / ja、監査・ダーク・コントラストをテスト、ゴールデン)を同梱。インサーターの「パターン」タブとスラッシュに「マイセクション」と並べて表示。埋め込み SDK / React も対応 | G4-B |
| 4-3 | `feat/synced-blocks` | **同期パターン**(旧 reusable block): フッターなどを 1 か所で更新すると全メールに反映。`{ type: 'ref', refId }` + ホストの取得アダプタ。書き出し時に展開 | `src/core/types.ts`(ref 追加), `render/`(展開), `src/editor/canvas.ts`(ロック表示) | 4-2 | 循環参照・取得失敗時の表示。編集は「同期を解除して編集」か「元を編集」の 2 択 | G4-B(4-2 の後) |
| 4-4 ✅ #57 | `feat/template-gallery` | テンプレートギャラリーのモーダル(カテゴリ・検索・プレビュー)。`templates` アダプタ(ホスト提供)+ 組み込みテンプレート数点 | `src/editor/gallery.ts`(新), `styles/gallery.css`, `demo/` | 1-5(プレビュー部品を再利用) | 空キャンバスから「テンプレートから始める」へ導線(U10)。組み込みテンプレートは PR #34 で同梱(`mailcraft/templates`、8 種)。2026-12-10: オーナーから判断を委ねられたオーケストレーターが、スターターテンプレートの採用とサンプルの差し替えを決定(PR #34)。サンプルの差し替えは独立したコミットなので、revert で戻せる。このタスクではギャラリー UI と空キャンバスの導線を作る | G4-C |
| 4-5 ✅ #141 | `feat/style-variations` | `styles` のプリセット切り替え(WordPress のスタイルバリエーション)。**実際**: `EditorOptions.styleVariations`(`{ id, title, styles }`、`normalizeStyleVariations` で検証)を「スタイル」の先頭にボタンで表示。クリックで `body.styles` を置き換え、`restyleDesign` で既存ブロックへ適用(コントラストが悪化するブロックは元の色)。組み込み 6 種 `starterStyleVariations`(`mailcraft/templates`、AA をテストで確認)。SDK / React も | `src/core/style-variations.ts`(新), `src/editor/style-variations.ts`(新), `src/templates/style-variations.ts`(新), `panel.ts`(1 行) | 4-1 | 切替は 1 回の undo で戻せる | G4-A(4-1 の後) |
| 4-6 ✅ #137 #143 | `feat/content-locking` | ブロック / 行の **ロック**(移動不可・削除不可・内容のみ編集可。Gutenberg の `templateLock` 相当)。テンプレート作成者と利用者の役割分担 | `src/core/types.ts`(`lock` 追加), `src/editor/keyboard.ts`, `dnd.ts`, `canvas.ts`(ロック表示) | 3-1 | ロック中の操作は UI・キーボード・API すべてで拒否され、理由が aria-live で通知される | G4-C |

### Phase 5 — メディアライブラリ(S3)

要件は [`docs/requirements/image-storage.md`](requirements/image-storage.md)(v4)。PR の切り方は実装に合わせて 5-1 と 5-3 を 1 本にまとめました。

| ID | PR(仮) | 触るファイル | 依存 | 並列 |
| --- | --- | --- | --- | --- |
| 5-1 ✅ #64(第 1 段)#82(第 2 段) | `feat/media-library`(`MediaAdapter` / `media` + ダイアログ + iframe 中継 + S3 例。5-3 の UI も含む。名前は要件書 v4 で `MediaAdapter` に決定)。**第 2 段**: `assetId`(`src/core/types.ts` の任意項目)・HTTP クライアント `createHttpMediaAdapter`・`onSelectImage`・#69 | 第 1 段: `src/editor/media*.ts`, `src/embed/media-proxy.ts`, `src/editor/image-upload.ts`。第 2 段: `src/core/types.ts` ほか | #9 #10 #27(1-4)マージ済み。第 2 段は types.ts の直列(波 7)に入る | G5-A |
| 5-2 ✅ #86 | `feat/media-server` | `server/` のみ(参考サーバー + MinIO compose + 適合スイート)+ ルートの `tests/server-package.test.ts`(CI で server のテストを走らせる) | なし | **G5-A と並列(server/ のみ)** |
| 5-3 ✅ #64 | (5-1 第 1 段に統合)`src/editor/media-library.ts`, i18n, `demo/` | 5-1 | — |
| 5-4 | `chore/minio-e2e` | `.github/workflows/*`(非必須ジョブ、オーナー承認済み。権限・シークレットは追加しない) | 5-2 | 単独(波 7b) |
| 5-5 ✅ #101 | `feat/image-edit` | 切り抜き(自由 / 1:1 / 16:9 / 4:3 / 3:2)・90° 回転・注目点・表示幅と 2 倍画素・JPEG / PNG(WebP は opt-in)。canvas で処理し、アップロード経路(`media` → `imageUploader` → data URL)で新しい画像として保存。EXIF の向き、`maxImageBytes`、キーボード / タッチ、1 回の undo | 5-3 | 単独 |

### Phase 6 — マージタグ・表示条件・特殊リンク

| ID | PR(仮) | 目的 | 触るファイル | 依存 | 受け入れ条件 | 並列 |
| --- | --- | --- | --- | --- | --- | --- |
| 6-1 ✅ #68 #89 | `feat/merge-tags-ui` | `mergeTags`(入れ子・サンプル値付き)オプション。書式バーの挿入メニュー、キャンバスでは **チップ表示**、プレビューではサンプル値で置換。出力構文は設定可能(`{{name}}` / `*|FNAME|*` / Liquid) | `src/core/merge-tags.ts`(新), `src/editor/text-toolbar.ts`(メニュー追加), `sanitize-html.ts`(チップの保存形式を allow-list) | 1-4 | ボタンのラベル・リンク URL・件名/プリヘッダーにも挿入できる。`*|UNSUB|*` 形式が URL として通る設定 | G6-A |
| 6-2 ✅ #125 | `feat/special-links` | 配信停止・ブラウザで表示などの **特殊リンク** をリンクポップオーバーの候補に出す(ホスト定義)。**実際**: `EditorOptions.specialLinks`(`{ label, url, required?, unsubscribe? }`、URL は差し込みタグのままで `safeUrl` を通るもののみ)。リンクポップオーバーとパネルのリンク欄に候補ボタン、`required` は監査 `link-required-missing`、`unsubscribe` は配信停止リンクとして数える。SDK / React も | `src/core/special-links.ts`(新), `src/editor/special-links.ts`(新), `text-toolbar.ts`(ポップオーバーに 1 行), `panel.ts`, `audit.ts` | 1-4 | 未定義なら表示しない | G6-A(6-1 と別ファイル) |
| 6-3 ✅ #130 | `feat/display-conditions` | 行に **表示条件**(`{ label, before, after }` = 例 `{% if vip %}` / `{% endif %}`)。ホストが条件一覧を提供。キャンバスにバッジ、プレビューで ON/OFF | `src/core/types.ts`(`row.condition`), `render/row.ts`, `validate.ts`, `src/editor/controls/condition.ts`(新) | 3-2 | 条件文字列は **ホスト提供のものだけ** を出力(エディタ利用者が任意の文字列を書けない設定が既定) | G6-B |
| 6-4 ✅ #99 | `feat/send-test`(当初案 `feat/send-test-hook`) | ツールバーに「テスト送信」: `sendTest.send({ to, subject, html, text, sampleData, idempotencyKey })` をホストが実装。**実際**: 宛先のチェック(許可ドメイン・件数)、サンプル値への置換(切替可)、監査はエラー時だけ確認、10 秒のクールダウン、宛先はメモリだけ(覚えるのはホストのフック)、iframe ではホスト側で再チェック | `src/editor/send-test.ts` / `send-test-ui.ts`(新), `src/embed/send-test-proxy.ts`(新), `src/editor/toolbar.ts` | 2-3 | 未指定ならボタンを出さない | G6-B |
| 6-5 | `feat/dynamic-loops` | 繰り返し(商品リスト等)。行に `repeat: { source, alias }` → Liquid/Handlebars の for を出力 | 6-3 と同じ | 6-3 | 将来(必要性をオーナー確認) | 単独 |

### Phase 7 — React ラッパー / AI(MCP)API

| ID | PR(仮) | 目的 | 触るファイル | 依存 | 受け入れ条件 | 並列 |
| --- | --- | --- | --- | --- | --- | --- |
| 7-0 ✅ #16 #21 | `feat/embed-sdk` | Unlayer 互換の初期化 API(`init` 相当)、iframe 埋め込み、postMessage ブリッジ(`loadDesign` / `exportHtml` / イベント) | SDK の新規ファイル(詳細は当該 PR) | — | 当該 PR の受け入れ条件に従う。7-1 はこの SDK の上に乗せる | 単独 |
| 7-1 ✅ #66 #78 | `feat/react-wrapper` | `mailcraft/react`: `<MailcraftEditor ref onReady onChange design … />`。React は **peerDependency**(コアは依存 0 のまま) | `packages/react/*`(新) または `src/react/*` + 別エントリ, `vite.config.ts`, `package.json` exports | 3-4, 7-0 | StrictMode の二重マウントで二重生成しない。SSR で import しても落ちない | G7-A |
| 7-2 ✅ | `feat/headless-core` | `mailcraft/core`(DOM 不要: `renderHtml` / `renderPlainText` / `validateDesign` / `auditDesign` / `defineBlocks` / `getBlockList`)を別エントリで。要件は [headless-core.md](requirements/headless-core.md) | `package.json` exports, `vite.config.ts` | 2-4 | Node 単体で import でき、`document` を参照しない(テストで保証) | G7-A(7-1 と exports を共有するので順番) |
| 7-3 | `feat/mcp-server` | MCP サーバー(`tools/mcp/`): `create_design` / `add_block` / `update_block` / `render_html` / `audit_design` / `list_blocks`。`designJsonSchema` と `docs/for-ai.md` を流用 | `tools/mcp/*`(新) | 7-2 | Claude 等から「ニュースレターを作って」→ 監査 0 エラーの HTML まで到達。サーバーはキー等を持たない | G7-B |
| 7-4 | `feat/ai-hooks` | エディタ内 AI は **ホスト提供のコールバック** で: `ai: { rewrite(text, tone), altText(imageUrl), generateSection(prompt) }`。ベンダー非依存 | `src/editor/ai.ts`(新), `text-toolbar.ts`(メニュー追加) | 1-4 | 未指定なら UI を出さない。生成結果は必ず `normalizeDesign` / サニタイザを通る | G7-B |
| 7-5 | (将来)`feat/collab` | コメント・共同編集(CRDT)・権限ロール | 別途設計 | — | 別ロードマップ | — |

---

## 6. 並列化の早見表

「同時に別々のエージェントに渡してよい組」を、触るファイルで整理したものです(✅ = 同時に進めてよい、⚠️ = 順番に、— = 同じ項目)。

### 6.1 Phase 0〜2(直近)

| | 0-3 split-editor | 0-5 split-styles | 0-6 split-render | 1-1 inserter | 1-3 history | 1-4 text-toolbar | 1-5 preview | 1-6 list-view | 1-8 layout-touch | 2-2 outlook | 2-3 plaintext | 2-4 audit |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **0-3** | — | ✅ | ✅ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ✅ | ✅ | ⚠️(UI 部) |
| **1-1** | | | | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **1-2** | | | | ⚠️ 1-1 に依存 | ✅ | ⚠️ `richtext.ts` を共有 → 1-4 の後 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **1-4** | | | | | ✅ | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **1-3** | | | | | — | ✅ | ⚠️ `toolbar.ts` を共有 → 後発が origin/main を merge(実際は #36 → #28 の順でマージ済み) | ✅ | ✅ | ✅ | ✅ | ✅ |
| **2-2** | | | | | | | | | | — | ✅ | ✅ |

### 6.2 推奨する同時実行の組(エージェント 3〜4 体の想定)

```
 波 1 (Phase 0): [0-1 eslint] → 並列 { 0-2 ts-stricter , 0-3 split-editor , 0-5 split-styles }
 波 2          : 並列 { 0-4 ci-lint-e2e , 0-6 split-render } → 0-7 block-registry-internal
 ※ 波 1〜5b は完了(0-1 / 0-2 / 0-4 / 1-9 を除く)。Phase 2 グループ A(0-6 → 2-1 → 2-2 → 2-5 → 2-6)も完了
 波 3 (P1+P2)  : 並列 { 1-1 inserter , 1-3 history , 2-1 golden } → 1-5 preview(1-3 と `toolbar.ts` を共有するため後発)
 波 4          : 並列 { 1-4 text-toolbar , 1-6 list-view , 2-2 outlook , 2-3 plaintext }
 波 5          : 並列 { 1-2 slash (1-4 の後: richtext.ts) , 1-7 clipboard , 1-8 layout-touch , 1-9 revisions , 2-4 audit , 2-5 dark }
 波 5b         : 2-6 export-options (2-5 の後: render/document.ts)
 波 6 (P3)     : 3-1 register-block ‖ 3-2 controls → 3-3 hooks → 3-4 plugins → 並列 { 3-5 blocks-* … }
 波 7 (P4-6)   : 並列 { 4-2 patterns , 4-4 gallery , 4-5 style-variations , 5-2 server , 6-1 merge-tags , 6-2 special-links , 6-4 send-test }
               + 直列(src/core/types.ts を触る): 4-1 global-styles → 4-3 synced → 4-6 locking → 5-1 第 2 段 (assetId) → 6-3 conditions
               ※「並列」は同じ波の中でファイルが重ならないという意味で、各項目の **依存欄は引き続き守る**
                 (例: 4-5 は 4-1 の後、4-3 は 4-2 の後、6-2 は 1-4 の後)
 波 7b         : 5-4 minio-e2e (5-2 の後。ワークフローを触るのはこの 1 本だけ)
                 (順番は入れ替えてよいが、同時に 2 本を開かない。前の PR のマージ後に origin/main を merge してから着手)
 波 8 (P7)     : 7-1 react → 7-2 headless ‖ 7-3 mcp ‖ 7-4 ai-hooks
```

**衝突しやすいファイルのルール**

| ファイル | ルール |
| --- | --- |
| `src/index.ts` | export の **追加 1 行のみ**。並べ替え・整形をしない |
| `src/i18n/{en,ja}.ts` | キーは **末尾に追記**、既存キーの変更は専用 PR で。en / ja を同じ PR で揃える |
| `src/editor/icons.ts` | アイコン追加は末尾に追記のみ |
| `src/core/types.ts` / `validate.ts` / `schema.ts` | フィールド追加は **任意項目** で。同時に 2 つの PR で触らない(Phase 4・6 は順番に) |
| `README.md` / `docs/ARCHITECTURE.md` | 自分の節だけ編集。目次の並べ替えをしない |
| `.github/workflows/*` | 確認範囲は WORKFLOW.md §6 に従う。`permissions:` の拡大・シークレットの追加はしない。同時に 2 本の PR で同じワークフローを触らない |

---

## 7. オーナー判断が必要な論点

| # | 論点 | 選択肢 | 推奨 🟡 |
| --- | --- | --- | --- |
| R1 | Lint ツール | ESLint + typescript-eslint / Biome | ESLint(type-aware ルールが豊富、エコシステム) |
| R2 | Design JSON `version: 2` の導入時期 | Phase 3 で / Phase 0 で先に | Phase 3(未知ブロック保持と同時) |
| R3 | パッケージ構成 | 単一パッケージ + サブパス exports / monorepo(`packages/*`) | 当面は単一 + サブパス。React 導入時に再判断 |
| R4 | マージタグの既定構文 | `{{ }}`(Handlebars) / Liquid / 指定必須 | 指定必須(既定は `{{ }}`) |
| R5 | 表示条件の自由入力 | ホスト提供のみ / 利用者が自由に書ける(オプション) | ホスト提供のみが既定 |
| R6 | 組み込みテンプレートの数・内容 | #3「後回し」を維持 / Phase 4 で数点 | Phase 4-4 で 3〜5 点(要オーナー承認) |
| R7 | AI の位置づけ | エディタ内 UI(コールバック) / MCP のみ / 両方 | 両方。ただし API キーはエディタに持たせない |
| R8 | 共同編集・コメント | ロードマップに入れる / 別プロジェクト | 別ロードマップ(Phase 8 以降) |
| R9 | Unlayer の design JSON の **インポーター** | 作る / 作らない | 作る(移行の障壁を下げる)。ただしコード・スキーマの流用はせず、公開されている JSON 形状の変換のみ。ライセンス確認の上で |

---

## 8. 参考リンク

### Unlayer(2026-12 時点に確認)

| # | 内容 | URL |
| --- | --- | --- |
| U1 | インストール・表示モード(email / web / document / popup) | https://docs.unlayer.com/builder/installation |
| U2 | 組み込みツール一覧(15 種) | https://docs.unlayer.com/builder/tools/built-in |
| U3 | エディタの挙動(レスポンシブ設定、空デザイン、削除確認) | https://docs.unlayer.com/builder/editor-behavior |
| U4 | 全文(フォント、`textDirection`、イベントなど) | https://docs.unlayer.com/llms-full.txt |
| U5 | カスタムツール / プロパティエディタ | https://docs.unlayer.com/builder/tools/custom , https://docs.unlayer.com/builder/tools/custom/property-editors |
| U6 | パネルの配置 | https://docs.unlayer.com/builder/appearance/layout |
| U7 | HTML 書き出し | https://docs.unlayer.com/builder/export-html |
| U8 | プレーンテキスト書き出し | https://docs.unlayer.com/llms-full.txt |
| U9 | マージタグ | https://docs.unlayer.com/builder/dynamic-content/merge-tags |
| U10 | 表示条件 | https://docs.unlayer.com/builder/dynamic-content/display-conditions |
| U11 | デザインタグ | https://docs.unlayer.com/builder/dynamic-content/design-tags |
| U12 | 特殊リンク / リンク種別 | https://docs.unlayer.com/builder/link-management/special-links , https://docs.unlayer.com/builder/link-management/link-types |
| U13 | 画像・PDF・ZIP 書き出し | https://docs.unlayer.com/builder/export-designs |
| U14 | undo / redo | https://docs.unlayer.com/builder/editor-behavior/undo-redo |
| U15 | カスタムブロック / 保存ブロック / 同期ブロック | https://docs.unlayer.com/builder/blocks/custom |
| U16 | テンプレート | https://docs.unlayer.com/builder/templates |
| U17 | コンテンツ監査 | https://docs.unlayer.com/builder/content-settings/content-audit |
| U18 | 権限・ロック | https://docs.unlayer.com/builder/templates/permissions |
| U19 | コラボレーション(コメント) | https://docs.unlayer.com/builder/collaboration |
| U20 | 画像アップロードのコールバック | https://docs.unlayer.com/builder/file-storage/custom |
| U21 | 独自の画像ライブラリ(`selectImage`) | https://docs.unlayer.com/builder/images/custom-image-library |
| U22 | 画像機能(ストック、画像エディタ、File Manager) | https://docs.unlayer.com/builder/images |
| U23 | プレビュー | https://docs.unlayer.com/builder/editor-behavior/preview-designs |
| U24 | メール送信(サーバー) | https://docs.unlayer.com/server/email-sending |
| U25 | カスタム CSS / JS | https://docs.unlayer.com/builder/appearance/custom-js-css |
| U26 | テーマ | https://docs.unlayer.com/builder/appearance/themes |
| U27 | 多言語 | https://docs.unlayer.com/builder/localization |
| U28 | ロード / セーブ | https://docs.unlayer.com/builder/load-and-save-designs |
| U29 | React ラッパー(MIT)/ Vue / Angular | https://github.com/unlayer/react-email-editor , https://docs.unlayer.com/builder/vue-component , https://docs.unlayer.com/builder/angular-component |
| U30 | 料金プラン | https://unlayer.com/pricing |
| U31 | AI Assistant / Agents / MCP | https://docs.unlayer.com/ai/assistant , https://docs.unlayer.com/ai/agents , https://docs.unlayer.com/ai/mcp |

> 注: Unlayer のドキュメントにキーボードショートカット・アクセシビリティ適合・ダークモードのプレビューの記載は見つかりませんでした(記載が無いだけで機能が無いとは限りません)。

### WordPress / Gutenberg

| # | 内容 | URL |
| --- | --- | --- |
| W1 | ブロックエディタ全体(Inserter、Document Overview、Command Palette、Notes) | https://wordpress.org/documentation/article/wordpress-block-editor/ |
| W2 | ブロックの追加(`/` の挙動はページ本文で要再確認) | https://wordpress.org/documentation/article/adding-a-new-block/ |
| W3 | List View | https://wordpress.org/documentation/article/list-view/ |
| W4 | キーボードショートカット | https://wordpress.org/documentation/article/keyboard-shortcuts-block-editor/ |
| W5 | ブロックの登録 / `block.json` | https://developer.wordpress.org/block-editor/reference-guides/block-api/block-registration/ , https://developer.wordpress.org/block-editor/reference-guides/block-api/block-metadata/ |
| W6 | Block Supports / Variations / Styles / Transforms | https://developer.wordpress.org/block-editor/reference-guides/block-api/block-supports/ , https://developer.wordpress.org/block-editor/reference-guides/block-api/block-variations/ , https://developer.wordpress.org/block-editor/reference-guides/block-api/block-styles/ , https://developer.wordpress.org/block-editor/reference-guides/block-api/block-transforms/ |
| W7 | パターン(同期 / 非同期)・テンプレートパーツ | https://wordpress.org/documentation/article/comparing-patterns-template-parts-and-reusable-blocks/ |
| W8 | フィルタとフック / SlotFill | https://developer.wordpress.org/block-editor/how-to-guides/curating-the-editor-experience/filters-and-hooks/ , https://developer.wordpress.org/block-editor/reference-guides/slotfills/ |
| W9 | `theme.json`(グローバル設定とスタイル) | https://developer.wordpress.org/block-editor/how-to-guides/themes/global-settings-and-styles/ |
| W10 | スタイルバリエーション | https://developer.wordpress.org/themes/features/block-style-variations/ |
| W11 | ブロックのロック(`templateLock` / `lock`) | https://developer.wordpress.org/block-editor/how-to-guides/curating-the-editor-experience/block-locking/ |
| W12 | リビジョン | https://wordpress.org/documentation/article/revisions/ |
| W13 | Inserter のメディアカテゴリ / Openverse | https://make.wordpress.org/core/2023/10/16/new-registerinsertermediacategory-api/ |
| W14 | i18n(`@wordpress/i18n`) | https://developer.wordpress.org/block-editor/reference-guides/packages/packages-i18n/ |
| W15 | アクセシビリティ ハンドブック | https://make.wordpress.org/accessibility/handbook/ |

### メールクライアントの互換性

| # | 内容 | URL |
| --- | --- | --- |
| E1 | `color-scheme` meta の対応状況 | https://caniemail.com/features/html-meta-color-scheme/ |
| E2 | `<style>` 要素の対応状況 | https://www.caniemail.com/features/html-style/ |
| E3 | Bulletproof ボタン(VML `v:roundrect`) | https://www.litmus.com/blog/a-guide-to-bulletproof-buttons-in-email-design |
| E4 | Outlook 条件付き CSS | https://email.designsystem.nsw.gov.au/development/outlook-conditional-css |
| E5 | Gmail のクリッピング(約 102KB) | https://www.emailonacid.com/blog/article/email-development/gmail-email-clipping/ |
| E6 | ダークモードと画像 | https://www.litmus.com/blog/optimize-imagery-for-dark-mode |
| E7 | Gmail が対応する CSS | https://developers.google.com/workspace/gmail/design/css |

---

## 変更履歴

| 日付 | 内容 |
| --- | --- |
| 2026-12-10 | 初版(機能ギャップ表、UX 監査、Phase 0〜7 の作業項目) |
| 2026-12-10 | #13 レビュー対応: 進捗状況(Phase 2 グループ A・埋め込み SDK が着手中)を追加、波とファイル所有の矛盾(1-2/1-4 の `richtext.ts`、Phase 4〜6 の `types.ts`)を解消、§6.1 の表を修正、0-3 に `toolbar.ts`、1-4 の初期文言の場所、3-1 の依存、2-6 の波、ワークフロー変更の確認範囲の参照先(WORKFLOW.md §6)、監査スクリプトのブラウザパス・ログのキー名、画像 06 を追加 |
| 2026-12-10 | 0-3 / 0-5 を `refactor/split-editor` 1 本で実施。分割後の実ファイル名(`selection.ts` → `actions.ts`、`chrome.ts` / `palette.ts` / `text-edit.ts` などを追加)に §4.1・0-3・0-5・1-1・1-4・1-5・1-6・1-8 の所有範囲を合わせた |
| 2026-12-10 | 0-7 を実施: 実際のファイル構成(`src/core/blocks/*`)に合わせて行を更新し、Phase 3 に公開 API 案(下書き)を追加 |
| 2026-12-10 | #17 対応と進捗の更新: 進捗表をマージ済み(#15〜#64)(#67 まで、#57 を含む)、レビュー中(#53 #62 #66 #68)の実態に合わせ、各 Phase の表に ✅ / 🔄 と PR 番号を付けた。0-2 と `render*` の所有(グループ A 完了で解消)、0-6 の依存、1-3 × 1-5 の `toolbar.ts`(§6.1 と波 3)、5-4 を `chore/minio-e2e` にして波 7b に配置、波 7 の依存の注記、§4.1 の図に後から増えたモジュール、5-1 の依存表記と第 2 段の範囲 |
| 2026-12-10 | #57(4-4 テンプレートギャラリー)のマージを反映: 進捗表の Phase 4 行・差分表のテンプレート行・4-4 行を ✅ にし、レビュー中の一覧から外した |
| 2026-12-10 | 4-2 の第 1 段(保存セクション)を `feat/saved-sections` で実装: 差分表の保存ブロック行を 🟨 に、4-2 行に経緯を追記 |
| 2026-12-10 | #53 / #66 / #73 のマージを反映: 進捗表(Phase 1・Phase 7・規約文書)と差分表の React 行・7-1 行を ✅ にし、レビュー中の一覧を #62 #68 #76 #78 に更新 |
| 2026-12-11 | 4-2 の第 2 段(組み込みパターン)を `feat/builtin-patterns` で実装: 4-2 行に経緯を追記、差分表の保存ブロック行に組み込みパターンを追記 |
| 2026-12-11 | 6-4(テスト送信)を `feat/send-test` で実装: 6-4 行に実際の仕様を、差分表のテスト送信行を 🟨 に |
| 2026-12-13 | 進捗の更新(#80〜#149): 進捗表を 12-13 時点に、各 Phase の表に ✅ / 🔄 と PR 番号を、差分表(コマンドパレット・履歴・ロック・ブロックの種類・画像エディタ・差し込みタグ・表示条件・特殊リンク・テスト送信・カスタムブロック・グローバルスタイル・メディアライブラリ)を実態に合わせた |
| 2026-12-13 | 3-3 の第 1 段(ブロックの `derive`)を `feat/hooks` で実装: 進捗表の Phase 3、3-3 行(🔄)、3-5 行(動画の後続を完了)を更新 |
