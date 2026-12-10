# 要件定義: 画像の S3 保存 + メディアライブラリ (v4 / 2026-12-10)

> ステータス凡例: ✅ オーナー決定済み / 🟡 推奨(オーナー未承認) / ❓ オーナー判断待ち
> 議論の経緯: 草案 v1 を UX・セキュリティ/運用・API/統合 の 3 観点でサブエージェントがレビューし、統合したもの。

## 変更履歴
| 版 | 日付 | 内容 |
|---|---|---|
| v4 | 2026-12-10 | ✅ **名前を `MediaAdapter` / `EditorOptions.media` に決定**(旧案 `ImageStorage` / `imageStorage`)。将来の動画・ファイルも扱えるよう画像に限らない名前にした。まだ公開前なので別名(alias)は設けない。関連: `createMemoryImageStorage` → `createMemoryMediaAdapter`、`createHttpImageStorage` → `createHttpMediaAdapter`(未実装)、`ImageAsset` → `MediaAsset`、`capabilities` は廃止し任意メソッド(`delete` / `update`)の有無で判定。第 1 段は PR #64(アダプタ API・ダイアログ・iframe 中継・S3 例) |
| v5 | 2026-12-11 | 第 2 段(ライブラリ側): ✅ F12 `ImageBlock.assetId`、✅ F13 `onSelectImage`(inline + iframe 中継 `image:select`)、✅ `createHttpMediaAdapter`(プロトコル v1 のクライアント。ローカルの模擬サーバー `tests/helpers/mock-media-server.mjs` で単体テストと実ブラウザ E2E `tests/e2e/media-stage2-real.mjs`)。マージタグは `{{ }}` `{% %}` `*\|…\|*` `%%…%%` を拒否。参考サーバー `server/` と MinIO E2E は v6 |
| v6 | 2026-12-11 | ✅ 参考サーバー `server/`(ROADMAP 5-2): 独立パッケージ・**依存ゼロ**(AWS SigV4 を `node:crypto` で実装し AWS 公開のテストベクタで検証。AWS SDK は不採用: 必要な S3 操作は 8 種だけで、SDK を入れると数 MB の依存と更新追従が要るため)。プロトコル v1、`authorize` 必須、magic byte 検証、`DELETE_MODE=soft\|hard`(既定 soft。hard は名前を残さない墓標 `trash/…/{id}.{ext}.0~` を置き、有効な presign での再公開を防ぐ)、`complete` の同時実行上限 `MAX_CONCURRENT_COMPLETE`(既定 4。超過分は最大 2 秒待ってから 503 + Retry-After、テナントのレート制限は消費しない。`createHttpMediaAdapter` は complete を Retry-After に従い最大 3 回再試行。メモリ ≈ 2 × MAX_BYTES × 上限)、`purgeTenant`、監査ログ(JSON Lines)。MinIO の docker compose + E2E(`npm run e2e:minio`、38 チェック)。CI ジョブ(5-4)は workflow 権限待ち(#52)のため YAML を `server/README.md` に記載 |
| v7 | 2026-12-11 | 画像の簡易編集(ROADMAP 5-5、`EditorOptions.imageEditor`): 切り抜き(自由 + 1:1 / 16:9 / 4:3 / 3:2)・90° 回転・注目点(任意)・表示幅と Retina 用の 2 倍画素。ブラウザの canvas で処理し、結果は **新しい画像** として既存のアップロード経路へ(元画像は残す)。`maxImageBytes` を超えたら品質→寸法の順に下げ、それでも超えたら明示エラー。出力は JPEG / PNG、WebP は `{ webp: true }` のときだけ(Outlook 対策で既定オフ)。EXIF の向きを反映。読み込みは `mode: cors`・認証情報なし・リファラなし(CORS 非対応のサーバーの画像は編集不可と表示)。キーボード(矢印 / Shift)・タッチ(44px ハンドル)・390px シート・1 回の undo・日英 |
| v3 | 2026-12-10 | MinIO E2E の非必須ジョブ承認、削除方式をホスト選択に |

## 0. 決定済み事項
- ✅ アダプタの名前は `MediaAdapter`、オプションは `EditorOptions.media`(v4。画像以外にも広げるため)。
- ✅ 保存先は S3 前提。ブラウザに AWS 鍵は置かない。**署名付きアップロード + 参考サーバー同梱**。
- ✅ 開発中の検証は **MinIO (Docker)**。本番の AWS には触らない。
- ✅ 画像一覧は **画像プロパティから開くモーダル**。
- ✅ 既存 PR (#11→#9→#10→#8) を先にレビュー&マージしてから着手。
- ✅ MinIO E2E は GitHub Actions に **非必須ジョブ** として追加 (2026-12-10 オーナー承認。権限・シークレットは追加しない)。
- ✅ 削除の中身は **組み込む側(ホスト)が選べる**。エディタは `media.delete(id)` を呼ぶだけ。参考サーバーは `DELETE_MODE=soft|hard` で「一覧から隠す」か「即時に完全削除」を切り替えられる (2026-12-10 オーナー回答「1か3」→ 既定値は確認中)。

## 1. 全体像

```
 ブラウザ (Mailcraft ライブラリ: 依存ゼロ)
   MediaAdapter ── createHttpMediaAdapter() ──┐   (他: createMemoryMediaAdapter / 独自実装 / onSelectImage)
                                                       │ HTTPS + ホストの認証ヘッダ
 参考サーバー server/ (独立パッケージ, 依存ゼロ) ◀──────┘
   authorize(req) → { tenant }   ← ホストが必ず実装 (未設定なら起動拒否)
   ├ presign : incoming/{tenant}/… へ POST するための署名 (サイズ/型/期限を policy で強制)
   ├ complete: Range GET で magic byte 検証 → public/{tenant}/… へ Copy (Content-Type, Cache-Control 確定)
   │           → index/{tenant}/… に 0 byte の索引キーを作成 → incoming 削除
   ├ list    : index/{tenant}/ を ListObjectsV2 (新しい順, 名前は索引キーから復元)
   └ delete  : 索引キーだけ消す (ソフト削除; 公開オブジェクトは残る = 送信済みメールは壊れない)
 S3
   incoming/ (非公開, lifecycle 1日で自動削除)   public/ (CloudFront 経由で配信)   index/ (非公開)
```

なぜ「索引キー」か: ListObjectsV2 はメタデータを返さないので、名前を一覧に出すには N+1 の HeadObject か DB が要る。
非公開の `index/` に `{逆順時刻}-{rand}~{base64url(元の名前)}` という空オブジェクトを置けば、DB なしで「新しい順・日本語名・検索」ができ、
公開 URL (public/{tenant}/{時刻}-{rand}.{ext}) には名前が漏れない。

## 2. 機能要件

### Must (v1)
| # | 要件 |
|---|---|
| F1 | `MediaAdapter` API (`EditorOptions.media`。upload / list 必須、delete / update 任意。能力は「メソッドがあるか」で判定)。`imageUploader` は後方互換で内部変換。`media` 優先 |
| F2 | アップロード経路の一本化: プロパティ / キャンバスへの D&D / モーダル内 すべて同じ経路。PR #10 の型・サイズ検証を先に実行 |
| F3 | 進捗表示・キャンセル (AbortSignal)・失敗表示。モーダルを閉じる / ブロック削除 / destroy で中断 |
| F4 | 画像ライブラリモーダル: サムネイルのグリッド、新しい順、「さらに読み込む」、選択でブロックに反映、モーダル内アップロード(複数・ドロップ可) |
| F5 | 名前検索 (日本語名可) |
| F6 | 削除 (既定はソフト削除 = 一覧から消すだけ)。「このデザインで使用中」なら警告。完全削除 API と `purgeTenant` はサーバー側に必須 (GDPR の消去権・テナント退会対応) |
| F7 | 入口: 画像プロパティの「ライブラリから選ぶ」+ 空の画像ブロックのプレースホルダ |
| F8 | a11y: role=dialog, フォーカストラップ, Esc, 矢印キー, Enter。en/ja |
| F9 | エラーは型付きコード → i18n 文言。サーバーの message はそのまま表示しない |
| F10 | 認証ヘッダは関数で毎回評価、401 時 `onUnauthorized` → 1 回だけ再試行 |
| F11 | `createMemoryMediaAdapter()` (GitHub Pages デモ用。src は data URL、blob: はサムネのみ) |
| F12 | ✅ デザイン JSON に任意項目 `ImageBlock.assetId` (HTML 出力には出ない, URL 手入力でクリア) |
| F13 | ✅ `onSelectImage` フック: ホスト独自のピッカー (自社 CMS / Cloudinary 等) に差し替え可能 |

### Should (v1 で余力があれば / v1.1)
- alt は自動でファイル名を入れず空のまま「alt 未設定」警告 (既存 D&D の挙動変更)
- 画像の幅・高さを測り、重い(>1MB)・大きい(>1200px) 画像に警告。width 属性に反映 (Outlook 対策)
- ペーストで挿入
- 既存の base64 埋め込み画像をストレージへ移行 (Gmail 等で表示されないため)
- ホスト向けイベント `onImageUploaded` / `onImageDeleted` (監査・DB 連携)

### Won't (v1 ではやらない)
フォルダ / タグ / 高度な画像編集(フィルタ・文字入れ。簡易な切り抜き・回転は v7 で対応) / ストックフォト / 外部 URL 取り込み (SSRF 対策が必要になるため) / サムネイル生成 / 重複検出

## 3. 非機能要件

### セキュリティ (Must)
- 責任分界: **認証・認可・クォータはホストの責務**。ライブラリはトークンを運ぶだけ。参考サーバーは `authorize` 未設定だと起動拒否 (`DEV_INSECURE=1` のときだけ許可)
- テナント分離: 全操作でサーバーが解決したテナント prefix 内か検証。id は「テナント相対の不透明 ID」、範囲外は 404。`..` やエンコード細工を拒否
- アップロードは **非公開の incoming/** へ。presigned POST の policy で key 完全一致・`content-length-range`・Content-Type・追加フィールド全部を拘束、期限 5 分
- complete は presign と紐付いた署名トークンで照合 (任意キーを complete させない)。Range GET で magic byte を確認し、不一致は削除して `unsupported_type`
- SVG は受け付けない。配信時 `X-Content-Type-Options: nosniff`。匿名には GetObject のみ (ListBucket は与えない)
- ランダム部は CSPRNG 64bit 以上。公開 URL に元の名前を入れない
- バケット CORS は POST のみ・オリジン完全一致。API の CORS は別設定。`credentials` はバックエンド通信にだけ付ける
- モーダルは DOM API で描画 (innerHTML 禁止)。asset の各項目は信頼しない
- 監査ログ: presign / complete / delete / 検証失敗 を JSON Lines (tenant, key, size, ip, result)

### メール配信要件 (Must)
- 画像 URL は HTTPS・恒久・認証不要・正しい Content-Type。署名付き GET URL は使わない (最長 7 日で失効)
- `Cache-Control: public, max-age=31536000, immutable`
- 既定の受付形式: PNG / JPEG / GIF。WebP は Outlook デスクトップ等で表示されないため ❓ (既定オフを推奨)

### 運用・コスト
- incoming/ は lifecycle で 1 日後に削除。Standard ストレージクラス
- 最大コスト要因は配信の転送量 (メール開封数に比例)。CloudFront 推奨 (月 1TB 無料枠)。Budgets アラートを README で推奨
- presign にレート制限 (参考サーバーは簡易なインメモリ実装 + 差し替え口)
- 新規バケットは BPA ON・ACL 無効が既定 → ACL 前提にしない

### 互換性・品質
- ライブラリ本体は依存ゼロのまま。`dist/` に `@aws-sdk` が入らないことを CI で確認。gzip 増分を PR に記載
- `server/` は独立パッケージ (独自 lockfile, ルートの `files` に含めない)。依存ゼロ (SigV4 は自前実装、AWS のテストベクタで検証)
- HTTP プロトコルに版番号 (`protocol: 1`)。upload は `{method:'POST',url,fields} | {method:'PUT',url,headers}` (Cloudflare R2 は presigned PUT のみのため。PUT では content-length-range が効かないので Content-Length を署名に含め、complete でサイズを再確認する)
- 既存の `imageUploader` 利用者は無変更で動く

## 3.5 詳細仕様 (v2 への敵対的レビューで追加)
- **索引キー**: `index/{tenant}/{invTs13}-{rand11}.{ext}.{size}~{base64url(name)}`。ListObjectsV2 はキー・Size・LastModified しか返さないため、公開 URL の組み立てに要る ext と size をキーに入れる。
  - tenant は `[a-z0-9-]{1,64}` に制限。名前は NFC 正規化し、UTF-8 で 300 byte 以内に切り詰める (S3 キーの上限 1024 byte 対策)。完全な名前は索引オブジェクトの本文に置く。
- **id**: `^\d{13}-[A-Za-z0-9_-]{11,}$` のみ。`/` や名前は含めない。delete・get は `index/{tenant}/{id}` の prefix で特定する。
- **検索**: 索引をデコードして部分一致させるので全件走査になる。1 リクエストで最大 10 ページまで走査し、途中のカーソルを返す。クライアントはデバウンスする。DB 索引は v1 では入れない。
- **complete の順序と冪等性**: 検証 GET (ETag・ContentLength を取得) → `CopySourceIfMatch: ETag` を付けて public へ Copy (TOCTOU 対策) → 索引 PUT → incoming 削除。
  - キーはトークンから決定的に決まるので、何度実行しても同じ結果になる。失敗したら再試行する (incoming は 1 日残る)。
- **ソフト削除**: 索引を `trash/{tenant}/…` へ移し、公開オブジェクトに `deleted=true` タグを付ける。保持期間 `SOFT_DELETE_RETENTION_DAYS` (既定は無期限、❓) を過ぎたものはタグ指定の lifecycle で失効させる。
  - 完全削除のときは CloudFront の invalidation も行う。Gmail などのプロキシに残ったキャッシュは消せない、と明記する。
- **公開範囲**: 匿名読み取り・OAC の origin path は `public/*` に限定する。GIF と JS を兼ねた polyglot ファイルは magic byte では止められないので、`nosniff` と画像専用ドメインを必須にする。

## 4. HTTP プロトコル v1 (要約)
| Method | Path | 入力 | 出力 |
|---|---|---|---|
| POST | `/presign` | `{name, contentType, size}` | `{protocol:1, id, token, upload:{method,url,fields|headers}, expiresAt}` |
| POST | `/complete` | `{id, token}` (token = HMAC(tenant, key, size, contentType, exp)) | `MediaAsset` |
| GET | `/` | `?cursor&limit(1..100, 既定30)&q` | `{items, nextCursor?}` |
| DELETE | `/{encodeURIComponent(id)}` | — | 204 |
エラー: `{error:{code,message}}`。code = unsupported_type / too_large / unauthorized / forbidden / not_found / rate_limited / expired / bad_request / internal (クライアント側で network / aborted を追加)。S3 の XML エラー (EntityTooLarge 等) もクライアントでコードに変換。

## 5. テスト・検証要件
| 対象 | 場所 | 合格基準 |
|---|---|---|
| HTTP クライアント (偽 fetch/XHR) | CI | 全エラーコード変換、401→更新→1回再試行、ヘッダ関数を毎回評価、abort、進捗単調増加、POST/PUT、id エンコード |
| 後方互換・事前検証 | CI | 既存アップロードテストが無変更で通る。サイズ超過はストレージを呼ばない |
| モーダル | CI (jsdom) | フォーカストラップ / Esc / 矢印 / Enter / さらに読み込む / 一覧失敗でもエディタ継続 / `<img onerror>` 入り名前で XSS しない / en・ja キー漏れ 0 |
| assetId | CI | スキーマ適合、normalize 冪等、HTML に出ない |
| 参考サーバー | CI (S3 モック) + ローカル MinIO | 同じ適合スイートが両方で通る。偽装 magic byte・サイズ超過・他テナント・`..` を拒否 |
| E2E | ローカル MinIO + CI の非必須ジョブ (✅ オーナー承認済み) | アップロード→一覧→選択→書き出し HTML の URL を匿名 GET で 200→削除後もオリジン直 GET で 200 (ソフト削除)・一覧からは消える→完全削除後はオリジン直 GET で 404。結果を JSON Lines で保存 |
| バンドル | CI | dist に @aws-sdk 無し |

## 6. 作業分割 (PR 案)
1. `docs/requirements/image-storage.md` 本要件書 (Issue で議論 → 決定を反映)
2. `feat/image-storage-api` ライブラリ側: アダプタ API・HTTP クライアント・メモリ実装・assetId・後方互換 (#9, #10 マージ後)
3. `feat/image-storage-server` 参考サーバー + MinIO compose + 適合スイート (2 と並行可: server/ のみ触る)
4. `feat/image-library-modal` モーダル UI・入口・i18n・デモ (2 のマージ後)
5. `chore/minio-e2e`(`ci/` 接頭辞が許可されればそちら)MinIO E2E ジョブ (非必須ジョブ。✅ オーナー承認済み、権限・シークレットは追加しない)

## 7. オーナー判断が必要な論点
| # | 論点 | 選択肢 | 推奨 |
|---|---|---|---|
| Q1 | 配信方式 | CloudFront+OAC / 公開バケット (BPA 解除が必要) | 🟡 CloudFront+OAC (参考サーバーはどちらにも対応、URL は PUBLIC_BASE_URL) |
| Q2 | 削除の意味 | ソフト削除のみ / ソフト + 完全削除はサーバー API のみ / 即時完全削除 | 🟡 UI はソフト削除、完全削除・テナント一括削除はサーバー API。保持期間は既定で無期限 |
| Q3 | テナント | マルチテナント (authorize→tenant 必須) / 単一の共有ライブラリ | 🟡 マルチテナント (単一でも tenant='default' で動く) |
| Q4 | MinIO E2E を CI に | — | ✅ 非必須ジョブ |
| Q5 | WebP | 既定で受付 / 既定オフ (オプションで許可) | 🟡 既定オフ |
| Q6 | alt の初期値 | ファイル名 (現状) / 空 + 警告 | 🟡 空 + 警告 |
| Q7 | assetId をデザイン JSON に | 持つ / 持たない | 🟡 持つ (任意項目) |
| Q8 | onSelectImage を v1 に | 入れる / 後回し | 🟡 入れる |
