CREATE TABLE IF NOT EXISTS works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  url TEXT NOT NULL,
  check_url TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'undecided',
  next_update_date TEXT,
  date_confidence TEXT,
  date_source TEXT,
  date_mode TEXT NOT NULL DEFAULT 'inherit',
  cadence_json TEXT,
  cadence_anchor TEXT,
  last_episode_label TEXT,
  last_episode_date TEXT,
  last_episode_url TEXT,
  read_up_to TEXT,
  unread_note TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  starred INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT,
  last_check_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(plugin_id, external_id)
);

CREATE TABLE IF NOT EXISTS update_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  episode_id TEXT NOT NULL DEFAULT '',
  episode_date TEXT NOT NULL,
  episode_label TEXT NOT NULL DEFAULT '',
  episode_url TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  observed_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT,
  UNIQUE(work_id, episode_id)
);

CREATE TABLE IF NOT EXISTS check_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  checked_at TEXT NOT NULL DEFAULT (datetime('now')),
  plugin_id TEXT NOT NULL,
  result_json TEXT,
  error TEXT,
  applied INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS check_queue (
  work_id INTEGER PRIMARY KEY REFERENCES works(id) ON DELETE CASCADE,
  due_at TEXT NOT NULL
);

-- 過去話の一括公開予定（連載・公開日ごとに1行）
CREATE TABLE IF NOT EXISTS scheduled_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  release_date TEXT NOT NULL,
  episode_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(work_id, release_date)
);

CREATE INDEX IF NOT EXISTS idx_update_events_unread ON update_events(read_at, episode_date);
CREATE INDEX IF NOT EXISTS idx_check_queue_due ON check_queue(due_at);
