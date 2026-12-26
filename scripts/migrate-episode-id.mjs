// 既存D1の update_events を episode_id ベースの一意制約へ移行するSQLを出力する。
//   node scripts/migrate-episode-id.mjs > /tmp/episode-id.sql
//   pnpm exec wrangler d1 execute comic-checker --remote --file /tmp/episode-id.sql
//
// 旧テーブルを直接 ALTER せず v2 テーブルへ統合コピーするため、何度実行しても冪等。
const EPISODE_ID_EXPR = `COALESCE(NULLIF(CASE
  WHEN instr(episode_url, '/episodes/') > 0 AND instr(episode_url, '?') > instr(episode_url, '/episodes/')
  THEN substr(episode_url, instr(episode_url, '/episodes/') + 10,
              instr(episode_url, '?') - instr(episode_url, '/episodes/') - 10)
  ELSE '' END, ''), work_id || ':' || episode_date || ':' || episode_label)`;

export function migrationSql() {
  return [
    'CREATE TABLE IF NOT EXISTS update_events_v2 (',
    '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
    '  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,',
    "  episode_id TEXT NOT NULL DEFAULT '',",
    '  episode_date TEXT NOT NULL,',
    "  episode_label TEXT NOT NULL DEFAULT '',",
    "  episode_url TEXT NOT NULL DEFAULT '',",
    "  thumbnail_url TEXT NOT NULL DEFAULT '',",
    "  observed_at TEXT NOT NULL DEFAULT (datetime('now')),",
    '  read_at TEXT,',
    '  UNIQUE(work_id, episode_id)',
    ');',
    'INSERT OR IGNORE INTO update_events_v2',
    '  (id, work_id, episode_id, episode_date, episode_label, episode_url, thumbnail_url, observed_at, read_at)',
    'SELECT MIN(id), work_id, ' + EPISODE_ID_EXPR + ', MIN(episode_date), MAX(episode_label),',
    '  MAX(episode_url), MAX(thumbnail_url), MIN(observed_at), MAX(read_at)',
    'FROM update_events GROUP BY work_id, ' + EPISODE_ID_EXPR + ';',
    'DROP TABLE update_events;',
    'ALTER TABLE update_events_v2 RENAME TO update_events;',
    'CREATE INDEX IF NOT EXISTS idx_update_events_unread ON update_events(read_at, episode_date);',
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(migrationSql());
}
