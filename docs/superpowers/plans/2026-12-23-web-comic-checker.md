# Webコミック更新チェック＆未読管理 実装計画（Cloudflare Workers 版）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `docs/Anime.md` の手運用を置き換え、「読んだ」一回で次回更新日を取得して移動でき、後からプラグインを足すだけで他サイトにも拡張できる Cloudflare Workers 無料枠の Web アプリを作る。

**Architecture:** サイト非依存のコア（D1・状態遷移・日付計算・Cron バッチ・API）と、`src/plugins/<site>.mjs` のサイト固有アダプタを分離。HTML/CSS は `web/src/*.slm`＋`*.styl` を編集元とし、ビルドして Static Assets として配信する。

**Tech Stack:** Cloudflare Workers（Free）＋ D1 ＋ Cron Triggers ＋ Workers Static Assets、Node 標準（`node:test`, `node:sqlite` はテスト用フェイクのみ）、HTML は slm-neo、CSS は Stylus、開発/デプロイは Wrangler、依存は devDependencies のみ。

**Spec:** `docs/superpowers/specs/2026-12-23-web-comic-checker-design.md`

**前提（完了済み）:** 画面プロトタイプ `web/src/*.slm`, `web/src/style.styl`, `web/src/prototype-data.mjs`, `web/src/prototype.js`, `scripts/build-web.mjs`, `web/dist/*` は作成・ビルド済み。実装時はこれらをベースに API 接続へ置き換える。

## Global Constraints

- ログイン不要でコミックサイトへアクセスし、無料公開部分のみを対象とする。
- 依存パッケージは既存 devDependencies（`slm-neo`, `stylus`, `wrangler`）以外を追加しない。
- `docs/Anime.md` は読み取り専用。書き戻さない。
- 日付は `YYYY-MM-DD` で保存し、表示は `MM/DD`＋`?`（推定時）。
- 手動で設定した `next_update_date` は、明示的な「再取得」がない限り自動処理で上書きしない。
- 取得失敗は既存データを壊さず `check_log` に記録する。
- `/new` は当日分のみ参照し、作品の `cadence_anchor`／`next_update_date` を書き換えない。
- 曜日メモは計算に使わず `memo` として保持する。
- 既定の自動チェック間隔は 3 日、設定で変更可能。
- **Workers Free 制約**: 1 呼び出しあたり 10 ms CPU・50 サブリクエスト・50 D1 クエリ。Cron バッチは 1 回あたり最大 10 作品まで。
- 公開 URL のため `PASSCODE`＋Cookie による簡易認証を全 API に適用する。
- 開発機が macOS 12.7.6 のため `wrangler dev`（workerd）は不可。テストは `node:test`＋D1 互換フェイクで実行する。

## Review Focus

| リスク | 検証するテスト | 担当 |
|---|---|---|
| `-----` の年越し（12/31=2026, 01/01=2027）と `#### 01`／`#### 02` の月見出しで日付が1年ズレる | `12/31`→`2026-12-31`、`01/01`→`2027-01-01`、`02/04`→`2027-02-04` を assert | Task 2 |
| 手動日付が自動チェック／再推定で上書きされる | `markRead`／`checkWork` 後に手動日付が不変、明示 `allowOverride:true` 時のみ更新 | Task 5 |
| CW に「次回更新予定日」が無い／通信失敗時に既存データが壊れる | 失敗レスポンスで `next_update_date` 不変・`last_check_error` 記録 | Task 3, 5 |
| `/new` の過去日付が作品の anchor／日付を汚染する | 昨日の `/new` 項目を渡しても `works` が不変、当日のみハイライト | Task 7 |
| 推定日（?）切れで勝手に `undecided`／`unlikely` に降格する | 2サイクル遅延でも `scheduled` 維持＋`isDelayed` 真、手動操作でのみ状態変更 | Task 4, 5 |

---

## File Structure

- `wrangler.toml` — D1 バインディング `DB`、Static Assets ディレクトリ `web/dist`、Cron `*/15 * * * *`、変数 `PASSCODE`
- `src/worker.mjs` — `fetch()` / `scheduled()` エントリ、認証、API ルーティング
- `src/db/d1.mjs` — D1 ラッパー（`getWork/insertWork/updateWork/deleteWork/listWorks/getSetting/setSetting/appendCheckLog`）
- `src/db/schema.sql` — `works`（`thumbnail_url` 列を含む）, `update_events`, `check_log`, `settings`, `check_queue` の DDL
- `src/core/constants.mjs`, `src/core/helpers.mjs`, `src/core/cadence.mjs`, `src/core/plugins.mjs`, `src/core/works.mjs`, `src/core/importer.mjs`, `src/core/scheduler.mjs`
- `src/plugins/_template.mjs`, `manual.mjs`, `comic-walker.mjs`
- `scripts/build-web.mjs`（既存）, `scripts/import.mjs`（D1 投入 CLI）
- `web/src/*.slm`, `web/src/style.styl`, `web/src/prototype-data.mjs`, `web/src/prototype.js`（既存／実装時に API 接続へ更新）
- `tests/helpers/fake-d1.mjs` — `node:sqlite` による D1 互換 `prepare().bind().all()/run()` フェイク
- `tests/*.test.mjs`, `tests/fixtures/*`

### 共通データ契約（`works` テーブル）

`id, title, plugin_id, external_id, url, check_url, thumbnail_url, state, next_update_date, date_confidence, date_source, date_mode, cadence_json, cadence_anchor, last_episode_label, last_episode_date, last_episode_url, read_up_to, unread_note, memo, starred, last_checked_at, last_check_error, created_at, updated_at`

`update_events`: `id, work_id, episode_date, episode_label, episode_url, thumbnail_url, observed_at, read_at`（未読スタックの元データ）

- `state`: `'scheduled' | 'undecided' | 'unlikely' | 'completed'`
- `date_confidence`: `'confirmed' | 'estimated'`
- `date_source`: `'plugin' | 'manual' | 'estimated' | 'import'`
- `date_mode`: `'inherit' | 'date' | 'cadence'`
- `UNIQUE(plugin_id, external_id)`（`manual` の `external_id` は正規化 URL）

### プラグイン契約

`{ id, name, match(url), extractWorkId(url), resolveCheckUrl?(url, ctx), async fetchWork(work, ctx), async fetchNewUpdates?(ctx), rateLimit? }`
`fetchWork` の戻り値: `{ latestEpisode?, latestEpisodeDate?, nextUpdateDate?, status?, latestEpisodeUrl?, thumbnailUrl?, episodes?: [{ episodeDate, episodeLabel, episodeUrl?, thumbnailUrl?, isActive }] } | null`
`ctx`: `{ fetchText, fetchJson, todayIso, parseSlashDate, sleep }`

---

## Task 1: プロジェクト基盤・D1 スキーマ・テスト用フェイク

**Files:**
- Create: `wrangler.toml`, `src/db/schema.sql`, `src/db/d1.mjs`, `src/core/constants.mjs`, `src/core/helpers.mjs`, `tests/helpers/fake-d1.mjs`
- Test: `tests/db.test.mjs`

**Interfaces:**
- Produces: `createDb(env.DB) -> DbApi`（`getWork`, `insertWork`, `updateWork`, `deleteWork`, `listWorks`, `getSetting`, `setSetting`, `appendCheckLog`, `listDueWorks`, `setDueAt`, `recordUpdateEvent`, `markEventsRead`, `listUnreadEvents`）, `createFakeD1() -> D1Binding`, `todayIso(now) -> 'YYYY-MM-DD'`, `parseSlashDate(text, year) -> 'YYYY-MM-DD' | null`

- [ ] **Step 1: 失敗するテストを書く** — `createFakeD1()` に `schema.sql` を適用し、作品1件挿入→取得、`getSetting`/`setSetting`、`parseSlashDate('12/22', 2026) === '2026-12-22'`、`todayIso(new Date(2026,11,23)) === '2026-12-23'` を assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/db.test.mjs`（未定義で FAIL）
- [ ] **Step 3: 実装** — `schema.sql` は D1/SQLite 互換 DDL（`works`, `update_events`, `check_log`, `settings`, `check_queue`）、`d1.mjs` は `prepare().bind().first()/all()/run()` のみを使う薄いラッパー。`fake-d1.mjs` は `node:sqlite` で同等の `prepare/bind/first/all/run` を提供
- [ ] **Step 4: テスト通過を確認** — `node --test tests/db.test.mjs`（PASS）
- [ ] **Step 5: コミット**（git 未初期化ならこのタスクで `git init` してから）: `feat: scaffold Workers config, D1 schema and test fake`

## Task 2: Anime.md インポーター

**Files:**
- Create: `src/core/importer.mjs`
- Test: `tests/importer.test.mjs`, `tests/fixtures/anime-sample.md`

**Interfaces:**
- Consumes: Task 1 の `parseSlashDate`, `DbApi.insertWork`
- Produces: `parseAnimeMd(text) -> { works: ParsedWork[], skipped: string[] }`, `importWorks(db, parsed, { commit }) -> { inserted, duplicates, skipped }`

`ParsedWork`: `{ title, pluginId, externalId, url, checkUrl, state, nextUpdateDate, dateConfidence, dateSource:'import', dateMode:'inherit', cadenceJson:null, cadenceAnchor:null, lastEpisodeLabel:null, lastEpisodeDate:null, readUpTo:null, unreadNote, memo, starred }`

- [ ] **Step 1: 失敗するテストを書く** — fixture に `#### 12/31`（12/22行含む）→ `-----` → `#### 01`（`01/01`行）→ `#### 02`（`02/04`行）→ `#### 更新未定` → `#### 更新なさそう` → `#### 読了`、複数URL行、`★`、`?`、`3-11話未読`、`削除` 行、`削除候補` 行を用意し、年・状態・`dateConfidence`・`starred`・`unreadNote`・`memo`（2つ目以降のURL包含）・skipped を assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/importer.test.mjs`
- [ ] **Step 3: 実装** — `### Comic` のみ走査。見出し日付は `-----` 前＝2026／後＝2027。月見出しは行内 `MM/DD` から日を補完。末尾メモから `★`/`?`/`N-M話未読` を抽出し、曜日語は `memo` に残す。`削除`（`削除候補` を除く）は skipped。サイト別IDは `urlKey(url)`（CW は `KC_...`、その他は URL）で決定する
- [ ] **Step 4: テスト通過を確認** — `node --test tests/importer.test.mjs`
- [ ] **Step 5: 実データでプレビュー検証** — `node scripts/import.mjs --preview`（Task 8 の CLI を先に最小実装してもよい）、250件／skipped 5件前後・重複0を目視
- [ ] **Step 6: コミット** — `feat: add Anime.md importer`

## Task 3: プラグインローダー・manual・Comic Walker

**Files:**
- Create: `src/core/plugins.mjs`, `src/plugins/manual.mjs`, `src/plugins/comic-walker.mjs`, `src/plugins/_template.mjs`
- Test: `tests/plugins.test.mjs`, `tests/fixtures/cw-detail.html`, `tests/fixtures/cw-new.html`

**Interfaces:**
- Consumes: Task 1 の `helpers`
- Produces: `loadPlugins() -> Map<string, Plugin>`（ビルド時に生成したマニフェストから読み込み）, `resolveByUrl(plugins, url) -> { plugin, externalId }`, `fetchWork(plugin, work, ctx) -> { result, error }`, `fetchNewUpdates(plugin, ctx) -> { items, error }`

- [ ] **Step 1: 失敗するテストを書く** — fixture（実 `__NEXT_DATA__` を含む）から `nextUpdateDate === '2027-01-05'`・`latestEpisode === '第152話'`・`latestEpisodeDate === '2026-12-22'`・`thumbnailUrl`・`episodes`（`2026-12-15 第35話②` 等、`episodeDate` 降順）が取得できること、`extractWorkId('.../KC_000696_S?episodeType=latest') === 'KC_000696_S'`、`/new` fixture の当日項目のみ返ること、例外を投げず `{ result:null, error }` になること、未知URLが `manual` にフォールバックすることを assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/plugins.test.mjs`
- [ ] **Step 3: 実装** — `helpers.fetchText` はブラウザ相当の `User-Agent` を付与（CloudFront 403 回避）。`comic-walker.mjs` は `match: host === 'comic-walker.com'`、`extractWorkId` で `KC_\w+`、`<script id="__NEXT_DATA__">` の `work.thumbnail`／`work.nextUpdateDateText`／`latestEpisodes.result`（`title`, `updateDate`, `thumbnail`, `isActive`, `code`）をパースして `episodes` を返す。`fetchNewUpdates` は `/new` の `(\d+)月(\d+)日 更新` と `todayIso` が一致する項目のみ返す。`plugins.mjs` はマニフェスト経由で全プラグインを登録し `manual` を必ず含め、例外を捕捉してログ化
- [ ] **Step 4: テスト通過を確認** — `node --test tests/plugins.test.mjs`
- [ ] **Step 5: スパイク（実ページ確認）** — 小さな Worker または `fetchText` で実 `KC_000696_S` を取得し `次回更新予定日` が出ることを確認。Workers の出口 IP で拒否されないことも合わせて確認
- [ ] **Step 6: コミット** — `feat: add plugin registry and Comic Walker plugin`

## Task 4: 更新日モードと周期計算

**Files:**
- Create: `src/core/cadence.mjs`
- Test: `tests/cadence.test.mjs`

**Interfaces:**
- Produces: `nextEstimatedDate(work, now) -> 'YYYY-MM-DD' | null`, `computeNextDate(work, now, dateModeDefault) -> { date, confidence, source }`, `isDelayed(work, now, cycles) -> boolean`

`cadence_json` の形: `{ type:'weekly', weekdays:[0..6] }` / `{ type:'biweekly', weekday, anchor }` / `{ type:'nth_weekday', nth: number|'last', weekday }` / `{ type:'monthly_day', day: 1..31|'last' }` / `{ type:'interval', days, anchor }` / `{ type:'variable' }`

- [ ] **Step 1: 失敗するテストを書く** — `weekly [3]` から 2026-12-23(水)の次は `2026-12-30`、`weekly [1,5]` から `2026-12-25`、`biweekly anchor 2026-12-22 weekday 2` から `2027-01-05`、`nth_weekday nth:2 weekday:5` と `monthly_day day:25`、`interval days:14`、`variable`→`null`、`isDelayed` が `scheduled`＋`estimated`＋期限切れサイクル数で真になることを assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/cadence.test.mjs`
- [ ] **Step 3: 実装** — 現在日より後（厳密に後）の最初の一致日を返す。`date_mode` は `work.date_mode === 'inherit' ? getSetting('date_mode_default','date') : work.date_mode` で解決し、`'cadence'` のときのみ `nextEstimatedDate` を呼ぶ
- [ ] **Step 4: テスト通過を確認** — `node --test tests/cadence.test.mjs`
- [ ] **Step 5: コミット** — `feat: add cadence and date mode calculation`

## Task 5: 作品コアロジック（読んだ／チェック／状態遷移）

**Files:**
- Create: `src/core/works.mjs`
- Test: `tests/works.test.mjs`

**Interfaces:**
- Consumes: Task 1, 3, 4
- Produces: `markRead(db, plugins, workId, now) -> { work, error }`, `checkWork(db, plugins, workId, now, { allowOverride }) -> { work, result, error }`, `setNextDate(db, workId, date, { source:'manual' })`, `createWork`, `updateWork`, `deleteWork(mode)`, `listWorks(db, filter)`

- [ ] **Step 1: 失敗するテストを書く** — ①`markRead`: CW fixture の `nextUpdateDate` が入り `state='scheduled'`, `read_up_to` 更新、`unread_note`/`memo` 保持、`url` 更新、`update_events` の `episode_date <= today` が既読化 ②`date_mode='cadence'` でプラグイン日付が無いとき `date_confidence='estimated'`＋`date_source='estimated'` ③`date_source='manual'` の日付が `markRead`/`checkWork` で不変、`allowOverride:true` のときのみ更新 ④プラグイン失敗で日付・状態不変、`last_check_error` 記録＋`check_log` 追加 ⑤`status:'completed'`→`completed`、`status:'hiatus'`→`undecided`、推定日2サイクル遅延でも `scheduled` 維持 ⑥`date_source='manual'` でない推定日切れ時に `computeNextDate` で再推定 ⑦`recordEpisodes` が 12/15〜12/22 の話を日付別に重複なしで `update_events` へ記録（1週間ぶりでも未読が積み上がる）を assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/works.test.mjs`
- [ ] **Step 3: 実装** — `applyPluginResult` は「観測事実」を適用し、日付は `date_source==='manual' && !allowOverride` ならスキップ。`fetchWork` が `null` でも `last_episode_*` は更新せずエラー記録のみ。状態降格はプラグインの明示 `status` のみ（時間経過では降格しない）。`recordEpisodes` は `(work_id, episode_date)` を UNIQUE として `INSERT OR IGNORE` し、`thumbnail_url` も保存する
- [ ] **Step 4: テスト通過を確認** — `node --test tests/works.test.mjs`
- [ ] **Step 5: コミット** — `feat: implement works core logic`

## Task 6: Worker fetch ハンドラ・API・認証・UI 接続

**Files:**
- Create: `src/worker.mjs`
- Modify: `web/src/index.slm`, `web/src/settings.slm`, `web/src/capture.slm`, `web/src/bookmarklet.slm`, `web/src/prototype.js`（→ `web/src/app.js`）, `web/src/prototype-data.mjs`（→ 不要／API 取得へ）
- Test: `tests/worker.test.mjs`

**Interfaces:**
- Consumes: Task 5
- Produces: `worker.fetch(request, env, ctx) -> Response`（`createWorker(env, { plugins, db })` でテスト可能にする）

Routes: `GET /api/works`, `GET /api/unread-events`（`read_at IS NULL` を `episode_date` 古い順）, `POST /api/unread-events/:id/read`, `POST /api/works`, `PATCH /api/works/:id`（`next_update_date` は常に `source:'manual'`）, `DELETE /api/works/:id?mode=archive|delete`, `POST /api/works/:id/read`, `POST /api/works/:id/check`, `POST /api/checks/undecided`, `POST /api/checks/new`, `GET/PATCH /api/settings`, `GET /api/plugins`, `POST /api/plugins/test`（`{url}`）, `POST /api/capture`（`{url,title}`）, `POST /api/login`, `GET /logout`、その他は `web/dist` の静的ファイル配信

- [ ] **Step 1: 失敗するテストを書く** — `createWorker` に `createFakeD1()` とスタブプラグインを渡し、`POST /api/login`→Cookie 付きで `POST /api/works`→`GET /api/works`→`PATCH` で手動日付設定→`POST /:id/read`→日付不変、Cookie なしの API が 401、`POST /api/plugins/test` が `match/extractWorkId` を返すことを assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/worker.test.mjs`
- [ ] **Step 3: 実装** — `PASSCODE` 環境変数＋Web Crypto HMAC 署名 Cookie で認証。API は JSON、静的ファイルは `env.ASSETS.fetch(request)` に委譲（Workers Static Assets）。UI はプロトタイプの `.slm` 構造（サムネイル行・未読スタック）を保ち、モックデータを API 取得へ差し替え
- [ ] **Step 4: テスト通過を確認** — `node --test tests/worker.test.mjs`
- [ ] **Step 5: ビルド確認** — `pnpm build` で `web/dist` が生成され、プロトタイプと同等の画面が出ることを確認
- [ ] **Step 6: コミット** — `feat: add Worker API, auth and connect UI`

## Task 7: Cron バッチ・`/new` ハイライト・ブックマークレット

**Files:**
- Create: `src/core/scheduler.mjs`
- Test: `tests/scheduler.test.mjs`

**Interfaces:**
- Consumes: Task 3, 5
- Produces: `runCronBatch(db, plugins, now, { maxWorks = 8 }) -> { processed, errors }`, `runDailyNew(db, plugins, now, items) -> { todayItems }`, `matchCapture(db, plugins, url, title) -> { work | null, candidate }`

- [ ] **Step 1: 失敗するテストを書く** — ①`/new` に当日と前日項目を渡すと当日のみ返り、`works` の `next_update_date`/`cadence_anchor` が不変 ②`runCronBatch` が `maxWorks` を超えず `due_at <= now` の `scheduled`/`undecided` のみ対象、`completed` は除外、処理後の `due_at` が `now + check_interval_days` ③`matchCapture` で既存作品にマッチ、未登録なら登録候補を返す を assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/scheduler.test.mjs`
- [ ] **Step 3: 実装** — `scheduled()` から `runCronBatch` を呼び、並列 fetch 最大 3〜4 件に制限（Workers Free の 50 サブリクエスト／50 D1 クエリ／10 ms CPU を遵守）。`/new` は `last_daily_new` が当日でなければ 1 回だけ取得し当日分のみ返して `update_events` に記録する（`works` の `cadence_anchor`／`next_update_date` は更新しない）。`web/src/bookmarklet.slm` のリンク先を実際のデプロイホストに合わせて設定可能にする
- [ ] **Step 4: テスト通過を確認** — `node --test tests/scheduler.test.mjs`
- [ ] **Step 5: コミット** — `feat: add cron batch, daily new highlight and capture matching`

## Task 8: インポート CLI・README・全体検証

**Files:**
- Create: `scripts/import.mjs`, `README.md`
- Test: `tests/cli-import.test.mjs`

- [ ] **Step 1: 失敗するテストを書く** — `--preview` が DB を変更せず件数を出力、`--commit` が fake D1 に 250 件近くを投入し、2回目が重複0になることを assert
- [ ] **Step 2: 実行して失敗を確認** — `node --test tests/cli-import.test.mjs`
- [ ] **Step 3: 実装** — CLI 引数解析、`--preview` / `--commit`、`wrangler d1 execute` との連携手順を README に記載。README には `pnpm build` / `pnpm watch` / `pnpm deploy`、パスコード設定、プラグイン追加手順（`src/plugins/_template.mjs` をコピーするだけ）を書く
- [ ] **Step 4: 全テスト実行** — `pnpm test`（全 PASS）
- [ ] **Step 5: 実データ取り込み** — `node scripts/import.mjs --preview` で件数・年越し・状態内訳を確認してから、D1 へ `--commit`
- [ ] **Step 6: コミット** — `feat: add import CLI and README`

---

## 自己レビュー

- **Spec coverage:** インポート／date・cadence モード／手動上書き／プラグイン分離／`url` と `check_url`／状態降格／`/new` 当日のみ／Cron 分割／認証／ブックマークレット／slm-neo＋Stylus ビルド／第二段階の拡張性、すべてに対応タスクあり。
- **Type consistency:** `date_source`, `date_confidence`, `date_mode`, `cadence_json`, `state`, プラグイン戻り値のキー名は全タスクで統一。
- **Review Focus:** 5件すべてが担当タスクのテストに反映済み。
