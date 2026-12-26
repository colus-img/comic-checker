# コミック更新チェック

`docs/Anime.md` での手運用を置き換える、Webコミックの更新チェック＆未読管理アプリです。Cloudflare Workers 無料枠（Workers ＋ D1 ＋ Cron ＋ Static Assets）で動きます。

## 技術スタック

| 層 | 技術 |
|---|---|
| ランタイム | Cloudflare Workers（Free）／Static Assets |
| DB | Cloudflare D1（SQLite 互換） |
| 定期実行 | Cron Triggers（`*/15 * * * *`、1回あたり最大8作品ずつ分割） |
| HTML | slm-neo（`web/src/*.slm`） |
| CSS | Stylus（`web/src/style.styl`） |
| フロント JS | 素の ESM（`web/src/app.js`） |
| テスト | `node:test` ＋ `node:sqlite` による D1 互換フェイク |

依存はすべて devDependencies（`slm-neo`, `stylus`, `wrangler`）です。

## 初回セットアップ

```bash
pnpm install
pnpm build
pnpm test
```

1. 設定ファイルの雛形をコピーし、D1 データベースを作成して ID を書き込みます。`wrangler.toml` は `.gitignore` 済みなので、実IDがリポジトリに入ることはありません。

```bash
cp wrangler.example.toml wrangler.toml
pnpm exec wrangler d1 create comic-checker
# 出力された database_id を wrangler.toml の REPLACE_WITH_D1_DATABASE_ID と差し替える
```

2. スキーマを適用します。

```bash
pnpm exec wrangler d1 execute comic-checker --remote --file src/db/schema.sql
```

3. アクセス用のパスコードを設定します（公開 URL のため必須）。

```bash
pnpm exec wrangler secret put CC_PASSCODE
```

4. `docs/Anime.md` を取り込みます（読み取り専用・1回のみ）。

```bash
node scripts/import.mjs --preview   # 件数と状態内訳を確認
node scripts/import.mjs --commit    # D1 へ投入（再実行しても重複しません）
```

5. デプロイします。

```bash
pnpm deploy
```

> **ローカル開発について**: `wrangler dev`（workerd）は macOS 13.5+ が必要です。macOS 12 ではローカル起動できないため、`pnpm test`（D1 互換フェイク）と `pnpm build` で検証し、デプロイ先で動作確認します。

> **GitHub連携（自動デプロイ）について**: CloudflareのWorkers Buildsを使う場合は、ビルド変数に `D1_DATABASE_ID` を登録し、ビルドコマンドでテンプレートから設定を生成します。
>
> ```bash
> sed "s/REPLACE_WITH_D1_DATABASE_ID/$D1_DATABASE_ID/" wrangler.example.toml > wrangler.toml
> pnpm install --frozen-lockfile && pnpm build
> ```
>
> デプロイコマンドは `pnpm exec wrangler deploy` です。D1の作成・スキーマ適用・`CC_PASSCODE`登録・初回インポートは、自動デプロイでも初回だけ手動で行います。

## 見た目の調整

編集するのは **`web/src/` だけ**です。サーバー側のコードを触る必要はありません。

- `web/src/style.styl` — 先頭の `$bg` / `$accent` / `$radius` などの変数で色・余白をまとめて変更できます。
- `web/src/*.slm` — 画面の骨格と[rowテンプレート](web/src/index.slm)（`template#work-row-template` など）を編集できます。
- `web/src/app.js` — API からデータを取得して各行を描画します。

```bash
pnpm watch    # web/src の変更を監視して web/dist へ自動再生成
pnpm build    # 1回だけ生成（deploy 前に自動実行）
```

`web/dist/` が Cloudflare の Static Assets として配信されます。

## ブラウザ拡張の代わり：ブックマークレット

`/bookmarklet` を開き、「★ このコミックを読んだ」をブックマークバーへドラッグします。コミックのページでクリックすると `/capture?url=...&title=...` が開き、登録済みなら「読んだ」、未登録なら「新規登録」を確認できます。拡張のインストールも CORS 設定も不要です。

## 未読の更新（溜まっている分）

忙しくてチェックできなかった期間も、**「今日」の上に 12/22 → 12/20 → 12/15 と古い日付が積み上がる**形で表示されます。

- Cron が毎日 `/new` を取得し、`update_events` に観測した話を日付ごとに記録します。
- Comic Walker の詳細ページは `__NEXT_DATA__` に全話の `updateDate`／タイトル／サムネイルが含まれるため、1週間空けても正確に未読を復元できます。
- 「読んだ」は **話ごと／作品ごと** に押せます。`next_update_date`（次回の予定）とは別に管理されます。

## 更新日の扱い

- **date モード（既定）**: サイトが明記した「次回更新予定日」をそのまま使います。Comic Walker は曜日メモの有無にかかわらずこちらで解釈します。
- **cadence モード**: プラグインが日付を返さない場合、編集ダイアログで設定した周期（毎週／隔週／第N曜日／毎月N日／N日周期／変動）から `?` 付きの推定日を計算します。全体設定と作品別設定を切り替えられます。隔週の場合は曜日と「基準日（直近の実際の更新日）」を指定します。
- **手動日付とモード**: `date` モードでは手動で入れた日付（「手動」タグ）が最優先で自動更新されません（休載時に先の日付を置く用途）。`cadence` モードでは出所に関わらず周期から次回予定日（「推定」／`?`）を計算します。プラグイン未対応の連載は、周期が計算できるときだけ「読んだ」が表示され、未設定なら「更新周期未設定」と表示します。
- **手動日付が最優先**: 手で入力した日付は自動チェック・再推定で上書きされません。上書きする場合は「再チェック」から明示的に「再取得」します。
- **状態の自動降格**: 時間経過では降格せず、プラグインが明示的に「完結」「次回未定」を返したときだけ変更します。推定日が遅れている場合は「更新が遅れている」バッジを出します。

## 新しいコミックサイトを追加する（第二段階）

コアを変更せず、プラグインを1枚足すだけで対応できます。

1. [src/plugins/_template.mjs](src/plugins/_template.mjs) を `src/plugins/<site-id>.mjs` にコピーします。
2. `id`, `name`, `match(url)`, `extractWorkId(url)`, `fetchWork(work, ctx)` を実装します。返すのは「観測できた事実」（次回更新日・最新話・サムネイル・話一覧など）だけです。推定日計算と DB 保存はコアが行います。
3. [src/core/plugins.mjs](src/core/plugins.mjs) の `loadPlugins()` に1行追加します。
4. `/plugins` 確認画面（または `POST /api/plugins/test`）で URL を貼って判定を確認します。

1話ごとに URL が変わるサイトは `resolveCheckUrl` で連載URL／第1話URLを返すと、`url`（読む用）と `check_url`（チェック用）を分けて扱えます。

## 設計・計画

- [設計ドキュメント](docs/superpowers/specs/2026-12-23-web-comic-checker-design.md)
- [実装計画](docs/superpowers/plans/2026-12-23-web-comic-checker.md)
