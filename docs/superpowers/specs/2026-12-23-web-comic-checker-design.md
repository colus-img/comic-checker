# Webコミック更新チェック＆未読管理アプリ 設計（Cloudflare Workers 版）

## 目的 / 背景

`docs/Anime.md` は更新予定日ごとに作品を並べ、未読・読了・更新未定を手で管理している手帳である（2026-12-23 時点で Comic セクションのみ 250 件、Comic Walker 160 件、コミックDAYS 34 件、ほか約 56 件）。毎日 Comic Walker `/new` で更新を目で追い、読んだ作品は詳細ページで次回更新予定日を確認して該当の日付見出しへ行をコピペ移動していた。サイトへの登録はなく、無料公開分のみを読む。作品数が増え、この管理作業を自動化・見やすくしたいという動機で本アプリを作る。

確認済みの事実:
- Comic Walker の作品詳細ページはログイン不要で `次回更新予定日：YYYY/MM/DD`、`最新UP!YYYY/MM/DD`、話数一覧を公開している。
- 例: `KC_000696_S`（女子高生の無駄づかい）は `次回更新予定日：2027/01/05`、`最新UP!2026/12/22 第152話`。MD の `152話→01/05` と一致する。
- コミックDAYS などは JS 描画で、静的 HTML 取得が難しい。
- 修正後 `docs/Anime.md` は見出しで状態・日付が整理されている（`#### 12/22` … `#### 12/31` → `-----` → `#### 01` / `#### 02` → `#### 更新未定` / `#### 更新なさそう` / `#### 読了`）。

## ゴール

1. 「読んだ」一回で次回更新日を取得し、該当グループへ自動移動できるようにする。
2. サイト固有の取得処理をプラグインとして分離し、1 ファイル追加で新サイト対応できる構造にする（第一段階は Comic Walker のみ自動、第二段階で他サイトへ拡張）。
3. 次回更新日がサイトに明記されない定期更新作品を、設定したモードに従って管理できるようにする。
4. ブラウザ拡張ではなくブックマークレットで、閲覧中ページから読了／登録を送れるようにする。
5. Cloudflare Workers 無料枠で運用する（HTML/CSS はビルド成果物として配信し、利用者が `web/src` を編集して見た目を調整できるようにする）。

## 非ゴール / アンチゴール

- 非ゴール: 有料話・ログイン必須コンテンツ、MD への書き戻し（今後 MD は更新しない）、複数ユーザー／クラウド同期、自作ブラウザ拡張の配布、アニメ／映画／書籍の管理。
- アンチゴール: サイト別分岐がコアに増えること、取得失敗で既存データが壊れること、1 サイト追加につきコア改修が必要なこと。

## 制約

- 無料公開部分のみ・ログインしない。
- 初回インポート元は `docs/Anime.md`（読み取り専用）。以降は D1 が単一の正。
- **Cloudflare Workers Free / D1 Free の制限**:
  - 100,000 リクエスト/日、10 ms CPU / HTTP リクエスト・Cron 呼び出し
  - 50 サブリクエスト / 呼び出し（外部 fetch 含む）、同時外部接続 6
  - D1: 50 クエリ / 呼び出し、DB 500 MB / アカウント合計 5 GB
  - Cron Trigger 5 個 / アカウント（`*/15 * * * *` のような高頻度も 1 個扱い）
  - Static Assets 20,000 ファイル / 25 MiB
- したがって **1 回の Cron で全作品を取得せず、数件〜10 件ずつのバッチに分割**する。
- `*.workers.dev` は公開 URL になるため、単一ユーザー用のパスコード（環境変数 `PASSCODE`＋Cookie）または Cloudflare Access で protection する。
- 実行環境: 本番は Cloudflare Workers＋D1。開発用の `wrangler dev`（workerd）は macOS 13.5+ が必要で、この開発機は macOS 12.7.6 のためローカル起動不可 → ローカル検証は `node:sqlite` による D1 互換フェイク＋`node:test` と、ビルド済み静的 HTML のブラウザ確認で行う。デプロイ自体は wrangler のバンドルのみで動作する。
- 成果物は `slm-neo`（`.slm`）＋`Stylus`（`.styl`）から `scripts/build-web.mjs` で生成し、 Workers Static Assets として配信する。
- Comic Walker は CloudFront が UA を確認するため、取得時はブラウザ相当の `User-Agent` を付ける（素の `fetch` は 403）。詳細ページの `<script id="__NEXT_DATA__">` に作品サムネイル・次回更新日テキスト・全話の `updateDate`／`title`／`thumbnail`／`isActive` が含まれる。

## アプローチ

- **採用**: A（Comic Walker 自動取得＋全作品管理）を第一段階とし、プラグインを追加して B（全サイト自動取得）へ段階的に拡張する。
- **却下**: 最初から全サイトをスクレイピング（サイト変更で壊れやすく、保守軽減の目的に逆行）／コアにサイト別分岐を埋める（プラグイン化時に作り直しになる）／自作ブラウザ拡張（インストールの摩擦）。
- C（閲覧中ページからの読了）はブックマークレットで実現する。

## アーキテクチャ

```
src/
  worker.mjs         # fetch() / scheduled() エントリ、ルーティング、認証
  db/
    d1.mjs           # D1 バインディングをラップした最小 CRUD
    schema.sql       # D1  migraton SQL
  core/
    constants.mjs    # 状態・日付出所・モード定数
    helpers.mjs      # fetchText, todayIso, parseSlashDate
    cadence.mjs      # 周期パース／次回推定日計算／遅延判定
    works.mjs        # 状態遷移、読んだ処理
    scheduler.mjs    # Cron バッチ（数件ずつ消化）・/new 当日ハイライト
    importer.mjs     # Anime.md パーサ（初回のみ）
    plugins.mjs      # プラグイン登録・解決・実行ラッパー
  plugins/
    _template.mjs
    manual.mjs       # フォールバック（取得なし、手動入力）
    comic-walker.mjs # 第一段階で実装
scripts/
  build-web.mjs      # slm-neo + stylus → web/dist
  import.mjs         # Anime.md → D1 投入（wrangler d1 execute 経由）
web/
  src/*.slm, style.styl, prototype-data.mjs, prototype.js
  dist/*.html, style.css, app.js   # 生成物（Static Assets）
tests/               # node:test + D1 互換フェイク + fixtures
wrangler.toml
```

### プラグイン契約

```js
export default {
  id: 'comic-walker',
  name: 'Comic Walker',
  match(url) { ... },                 // URL → boolean
  extractWorkId(url) { ... },         // URL → サイト内安定ID
  resolveCheckUrl?(url, ctx) { ... }, // 更新チェック用の安定URL解決
  async fetchWork(work, ctx) { ... }, // → { latestEpisode, latestEpisodeDate,
                                      //     nextUpdateDate, status, latestEpisodeUrl,
                                      //     thumbnailUrl, episodes: [{ episodeDate,
                                      //       episodeLabel, episodeUrl, thumbnailUrl, isActive }] }
  async fetchNewUpdates?(ctx) { ... },// → 当日の新着 [{ url, title, episode }]
  rateLimit?: { concurrency, delayMs, cacheTtlMs },
};
```

- `ctx`: `{ fetchText, fetchJson, todayIso, parseSlashDate, sleep }`
- プラグインは `id`, `url`, `check_url`, `external_id` のみを受け取り、DB に直接触らない。
- 返すのは「観測できた事実」だけ。推定日計算・状態遷移・保存はコアの責務。
- 取得失敗・パース失敗は例外を投げず `{ result: null, error }` を返し、コアが `check_log` に記録。既存 `next_update_date` は維持する。
- ビルド時に `src/plugins/*.mjs` を走査して登録し、`manual` は常に登録する。

## データモデル（D1 / SQLite）

`works`:
- `id, title, plugin_id, external_id, url, check_url, thumbnail_url`
- `state`: `'scheduled' | 'undecided' | 'unlikely' | 'completed'`
- `next_update_date` (`YYYY-MM-DD | null`), `date_confidence`: `'confirmed' | 'estimated'`
- `date_source`: `'plugin' | 'manual' | 'estimated' | 'import'`
- `date_mode`: `'inherit' | 'date' | 'cadence'`（全体既定＋作品別上書き）
- `cadence_json`: `{ type: 'weekly'|'biweekly'|'nth_weekday'|'monthly_day'|'interval'|'variable'|'none', ... }`
- `cadence_anchor`, `last_episode_label`, `last_episode_date`, `last_episode_url`
- `read_up_to`, `unread_note`, `memo`, `starred`
- `last_checked_at`, `last_check_error`, `created_at`, `updated_at`
- `UNIQUE(plugin_id, external_id)`

`update_events`（未読の更新を日付ごとに積み上げるための記録）: `id, work_id, episode_date, episode_label, episode_url, thumbnail_url, observed_at, read_at`
`check_log`: `id, work_id, checked_at, plugin_id, result_json, error, applied`
`settings`: `key, value`（`date_mode_default`, `check_interval_days`, `auto_check_enabled`, `auto_url_update`, `delay_cycles` 等）
`check_queue`: `work_id, due_at`（Cron バッチが次に処理する対象を保持）

## 初回インポート

- `docs/Anime.md` は読み取り専用。インポートスクリプトで一度だけ D1 に取り込み、以降は D1 が正。
- `### Comic` のみ対象。見出しから状態と日付を取得する:
  - `#### MM/DD` → `scheduled`。`-----` 以前＝2026 年、以後＝2027 年。
  - `#### MM` → 行内の `MM/DD` から日を補完（2027 年）。
  - `#### 更新未定` → `undecided`、`#### 更新なさそう` → `unlikely`、`#### 読了` → `completed`。
- 行末メモは原則 `memo` としてそのまま保持する:
  - `★` → `starred`、`?`／`？` → その日付を `estimated`、`N-M話未読` → `unread_note`。
  - 2 つ目以降の URL はリンクとして扱わず `memo` に連結する。
  - **曜日メモ（火／隔週水など）は更新計算に使わず、メモのまま残す**（不正確な記述が含まれるため）。
- `削除` の行は除外。`削除候補` は `completed` として取り込み、メモを保持する。
- 重複は `(plugin_id, external_id)` で除外する（現在の MD に重複 URL はなし）。

## 更新日の扱い（設定可能）

全体設定 `date_mode_default`（既定 `'date'`）と作品別 `date_mode`（`'inherit'` 既定／`'date'`／`'cadence'`）で切り替える。

- **`date` モード**: プラグインが返した「次回更新予定日」をそのまま使う。Comic Walker は曜日メモの有無にかかわらずこちらで解釈する。日付が返らなければ推測せず、手入力または `undecided` へ。
- **`cadence` モード**: プラグインが日付を返さないとき、作品に設定した周期から次回日を計算し `?` 付きで表示する。対応する周期は 毎週（複数曜日可）／隔週／第N曜日・最終曜日／毎月 N 日／N 日・N 週周期。変動幅のある `1-2週`／`3-6週` や不定期は候補日提示／手入力へフォールバック。周期はインポートで自動設定せず、必要な作品で明示的に設定する。
- 手動入力した日付は `date_source='manual'` とし、自動チェック・再推定で上書きしない。上書きする場合のみ「再取得」を明示的に実行する。

## 作品の同一性と URL

- キーは `(plugin_id, external_id)`。Comic Walker は `KC_...` を安定 ID とし、連載 URL（常に最新話ページ）を保持する。
- 1 話ごとに URL が変わるサイトに備え、2 種類の URL を持つ:
  - `url`: 読むための URL（「開く」／ブックマークレット照合用）。「読んだ」で `latestEpisodeUrl` が分かれば自動更新（設定 `auto_url_update` で ON/OFF）。
  - `check_url`: 更新チェック用の安定 URL。プラグインが各話ページの連載一覧から連載 URL／第 1 話 URL を解決して保持する。解決できない場合のみ、毎回エピソードページを辿る方式にフォールバック。
- 「URL を毎回書き換える」か「第 1 話 URL でチェックする」かはプラグイン側の実装差として吸収し、コアは両方を扱える。
- `/capture` での照合は `url`／`check_url` を優先し、必要ならタイトルで候補を提示する。

## 「読んだ」の流れ

1. プラグインの `fetchWork` に問い合わせる（`manual` ならスキップ）。
2. 次回更新日が取得できれば `date_mode` に従って `next_update_date` を決め、`scheduled` へ移動。
3. `read_up_to` を公開済み最新話に更新する。`unread_note` と `memo` は消さず履歴として残す。
4. `latestEpisodeUrl` が返り `auto_url_update` が有効なら `url` を更新する。
5.  観測した話を `update_events` に記録し、その作品の `read_at IS NULL` のイベントのうち `episode_date <= today` を既読にする。日別の未読イベントは個別にも「読んだ」できる。

## 未読の更新（溜まっている分）の表示

忙しくて 12/15 〜 12/22 をチェックできなかった場合、**「今日 12/23」の上に 12/22、12/20、12/18、12/15… と古い日付が積み上がる**形で表示する（古い日 → 新しい日 → 今日 → 明日以降の時系列）。

- `update_events` の `read_at IS NULL` の行を `episode_date` ごとにグループ化し、日付見出しに「(火)」「N 作品」を添える。各行にサムネイル・作品名・話数・[読んだ] を表示。
- データ来源:
  - **Comic Walker**: 詳細ページの `__NEXT_DATA__` に全話の `updateDate`／`title`／`thumbnail`／`isActive` が入っているため、1週間ぶりにチェックしても 12/15〜12/23 に公開された話を**正確に復元**できる。Cron が毎日 `/new` を取得して `update_events` に記録するため、ユーザーがアプリを開かなくても欠けずに溜まる。
  - **`/new`**: 当日の新着として取得し、該当作品の `update_events` に記録（作品の `cadence_anchor`／`next_update_date` は変更しない）。
  - **他サイト**: プラグインが話一覧を返せる場合は同じ仕組みで記録。返せない場合は「最新話のみ」の記録となり、未読スタックは app が観測できた分だけになる（配信期限切れで遡れない話は復元不可）。
- 各話に [読んだ]、日付グループに「この日をまとめて読んだ」、作品単位では「最新まで読んだ」を用意する。

## 状態の自動降格

**時間経過だけでは降格しない。** 休載・中断・不定期が多く、自動で「更新なさそう」に落とすと復帰時に見失うためである。

| トリガー | 動作 |
|---|---|
| プラグインが明示的に `status: 'completed'` | `completed` へ自動変更 |
| プラグインが明示的に「次回更新未定」 | `undecided` へ自動変更 |
| 推定日（`?`）が過ぎた／更新が遅れた | 降格しない。再チェックして実日付が出れば `confirmed` に置換、出なければ再推定。既定 2 サイクル連続で観測できない場合、一覧で「更新が遅れている」と表示し [更新未定にする] [日付を直す] をワンクリック提示 |
| `undecided`／`unlikely`／`completed` | 定期チェック対象外。「更新チェック」または「読んだ」で再評価し、次回更新日が出たら `scheduled` へ自動昇格 |

## `/new` と Cron による定期チェック

- `/new` は各連載の最新話更新のみ掲載されるため、**毎日 1 回**取得し、**当日分だけ**を「今日の更新」ハイライトに使う。閲覧当日以外は参考にせず、作品の `cadence_anchor`／`next_update_date` は書き換えない（当日分は `update_events` に記録して未読スタックへ積む）。
- 各作品の `fetchWork` は設定間隔（既定 3 日、設定可能・ON/OFF）で実行。対象は `scheduled`／`undecided` のみ。
- **無料枠対応のための分割実行**:
  - `wrangler.toml` に 1 本の Cron（例 `*/15 * * * *`）を設定し、`scheduled()` ハンドラで `check_queue` から `due_at <= now` の作品を **最大 8〜10 件**だけ取り出して処理する。
  - 並列 fetch は最大 3〜4 件に制限し、1  invocation あたり 50 サブリクエスト／50 D1 クエリ／10 ms CPU を超えないようにする（ネットワーク待ちは CPU 時間に算入されない）。
  - 処理済み作品の `due_at` を `now + check_interval_days` に更新し、次回 Cron へ回す。250 作品は 1 日で一巡するが、設定間隔に従って 3 日〜1 週間ペースに調整できる。
  - 1 件の失敗がバッチ全体を止めないよう、失敗は `check_log` に記録して継続する。
- 実装の最初に、Comic Walker の詳細ページ 1 件を Worker から fetch して `次回更新予定日` が取れるか確認するスパイクを入れる（Workers の共有出口 IP が拒否されないことの確認）。

## ブックマークレットと認証

- `/bookmarklet` で `javascript:window.open('https://<worker-host>/capture?url=...&title=...')` を配布する。`/capture` で URL（＋必要ならタイトル）から作品を照合し、既存なら「読んだ」、未登録なら「新規登録」を確認付きで実行する。ページ内から直接 fetch しないため CORS／混合コンテンツの問題がなく、拡張のインストールも不要。
- 公開 URL へのアクセス制御として、環境変数 `PASSCODE` と署名付き Cookie（HMAC／Web Crypto）による簡易ログインを入れる。API も同じ Cookie を要求する。ブックマークレットで開く `/capture` もログイン済みセッションを利用する。

## 画面 / 機能

- メイン一覧: 次回更新日でグループ化（今日／明日／今週／以降／更新未定／更新なさそう／読了）。`12/25?` 表示、遅延バッジ、[読んだ] [開く] [編集] [再チェック]。
- 今日の更新バナー: `/new` の当日分をハイライト（作品データは変更しない）。
- フィルタ: 状態・プラグイン・★・検索。
- 追加／編集／削除（アーカイブ／完全削除）。周期設定 UI。
- 設定: 更新日モード（全体既定・作品別）、自動チェック間隔・ON/OFF、URL 自動更新、遅延判定サイクル数。
- プラグイン確認画面: URL を貼ると `match`／`extractWorkId`／`fetchWork` の結果を表示（新サイト追加時のデバッグ用）。
- **HTML/CSS は `web/src/*.slm`＋`web/src/style.styl` が編集元**。`pnpm build`（または `pnpm watch`）で `web/dist` を生成し、Workers Static Assets として配信する。見た目の調整はサーバーコードを触らず `web/src` のみで完結する。

## 段階

- **プロトタイプ**: `web/src` の `.slm`／`.styl` とビルドスクリプトで、モックデータを使った全画面の静的 HTML を作る（実装前に見た目を確認）。
- **第一段階**: コア全体＋`manual`＋`comic-walker` プラグイン＋MD 初回インポート＋ブックマークレット＋認証＋設定画面。他サイト作品は `manual` として登録し日付・周期を手動管理。
- **第二段階**: `src/plugins/` に 1 ファイルずつ追加して他サイトへ拡張（コア無変更）。

## 実装者に委ねる判断

- 具体的な HTTP ルート詳細・UI の細部
- 削除確認やエラー表示の細部、D1 バックアップ方式（`wrangler d1 export`）
