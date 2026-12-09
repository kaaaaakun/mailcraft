# デザイン要件(オーナー決定と推奨案の記録)

この文書は、GitHub Issue **#1〜#6**(label: `design` / `discussion`)で議論したデザイン方針を 1 か所にまとめたものです。
**オーナーが決めたこと** と **まだ推奨案の段階のこと** を分けて書いています。実装する人は、この文書で
「作ってよいもの」と「オーナーの判断を待つもの」を見分けてください(WORKFLOW.md §7)。

## 決定の状態(この文書で最も大事な区分)

| 記号 | 意味 | 実装してよいか |
| --- | --- | --- |
| ✅ オーナー決定済み | オーナーが Issue 上で決めた。根拠の Issue コメント(またはチェック)へのリンクを付ける | よい |
| 🟡 推奨(オーナー未承認) | Issue 本文の「推薦」や PR の提案。オーナーはまだ承認していない | **しない**(experimental として PR を出すのは可。マージ前にオーナー確認) |
| ❓ 未決 | 推奨案もまだ固まっていない、またはオーナーの判断と食い違う可能性がある | **しない** |

### オーナーの実際の回答(2026-12-10 時点で確認)

| Issue | オーナーの回答 | リンク |
| --- | --- | --- |
| #1 全体の方向性 | 「左はA、右はC,ただし、色に関しては、ブランドカラーとかもあるので、引数で渡して、Bみたいな感じがいいなと。」 | [コメント](https://github.com/kaaaaakun/mailcraft/issues/1#issuecomment-6602891421) |
| #2 AI 感の 8 項目 | コメントは無し。Issue 本文のチェックリストで **項目 1・3・4・5・6・7・8 にチェック**、**項目 2 は未チェック**(2026-11-03 12:11 UTC にオーナーが本文を編集) | [Issue 本文](https://github.com/kaaaaakun/mailcraft/issues/2) |
| #3 サンプルメール | 「全部後回し」 | [コメント](https://github.com/kaaaaakun/mailcraft/issues/3#issuecomment-6603481509) |
| #4 配色とテーマ API | 「これは、実装も含めて悩みたいです。」(質問 1〜6 には未回答) | [コメント](https://github.com/kaaaaakun/mailcraft/issues/4#issuecomment-6603513164) |
| #5 レスポンシブ | 8b8df87 の実装報告に対し「ok良さおう。」(原文ママ) | [コメント](https://github.com/kaaaaakun/mailcraft/issues/5#issuecomment-6603524169) |
| #6 アイコンとパレット | 「この辺りは、別のissueを参照して。」(論点 1〜6 には未回答) | [コメント](https://github.com/kaaaaakun/mailcraft/issues/6#issuecomment-6603551714) |

- 「推薦案をすべて採用」という回答は、どの Issue にもありません。#4・#6 の推薦案はすべて 🟡 です。
- #6 の「別の issue を参照」は、#1・#2 で決まったこと(左 = A、見出しでグループ化、アイコン、ショートカット表示)がパレットにも当てはまる、という意味に読めます。その範囲だけ ✅ とし、#6 独自の推薦は 🟡 にしています。
- 各項目の `[#N]` は根拠の Issue、`[#2-7]` は Issue #2 の項目 7 を指します。**✅ の行だけがオーナー決定の出典** で、🟡 / ❓ の行の出典は「推奨案が書かれている場所」です。
- この文書は **要件の記録のみ** です。多くはまだ実装されていません(各項目の「実装」列を参照)。
- モック画像と HTML は `docs/design-proposals/` にあります。モックは「見た目の議論用」で、実装の仕様ではありません。

> 用語メモ(初めての人向け)
> - **パレット**: 画面左の「ブロックを追加する道具箱」。
> - **プロパティパネル**: 画面右の「選択中のものを編集する欄」。
> - **トークン**: 色や余白に付けた「意味のある名前」(例: `danger` = 危険操作の色)。値を差し替えるだけで見た目全体を変えられる。
> - **プリセット**: トークンの値をまとめた「配色セット」(例: `neutral`)。

---

## 0. 全体像

```
 ┌──────────────────────────── エディタ本体 (UI クロム) ────────────────────────────┐
 │ ツールバー: ツール操作のみ (デモ用の切替は置かない)                 ✅ [#2-7]     │
 ├────────────────┬─────────────────────────────────────────┬───────────────────────┤
 │ 左: パレット   │ キャンバス                              │ 右: プロパティ        │
 │ = A (Dense)    │ ┌─────────────────────────────┐         │ = C (Classic)         │
 │    ✅ [#1]     │ │ メール本体                  │         │    ✅ [#1]            │
 │                │ │ ※ テーマの影響を受けない    │         │                       │
 │ ▾ 基本         │ │   (現行仕様 / 🟡 [#4])      │         │ ▸ ボタン              │
 │   T テキスト   │ │                             │         │ ▾ 余白                │
 │   H 見出し     │ │                             │         │   上 [ 12 ]           │
 │   ...          │ └─────────────────────────────┘         │ ▸ 配置                │
 │ ▾ 高度         │                                         │                       │
 │   </> HTML     │  グループ見出し ✅ [#2-1]                │                       │
 │ [≡|▦] 表示切替 │  グループ名・既定表示 🟡 [#6]            │                       │
 ├────────────────┴─────────────────────────────────────────┴───────────────────────┤
 │ (将来) ステータスバー: パンくず / ショートカット                    ✅ [#2-8]     │
 └──────────────────────────────────────────────────────────────────────────────────┘
   ▲ 色: ホストがブランドカラーを引数で渡し、B のような色づけ ✅ [#1]
         引数の形 (primary/secondary/normal) は PR #8 の提案 🟡
         テーマ API (トークン / プリセット / mode) は 🟡 / ❓ [#4]
```

---

## 1. 決定事項・推奨案の一覧

「状態」= オーナーの決定の状態(✅ / 🟡 / ❓)。「実装」= **済**(実装済み)/ **PR中**(PR が出ている)/ **未**(未着手)/ **保留**(今回は対象外)。

| ID | 内容 | 出典 | 状態 | 実装 |
| --- | --- | --- | --- | --- |
| D1 | 左パレットは **A: Dense pro-tool**(高密度・キーボードファースト、見出しでグループ化、ショートカット表示) | [#1](https://github.com/kaaaaakun/mailcraft/issues/1#issuecomment-6602891421) | ✅ | 未 |
| D2 | 右プロパティは **C: Classic**(Issue #1 の C の説明: アコーディオン式のプロパティ) | [#1](https://github.com/kaaaaakun/mailcraft/issues/1#issuecomment-6602891421) | ✅ | 未 |
| D3a | 色は **ホストが引数でブランドカラーを渡す**。雰囲気は **B のような** 色づけ | [#1](https://github.com/kaaaaakun/mailcraft/issues/1#issuecomment-6602891421) | ✅ | PR中(#8, experimental) |
| D3b | 引数の形を `theme.brand = { primary, secondary, normal }` の 3 色にする | PR #8 の提案(Issue には記載なし) | 🟡 | PR中(#8) |
| D4a | 「AI 感」の項目 **1・3・4・6・7・8** を実施する | [#2 本文のチェック](https://github.com/kaaaaakun/mailcraft/issues/2) | ✅ | 未 |
| D4b | 項目 **5**(サンプル文面の差し替え)にもチェックがあるが、#3 で **後回し** | [#2](https://github.com/kaaaaakun/mailcraft/issues/2), [#3](https://github.com/kaaaaakun/mailcraft/issues/3#issuecomment-6603481509) | ✅(後回し) | 保留 |
| D4c | 項目 **2**「既定アクセントを彩度を抑えたニュートラル寄りにし、プリセットを複数用意」。**オーナーはチェックしていない**(不採用の可能性あり)。#1 の「色は引数で渡す」との関係も未整理 | [#2-2](https://github.com/kaaaaakun/mailcraft/issues/2) | ❓ | 未(着手しない) |
| D5 | 実施順は「効果大・コスト小から」。Issue #2 の提案は「2・4・6・7 から始め、方向性が決まったら 1・3」まで。「→ 5・8」(第 3 波)は **本書の補完**。オーナーは質問 3 に未回答。項目 2 は ❓ のため外して読む | [#2](https://github.com/kaaaaakun/mailcraft/issues/2) 本文の提案 + 本書の補完 | 🟡 | — |
| D6a | パネルの文字 12–13px、行高 24–28px、ラベルと入力の間を詰める | [#2-6 のチェック](https://github.com/kaaaaakun/mailcraft/issues/2) | ✅ | 未 |
| D6b | **密度オプション**(`compact` / `comfortable`)を提供する。#2-6 の本文は「検討」止まりで、質問 4(提供するか)は未回答 | [#2-6](https://github.com/kaaaaakun/mailcraft/issues/2), [#4](https://github.com/kaaaaakun/mailcraft/issues/4) 案 2 | 🟡 | 未 |
| D7 | サンプルメールの差し替えは **後回し**(今回はスコープ外) | [#3](https://github.com/kaaaaakun/mailcraft/issues/3#issuecomment-6603481509) | ✅ | 保留 |
| D8 | テーマ API は **セマンティックトークン + プリセット** の併用(Issue #4 の推薦: 案 2 + 案 3) | [#4](https://github.com/kaaaaakun/mailcraft/issues/4) 本文の推薦 | 🟡 | 未 |
| D9 | `mode: 'auto'`(OS 設定に追従)を **既定** にする。質問 5 は未回答。既定にするとホストの見た目が変わる | [#4](https://github.com/kaaaaakun/mailcraft/issues/4) 質問 5 | ❓ | 未(着手しない) |
| D10 | コントラスト不足時の扱い。Issue #4 の推薦は「開発時に console 警告のみ・自動補正しない」。**PR #8 はこれと違う**(下記 2.4 参照)。質問 3 は未回答 | [#4](https://github.com/kaaaaakun/mailcraft/issues/4) 質問 3, PR #8 | ❓ | PR中(#8 は推薦と異なる挙動) |
| D10b | `onAccent`(アクセント上の文字色)を WCAG コントラスト比で **自動選択** する | [#4](https://github.com/kaaaaakun/mailcraft/issues/4) 本文の推薦 | 🟡 | PR中(#8: `accentContrast` 未指定時に AA で自動計算) |
| D11 | 旧キー(`accent` / `accentContrast` / `accentSoft` / `background` / `panel` / `border` / `text` / `muted`)は **エイリアスとして残す**。保持期間(質問 6)は未回答 | [#4](https://github.com/kaaaaakun/mailcraft/issues/4) 本文の推薦 | 🟡 | 一部PR中(#8 は `accent` を `brand.primary` のエイリアスに) |
| D12 | **メール本体の色はテーマの影響を受けない**(ダークでも書き出し結果は同じ) | 現行仕様 / [#4](https://github.com/kaaaaakun/mailcraft/issues/4) 本文の推薦 | 🟡(現行仕様の維持) | 済 |
| D13 | `layout` オプション(コンテナ幅で wide / compact / stacked)は **実装済みで承認** | [#5](https://github.com/kaaaaakun/mailcraft/issues/5#issuecomment-6603524169) | ✅ | 済(8b8df87) |
| D14a | パレットで **リスト表示を選べる** | [#2-1 のチェック](https://github.com/kaaaaakun/mailcraft/issues/2) | ✅ | 未 |
| D14b | **リスト既定 + タイル切替**(左ペインが広いときはタイル) | [#6](https://github.com/kaaaaakun/mailcraft/issues/6) 本文の推薦 | 🟡 | 未 |
| D15a | パレットを **見出しでグループ化** し、状態(ホバー・選択)を明確にする | [#2-1 のチェック](https://github.com/kaaaaakun/mailcraft/issues/2), [#1](https://github.com/kaaaaakun/mailcraft/issues/1#issuecomment-6602891421)(A) | ✅ | 未 |
| D15b | グループ名と分類。オーナーがチェックした #2 項目 1 の案文に「(基本 / メディア / 高度)」が含まれ、#6 の推薦も同じ。ただし #6 本文は「実装済みブロックだけなら **基本 / 高度** の 2 つでも足りる」と注記しており、メディア系ブロックは未実装。2 つで始めるか 3 つにするかは #6 質問 2 で未回答のため 🟡 | [#2-1](https://github.com/kaaaaakun/mailcraft/issues/2) 案文, [#6](https://github.com/kaaaaakun/mailcraft/issues/6) 本文 | 🟡(3 分類の案文自体は #2-1 でチェック済み) | 未 |
| D16a | アイコンは 16px / 24px で線幅を最適化。**選択中だけアクセント色** | [#2-3 のチェック](https://github.com/kaaaaakun/mailcraft/issues/2) | ✅ | 未 |
| D16b | ホバー時もアクセント色。色つき背景バブルは **テーマプリセットとしてのみ** 提供(質問 3 は未回答) | [#6](https://github.com/kaaaaakun/mailcraft/issues/6) 本文の推薦 | 🟡 | 未 |
| D17 | 検索・お気に入りは **ブロックが増えてから**(質問 4 は未回答) | [#6](https://github.com/kaaaaakun/mailcraft/issues/6) 本文の推薦 | 🟡 | 保留 |
| D18a | **ショートカットを表示する**(A の構成要素。#2-8 の `kbd` ヒント) | [#1](https://github.com/kaaaaakun/mailcraft/issues/1#issuecomment-6602891421)(A), [#2-8 のチェック](https://github.com/kaaaaakun/mailcraft/issues/2) | ✅ | 未 |
| D18b | 表示場所は **ツールチップとリスト** | [#6](https://github.com/kaaaaakun/mailcraft/issues/6) 本文の推薦 | 🟡 | 未 |
| D19 | クリックで追加したブロックの入る位置(質問 5)。オーナーは未回答。**現行の挙動**(`addBlockByClick`): ブロック選択中 → そのブロックの直後 / 行選択中 → その行の 1 列目の末尾 / それ以外 → 最終行の 1 列目の末尾(行が無ければ 1 列の行を作る) | [#6](https://github.com/kaaaaakun/mailcraft/issues/6) 質問 5, `src/editor/editor.ts` | ❓ | 済(現行挙動。変えるかは未決) |

---

## 2. 詳細

### 2.1 全体の方向性 [#1] ✅

オーナーのコメント([リンク](https://github.com/kaaaaakun/mailcraft/issues/1#issuecomment-6602891421)): 「左はA、右はC,ただし、色に関しては、ブランドカラーとかもあるので、引数で渡して、Bみたいな感じがいいなと。」

```
         密度・道具感              安心感・定番             色・親しみ
        ┌──────────┐            ┌──────────┐           ┌──────────┐
        │ A Dense  │            │ C Classic│           │ B Soft   │
        └────┬─────┘            └────┬─────┘           └────┬─────┘
             │左パレット              │右プロパティ            │色の付け方
             └───────────────┬───────┴──────────────────────┘
                             ▼
                     mailcraft の目標デザイン
```

- ✅ **左 = A**: 小さめの文字、見出しでグループ化、`T` `H` `B` などのショートカット表示(Issue #1 の A の説明)。
- ✅ **右 = C**: Issue #1 の C の説明にある「アコーディオン式プロパティ」。
- ✅ **色はブランドカラーを引数で渡し、B みたいな感じにする**(コメントの範囲のみ)。
- 🟡 解釈(オーナー未確認): 「B みたいな感じ」がどの程度の色づけか(Issue #1 の B は暖色の背景・色分けアイコン・カード型パネル)は決まっていない。ホストが色を渡さないときの既定色(現行 `#2f6fed`)を変えるかも ❓(D4c / O5)。
- 🟡 **引数の形**: PR #8(experimental)は `theme.brand = { primary, secondary, normal }` の 3 色を提案している。3 色という形と役割分担は **PR #8 の提案** で、Issue #1 のコメントには書かれていない。PR #8 の派生表:
  - `primary` = ブロック選択枠・フォーカスリング・主ボタン/アクティブなトグル・タブ・ドロップ位置
  - `secondary` = 行の選択枠とクローム・バッジ/タグ・タイルのアイコン色・タイルの hover 面
  - `normal` = 文字・補助文字・罫線・背景・パネル・入力欄の階調
- 補足: Issue #1 本文の推薦は「A をベースに、C の 3 列タイルを表示切替で残す」だったが、オーナーの回答は「左はA、右はC」。タイル切替を残すかは D14b(🟡)で扱う。

### 2.2 「AI 感」を減らす 8 項目 [#2]

オーナーは Issue 本文のチェックリストで **項目 1・3〜8 にチェック** し、**項目 2 はチェックしていない**([Issue 本文](https://github.com/kaaaaakun/mailcraft/issues/2))。コメントは無い。

| 項目 | 内容(Issue 本文の案) | 状態 | 波(🟡 提案) |
| --- | --- | --- | --- |
| 1 | 均一なタイルをやめ、見出しでグループ化(基本 / メディア / 高度)。使用頻度の高いものを上に。リスト表示も選べる。状態(ホバー・選択)を明確に | ✅(グループ名と並び順の細部は D15b・O15) | 第 2 波 |
| 2 | 既定のアクセントを **彩度を抑えたニュートラル寄り** に。アクセントは控えめな 1 色。プリセットを複数用意 | ❓ 未チェック | (着手しない) |
| 3 | アイコンを 16px / 24px で線幅を最適化。選択中だけアクセント色 | ✅ | 第 2 波 |
| 4 | 「〜してください」系の説明文を削る。空状態・初回だけ表示し、手がかりはツールチップとショートカットへ | ✅ | 第 1 波 |
| 5 | 定番すぎるサンプル文面の差し替え(→ #3 で **後回し**) | ✅ だが保留 | 第 3 波 |
| 6 | パネルの文字 12–13px、行高 24–28px、ラベルと入力の間を詰める(密度オプションは「検討」→ D6b 🟡) | ✅ | 第 1 波 |
| 7 | デモ専用の切替(言語・テーマ・アクセント)を「Settings」ポップオーバーへ。エディタのツールバーはツール操作だけ | ✅ | 第 1 波 |
| 8 | `kbd` ヒント、フォーカスリング、ドロップ位置インジケーター、ステータスバー(パンくず)、空状態のイラスト | ✅ | 第 3 波 |

```
 第1波 (効果大・コスト小)   第2波 (効果大・コスト中)   第3波
 +--------------------+   +--------------------+   +--------------------+
 | 4 文言             |-->| 1 階層・グループ   |-->| 5 サンプル(保留)   |
 | 6 文字・行高       |   | 3 アイコン         |   | 8 ディテール       |
 | 7 デモ UI          |   |                    |   |                    |
 +--------------------+   +--------------------+   +--------------------+
 ※ 第 1・2 波は Issue #2 本文の提案 (🟡)、第 3 波は本書の補完。項目 2 (色) は ❓ のため外している。
```

補足:
- 項目 4 で削る対象の例: i18n キー `paletteContentHint` / `paletteRowsHint` / `panelBodyHint`(`emptyCanvasHint` は「空状態」なので残す方向)。
- 項目 2 について: オーナーは #1 で「色はブランドカラーを引数で渡す」と答えている。「ホストが色を渡さないときの既定色」を変えるかどうかは、オーナーに確認するまで決めない(O5)。

### 2.3 サンプルメール [#3] ✅

- オーナー回答([リンク](https://github.com/kaaaaakun/mailcraft/issues/3#issuecomment-6603481509)): **「全部後回し」**。
- 現行のサンプル(`createSampleDesign`)はそのまま。業種別サンプル 5 案(`docs/design-proposals/sample-emails/`)は参考資料として残す。
- 再開時の論点(既定サンプル、同梱数、ja / en、空スタート)は Issue #3 に残っている。
- **更新(2026-12-10: オーナーから判断を委ねられたオーケストレーターが、スターターテンプレートの採用とサンプルの差し替えを決定(PR #34)。サンプルの差し替えは独立したコミットなので、revert で戻せる)。** 内容は次のとおり。
  - 組み込みのスターターテンプレート 8 種(en / ja)を `mailcraft/templates` として同梱する。
  - `createSampleDesign` は `product-launch` テンプレート(ブランド名「MAPLE & CO.」)に置き換える。
  - 空スタートとギャラリー UI は ROADMAP 4-4 で扱う。

### 2.4 配色とテーマ API [#4] 🟡 / ❓

オーナー回答([リンク](https://github.com/kaaaaakun/mailcraft/issues/4#issuecomment-6603513164)): **「これは、実装も含めて悩みたいです。」**
→ 質問 1〜6 にはどれも答えていない。この節の内容は **すべて推奨案(🟡)か未決(❓)** で、オーナー決定ではない。
実装しながら試すのは可(PR #8 のように experimental として出す)が、既定の見た目が変わる変更はオーナー確認なしにマージしない。

#### 推奨案のイメージ(Issue #4 本文の案 2 + 案 3。API 名は未確定)

```ts
createEditor(el, {
  theme: {
    preset: ...,                                  // ❓ プリセット名は未決 (下表)
    mode: 'auto' | 'light' | 'dark',              // 🟡 'auto' = OS 追従。既定にするかは ❓
    brand: { primary, secondary, normal },        // 🟡 PR #8 の提案 ([#1] の「引数で渡す」は ✅)
    tokens: {                                     // 🟡 細かく上書きしたいときだけ
      accent, onAccent,                           // onAccent は省略時に自動選択
      surface, surfaceRaised, surfaceSunken,      // 面の 3 階層
      border, borderStrong,
      text, textMuted,
      danger, success, warning,                   // 意味色 (質問 1 は未回答)
    },
    density: 'compact' | 'comfortable',           // 🟡 [#2-6] では「検討」
    radius, fontFamily,
    // 旧キー (accent / accentContrast / accentSoft / background / panel / border / text / muted) もエイリアスとして受け付ける (🟡)
  },
});
```

#### 値が決まる順番(推奨案。後ろほど優先)

```
 プリセット
   └─> mode(light / dark / auto→OSで決定)
         └─> brand(primary / secondary / normal から派生)
               └─> tokens / 旧キー(明示指定はそのまま使う)
                     └─> onAccent が未指定なら WCAG 比で自動選択
                           └─> コントラスト検査 → 不足時の扱いは ❓ (D10。推薦と PR #8 で異なる)
                                 └─> --mc-* CSS 変数へ書き出し (ホスト CSS から上書き可)
```

#### 推奨案と未決事項

| 項目 | 内容 | 出典 | 状態 |
| --- | --- | --- | --- |
| 意味色 | `danger` / `success` / `warning` を持つ | #4 案 2 / 質問 1 | 🟡 |
| トークン名 | `surface` / `surfaceRaised` / `surfaceSunken`、`border` / `text` 系 | #4 案 2 / 質問 2 | 🟡 |
| プリセット | 名前・数は未決。候補が 3 通りある: 案 3 は `neutral` / `warm` / `contrast`、質問 4 の例は `neutral` / `warm` / `high-contrast` / 自社ブランド、モック画像は `neutral` / `green` / `coral` / `mono`(PR #8 のデモは Indigo / Green / Coral / Mono) | #4 案 3 / 質問 4 | ❓ |
| 既定のアクセント | 現行の青 `#2f6fed` から変えるか。#2 項目 2 は **未チェック** | #2-2 | ❓ |
| `mode` の既定 | `'auto'` にするか(ホストの見た目が変わる) | #4 質問 5 | ❓ |
| コントラスト不足 | 推薦は「警告のみ・自動補正しない」。PR #8 は異なる(下記) | #4 質問 3 | ❓ |
| `onAccent` | WCAG コントラスト比で白/黒などを自動選択 | #4 推薦 | 🟡 |
| 旧キー | エイリアスとして残す。保持期間は未決 | #4 推薦 / 質問 6 | 🟡(期間は ❓) |
| メール本体 | テーマの対象外(現行仕様) | #4 推薦 | 🟡(現行仕様) |

#### PR #8 の実際の挙動(推薦との食い違い)

PR #8(`feat(theme): brand colors ... [experimental]`、head `1f120ec`)の本文と `theme.ts` による:

- **警告の出し方**: コントラスト不足は `getTheme().warnings`(と `getBrandPalette().warnings`)に入るだけで、**`console.warn` は呼ばない**。デモの Brand ポップオーバーに表示する。推薦の「開発時に console 警告」とは違う。
- **ダークモードの補正**: **brand モード(`brand.*` を指定したとき)だけ**、ダークでは同じ 3 色から明度を再配置し、`primary` / `secondary` を **パネル上 4.5:1 まで持ち上げる**。これは色の **自動補正** で、推薦の「自動補正しない」とは逆。`brand` を使わない素の `accent` は、ダークでも指定どおりの色(従来どおり)。
- **ライトモード**: 指定色が低コントラストでも色は変えず警告のみ(タブ/トグルの文字だけ `--mc-accent-ink` で補正)。
- PR #8 自身も、この点(警告のみか自動補正か、通知方法、ダークで明るくするか)を Issue #4 への論点として挙げている。

→ D10 は ❓。オーナーが質問 3 に答えるまで、推薦と PR #8 のどちらを正とするかは決めない(O8)。

### 2.5 レスポンシブレイアウト [#5] ✅

- 8b8df87 で第 1 段階を実装済み、オーナーが承認([リンク](https://github.com/kaaaaakun/mailcraft/issues/5#issuecomment-6603524169): 「ok良さおう。」)。
- 実装済みの内容: コンテナ幅(ResizeObserver)で判定、wide ≥ 1100px / compact 820–1100px(パレットがアイコンレール)/ stacked < 820px、
  `layout: { mode, breakpoints, sidebars: { left, right }, leftWidth, rightWidth }`、`setLayout` / `getLayout` / `getResolvedLayout` / `onLayoutChange`。
- Issue 本文の案との差: stacked の既定境界は 760px → **820px**、`sidebars` は `'show' | 'rail' | 'hide'` → **boolean** で実装。

```
  幅:   0 ─────────── 820 ─────────────── 1100 ──────────────>
        │  stacked     │  compact           │  wide
        │ ┌────────┐   │ ┌─┬────────┬───┐   │ ┌────┬────────┬─────┐
        │ │palette │   │ │▪│        │   │   │ │    │        │     │
        │ ├────────┤   │ │▪│ canvas │ P │   │ │ L  │ canvas │  P  │
        │ │canvas  │   │ │▪│        │   │   │ │    │        │     │
        │ ├────────┤   │ └─┴────────┴───┘   │ └────┴────────┴─────┘
        │ │props   │   │  ▪ = icon rail     │
        │ └────────┘   │                    │
```

### 2.6 アイコンとツールパレット [#6]

オーナー回答([リンク](https://github.com/kaaaaakun/mailcraft/issues/6#issuecomment-6603551714)): 「この辺りは、別のissueを参照して。」
→ 論点 1〜6 には答えていない。#1(左 = A)と #2(項目 1・3・8)で決まった範囲だけ ✅、#6 の推薦は 🟡、#6 の質問のうち推薦も無いものは ❓。

| 論点 | 内容 | 根拠 | 状態 | 実装 |
| --- | --- | --- | --- | --- |
| 見出しでグループ化 | セクション見出しでまとめる。ホバー・選択の状態差を明確に | #2-1, #1(A) | ✅ | 未 |
| リスト表示 | リスト表示を選べる | #2-1 | ✅ | 未 |
| 既定の表示形式 | **リスト既定**、トグルで **タイル**。左ペインが広いときはタイル | #6 推薦 / 質問 1 | 🟡 | 未 |
| グループ名 | **基本**(テキスト・見出し・画像・ボタン・区切り線・スペーサー)/ **メディア** / **高度**(HTML)。この 3 分類は #2 項目 1 のチェック済み案文にも含まれる。実装済みブロックだけなら基本 / 高度の 2 つでも足りる(#6 の注記) | #2-1 案文, #6 推薦 / 質問 2 | 🟡 | 未 |
| アイコン | 16 / 24px で線幅最適化、選択中だけアクセント色 | #2-3 | ✅ | 未 |
| アイコン(続き) | ホバー時もアクセント色。色つきバブルはプリセットのみ | #6 推薦 / 質問 3 | 🟡 | 未 |
| 検索・お気に入り・最近使った | ブロックが増えてから | #6 推薦 / 質問 4 | 🟡 | 保留 |
| ショートカット表示 | 表示する | #1(A), #2-8 | ✅ | 未 |
| ショートカットの表示場所 | ツールチップとリスト(例: `T` テキスト、`H` 見出し、`B` ボタン) | #6 推薦 | 🟡 | 未 |
| クリックで追加 | 位置は未回答(質問 5)。現行の挙動は D19 のとおり | #6 質問 5 | ❓ | 済(現行) |
| 行レイアウトの置き場所 | 別タブか末尾グループか | #6 質問 6 | ❓ | 未 |

```
 リスト (🟡 既定案)                  タイル (🟡 広いとき / トグル)
 +------------------------+          +--------------------------+
 | v Basics        [=|#]  |          | v Basics          [=|#]  |
 |  T  Text            T  |          |  +----+ +----+ +----+    |
 |  H  Heading         H  |          |  | T  | | H  | | Im |    |
 |  Im Image           I  |          |  |Text| |Head| |Img |    |
 |  [] Button          B  |          |  +----+ +----+ +----+    |
 |  -- Divider         D  |          |  ...                     |
 |  <> Spacer          S  |          | v Advanced               |
 | v Advanced             |          |  +----+                  |
 |  </> HTML          ^H  |          |  |</> |                  |
 +------------------------+          +--------------------------+
  右端 = ショートカットキー(割り当ては未決: O9)
```

---

## 3. オーナー判断待ち・未実装の一覧

| # | 内容 | 出典 | 種別 |
| --- | --- | --- | --- |
| O1 | compact 時のアイコンレールから開く **フライアウト** | [#5] | 1-8 で実装(`feat/layout-touch`) |
| O2 | stacked 時のプロパティの **ボトムシート**(現状は下に並べるだけ) | [#5] | 1-8 で実装(幅 600px 以下の stacked) |
| O3 | パネル幅の **ドラッグリサイズハンドル** | [#5] | 未実装 |
| O4 | タッチ端末向けの **Pointer Events による DnD**(現状は HTML5 DnD のみ) | [#5] | 1-8 で実装(マウスは HTML5 DnD のまま) |
| O5 | #2 項目 2(ニュートラルな既定アクセント)を採るか。ホストが色を渡さないときの既定色をどうするか | [#2-2][#1] | オーナー判断待ち |
| O6 | 引数の形(`brand: { primary, secondary, normal }` か別の形か)と、`brand` → トークンの対応づけ。特に `secondary` | [#1] / PR #8 | オーナー判断待ち |
| O7 | テーマ API 全体(#4 質問 1〜6: 意味色、トークン名、プリセット、旧キーの保持期間) | [#4] | オーナー判断待ち |
| O8 | コントラスト不足時: 警告のみか自動補正か、通知方法(console / `getTheme().warnings` / コールバック)、ダークで明るくするか。推薦と PR #8 の食い違いを含む | [#4] / PR #8 | オーナー判断待ち |
| O9 | `mode: 'auto'` を既定にするか、その時期と互換性 | [#4] | オーナー判断待ち |
| O10 | 密度オプションを提供するか(#2 質問 4) | [#2-6][#4] | オーナー判断待ち |
| O11 | パレットの既定表示・グループ名・アイコンの色・検索の時期(#6 質問 1〜4) | [#6] | オーナー判断待ち |
| O12 | クリックで追加したときの位置(#6 質問 5)。現行挙動を維持するか | [#6] | オーナー判断待ち |
| O13 | 行レイアウト(1〜4 列)をパレットのどこに置くか(#6 質問 6) | [#6] | オーナー判断待ち |
| O14 | ショートカットキーの割り当て(衝突しないキー、修飾キーの扱い、IME 中の無効化) | [#2-8] | 未決(実装時に提案) |
| O15 | 並び順: #2 項目 1 のチェック済み案文は「使用頻度の高いものを上に」。それを固定順で実現するか、最近使った順(動的)にするか | [#2-1][#6] | 未決(方向は #2-1) |
| O16 | タイル/リストの「広い」とみなす左ペイン幅のしきい値、トグル状態の保存先 | [#6] | 未決 |
| O17 | プロパティ(C)のアコーディオンの開閉状態を保持するか | [#1] | 未決(実装時に提案) |
| O18 | サンプルメール一式(#3 の論点すべて) | [#3] | 決定(委任): 2026-12-10: オーナーから判断を委ねられたオーケストレーターが、スターターテンプレートの採用とサンプルの差し替えを決定(PR #34)。サンプルの差し替えは独立したコミットなので、revert で戻せる。ギャラリー UI と空スタートは 4-4 |

---

## 4. 実装の進め方(提案 🟡)

この章全体が **提案** です。✅ の項目だけで組める PR と、オーナー判断待ち(🟡 / ❓)を含む PR を分けています。

### 4.1 前提: いま出ている PR

| PR | 内容 | 主に触るファイル |
| --- | --- | --- |
| #8 | ブランドカラー(D3a ✅ / D3b 🟡、D10 ❓ を含む。experimental) | `src/editor/theme.ts`, `src/editor/color.ts`(新規), `src/editor/styles.css`, `src/editor/editor.ts`, `src/index.ts`, `demo/main.ts`, `index.html`, `README.md`, `docs/ARCHITECTURE.md`, `docs/design-proposals/brand-theme/*.png`, `tests/brand-theme.test.ts`, `tests/color.test.ts` |
| #9 | レンダラの堅牢化・検証 | `src/core/*`(`render` / `safe` / `sanitize` / `sanitize-html` / `schema` / `types` / `validate`), `src/editor/editor.ts`, `src/i18n/{en,ja}.ts`, `src/index.ts`, `README.md`, `docs/ARCHITECTURE.md`, `docs/for-ai.md`, `llms.txt`, `package.json`, `tests/*`(core / editor / security / sanitize-html / validate / helpers) |
| #10 | エディタ操作の修正・a11y | `src/editor/{editor,panel,richtext,upload}.ts`, `src/editor/styles.css`, `src/i18n/{en,ja}.ts`, `README.md`, `docs/ARCHITECTURE.md`, `tests/interactions.test.ts`, `tests/e2e/interactions-real.mjs` |

`styles.css` / `editor.ts` / `panel.ts` / `src/index.ts` / `README.md` はほぼ全ての UI 作業が触る **衝突しやすいファイル** です。
#8・#9・#10 はいずれも `editor.ts` / `src/index.ts`(#9・#8)/ i18n(#9・#10)/ `README.md` / `docs/ARCHITECTURE.md` を触るため、互いにも衝突しうる。
以下の PR は、#8・#9・#10 が **マージされた後** に着手する前提で組んでいます(WORKFLOW.md §2)。

### 4.2 推奨する順序と PR 分割

```
 Step 0  #8 / #9 / #10 をマージ (#8 は experimental のまま。D10 / O8 は未決)
           |
 Step 1  +- P1 デモ UI 整理 [#2-7 ✅] -------- demo/main.ts, index.html
 (並列)  +- P3 説明文の削減 [#2-4 ✅] -------- src/i18n/*, editor.ts / panel.ts の hint 行
         +- P2 テーマトークン [#4 🟡] -------- オーナー判断 (O7) を待つ。既定値は変えない
           |
 Step 2  P4 CSS 分割 (リファクタのみ、見た目は不変) -- styles.css -> 複数ファイル
           |
 Step 3  +- P5 パネルの文字・行高 [#2-6 ✅] (+ 密度オプション 🟡 は O10 次第)
 (並列)  +- P6 左パレット A [#1 ✅][#2-1 ✅][#2-3 ✅] (既定表示・グループ名は 🟡)
         +- P7 右プロパティ C [#1 ✅]
           |
 Step 4  +- P8 マイクロディテール [#2-8 ✅]
 (並列)  +- P9 レイアウト残り [#5 ✅] (O1〜O4 を個別 PR に分けても可)
```

| PR | 目的 | 出典 / 状態 | 触るファイル(所有範囲) | 並列可能な相手 | 依存 |
| --- | --- | --- | --- | --- | --- |
| P1 `feat/demo-settings` | デモ専用の切替を Settings ポップオーバーへ | #2-7 ✅ | `demo/main.ts`, `index.html` | P2, P3 | #8 |
| P2 `feat/theme-tokens` | セマンティックトークン・プリセット・旧キーエイリアス。**`mode:'auto'` 既定化(O9)と既定アクセント変更(O5)は含めない**。既定の見た目を変えない範囲で experimental | #4 🟡(O7 の判断待ち) | `src/editor/theme.ts`, `src/editor/color.ts`, `src/editor/styles.css`(`:root` / ルートの CSS 変数定義と、新トークンを使う箇所), `src/index.ts`(export 追加のみ), `tests/theme*.test.ts`, README のテーマ節 | P1, P3 | #8 |
| P3 `feat/fewer-hints` | 説明文を削り、空状態のみ表示 | #2-4 ✅ | `src/i18n/en.ts`, `src/i18n/ja.ts`, `src/editor/palette.ts`(`renderContentTab` / `renderRowsTab` の `mc-hint` 行。0-3 で `editor.ts` から分離)、`src/editor/panel.ts`(`panelTitle(..., t('panelBodyHint'))` の行) | P1, P2 | #10 |
| P4 `refactor/split-styles` | `styles.css` を役割ごとに分割(見た目は変えない) | — (並列化のため) | `src/editor/styles.css` → `styles/*.css` | なし(単独で先に入れる) | P2(P2 が `styles.css` を触るため、P2 のマージ後。P2 が O7 待ちで止まるなら P2 を待たずに先に入れ、P2 は分割後のファイルを触る) |
| P5 `feat/panel-density` | パネルの文字 12–13px・行高 24–28px。密度オプション(`compact` / `comfortable`)は O10 の判断後 | #2-6 ✅ / 密度オプション 🟡 | `styles/tokens.css`(または `density.css`), `theme.ts` の density 部分(オプションを作る場合) | P6, P7 | P4 |
| P6 `feat/palette-a` | 左パレット: 見出しでグループ化、リスト表示、線画アイコン、ショートカット表示。既定表示・グループ名・ホバー色は 🟡(O11) | #1 ✅, #2-1 ✅, #2-3 ✅, #2-8 ✅ / #6 🟡 | `src/editor/palette.ts`(0-3 で `editor.ts` から分離済み), `icons.ts`, `styles/palette.css`, i18n キー追加 | P5, P7 | P4 |
| P7 `feat/properties-classic` | 右プロパティ: アコーディオン化 | #1 ✅ | `src/editor/panel.ts`, `styles/panel.css` | P5, P6 | P4 |
| P8 `feat/micro-details` | `kbd`、フォーカスリング、ドロップ位置表示、ステータスバー | #2-8 ✅ | `editor.ts`(ステータスバー), `styles/canvas.css` | P9 | P6 |
| P9 `feat/layout-*` | フライアウト / ボトムシート / リサイズ / タッチ DnD | #5 ✅ | `src/editor/layout.ts`, `styles/layout.css`(タッチ DnD は `dnd` 部分) | P8 | P4 |

並列化のポイント:
- **i18n ファイル** は #9・#10 と P3・P6 が触る。P6 は「キーの追加のみ」に限定し、P3 のマージ後に `origin/main` を merge して解消する。
- **`editor.ts` / `panel.ts`** は P3・P6・P7・P8 と #8・#9・#10 が触る。P3 は hint の数行だけに限定する。
- **`src/index.ts`** は #8・#9 と P2 などの export 追加が衝突しやすい。各 PR は 1 行追加に留める。
- P4(CSS 分割)を入れないまま P5〜P7 を並列にすると、全員が `styles.css` を触って衝突する。P4 は小さく早く入れる。
- 🟡 / ❓ を含む PR(P2、P5 の密度オプション、P6 の既定表示など)は、オーナーの判断が出るまでマージしない(WORKFLOW.md §5・§7)。
- UI が変わる PR(P1, P3, P5〜P9)は、WORKFLOW.md §3 に従い実ブラウザのスクリーンショットを PR に載せる。

---

## 5. 変更履歴

| 日付 | 内容 |
| --- | --- |
| 2026-11-03 | 初版。Issue #1〜#6 の議論を記録 |
| 2026-12-10 | PR #11 レビュー対応。「推薦案をすべて採用」の記述を削除(該当する回答が無いため)。状態を ✅ / 🟡 / ❓ に分け、✅ にはオーナーのコメント/チェックへのリンクを付けた。#2 項目 2 を ❓、#4・#6 の推薦を 🟡 に変更。D10 を PR #8 の実際の挙動に合わせて ❓ にした。`primary` / `secondary` / `normal` の出典を PR #8 に訂正。D19 の現行挙動、P2・P3 の所有範囲、PR #8 のファイル一覧を修正 |
| 2026-12-10 | PR #11 再レビュー対応。2.1 の ✅ からコメントに無い解釈を分離、PR #8 の参照を 1f120ec に更新(ダークの持ち上げは brand モードのみ)、4.1 の #9 / #10 のファイル一覧を補完、#2 項目 1 の案文(3 分類・使用頻度順)を D15b / O15 に注記、第 3 波を本書の補完と明記 |
| 2026-12-10 | PR #34。§2.3 と O18 に、委任による決定(スターターテンプレートの採用とサンプルの差し替え)を記録 |
