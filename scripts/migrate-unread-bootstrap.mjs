// 既存D1に対して、インポート時の last_episode_date 初期化と誤登録された未読の整理を行うSQL。
//   node scripts/migrate-unread-bootstrap.mjs > /tmp/bootstrap.sql
//   pnpm exec wrangler d1 execute comic-checker --remote --file /tmp/bootstrap.sql
export function bootstrapSql() {
  return [
    "-- インポート済みで last_episode_date が空の作品に、実行時点の日本日付を設定する",
    "UPDATE works SET last_episode_date = date('now', '+9 hours') WHERE last_episode_date IS NULL;",
    "-- 初回チェックの14日スキャンで誤って未読化された既存イベントを既読にする",
    "UPDATE update_events SET read_at = datetime('now') WHERE read_at IS NULL;",
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(bootstrapSql());
}
