const WORK_COLUMNS = [
  'title', 'plugin_id', 'external_id', 'url', 'check_url', 'thumbnail_url',
  'state', 'next_update_date', 'date_confidence', 'date_source', 'date_mode',
  'cadence_json', 'cadence_anchor', 'last_episode_label', 'last_episode_date',
  'last_episode_url', 'read_up_to', 'unread_note', 'memo', 'starred',
  'last_checked_at', 'last_check_error',
];

const EVENT_COLUMNS = [
  'work_id', 'episode_id', 'episode_date', 'episode_label', 'episode_url', 'thumbnail_url',
];

const pick = (obj, columns) => {
  const entries = Object.entries(obj).filter(([k, v]) => columns.includes(k) && v !== undefined);
  return { keys: entries.map(([k]) => k), values: entries.map(([, v]) => v) };
};

export function createDb(d1) {
  const all = async (sql, ...params) => (await d1.prepare(sql).bind(...params).all()).results;
  const first = async (sql, ...params) => d1.prepare(sql).bind(...params).first();
  const run = async (sql, ...params) => d1.prepare(sql).bind(...params).run();

  return {
    raw: d1,
    getWork: (id) => first('SELECT * FROM works WHERE id = ?', id),
    async listWorks(filter = {}) {
      const clauses = [];
      const params = [];
      if (filter.state) { clauses.push('state = ?'); params.push(filter.state); }
      if (filter.plugin_id) { clauses.push('plugin_id = ?'); params.push(filter.plugin_id); }
      if (filter.starred) clauses.push('starred = 1');
      if (filter.q) {
        clauses.push('(title LIKE ? OR memo LIKE ? OR unread_note LIKE ?)');
        const like = `%${filter.q}%`;
        params.push(like, like, like);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      return all(
        `SELECT * FROM works ${where} ORDER BY CASE state ` +
        "WHEN 'scheduled' THEN 0 WHEN 'undecided' THEN 1 WHEN 'unlikely' THEN 2 ELSE 3 END, " +
        'next_update_date ASC, title ASC',
        ...params,
      );
    },
    async insertWork(work) {
      const { keys, values } = pick(work, WORK_COLUMNS);
      const sql = `INSERT INTO works (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`;
      return first(sql, ...values);
    },
    async updateWork(id, patch) {
      const { keys, values } = pick(patch, WORK_COLUMNS);
      if (!keys.length) return this.getWork(id);
      const sets = [...keys.map((k) => `${k} = ?`), "updated_at = datetime('now')"];
      return first(`UPDATE works SET ${sets.join(', ')} WHERE id = ? RETURNING *`, ...values, id);
    },
    async deleteWork(id) {
      const res = await run('DELETE FROM works WHERE id = ?', id);
      return Number(res.changes ?? 0) > 0;
    },
    async getSetting(key, fallback = null) {
      const row = await first('SELECT value FROM settings WHERE key = ?', key);
      return row ? row.value : fallback;
    },
    async setSetting(key, value) {
      await run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        key, String(value),
      );
    },
    async appendCheckLog(row) {
      return first(
        'INSERT INTO check_log (work_id, plugin_id, result_json, error, applied) VALUES (?, ?, ?, ?, ?) RETURNING *',
        row.work_id, row.plugin_id, row.result_json ?? null, row.error ?? null, row.applied ? 1 : 0,
      );
    },
    async listDueWorks(now, limit = 10) {
      return all(
        "SELECT w.* FROM check_queue q JOIN works w ON w.id = q.work_id " +
        "WHERE q.due_at <= ? AND w.state IN ('scheduled', 'undecided') AND w.plugin_id <> 'manual' " +
        'ORDER BY q.due_at ASC LIMIT ?',
        now, limit,
      );
    },
    async setDueAt(workId, dueAt) {
      await run(
        'INSERT INTO check_queue (work_id, due_at) VALUES (?, ?) ' +
        'ON CONFLICT(work_id) DO UPDATE SET due_at = excluded.due_at',
        workId, dueAt,
      );
    },
    async recordUpdateEvent(event, { updateExisting = true } = {}) {
      const { keys, values } = pick(event, EVENT_COLUMNS);
      const conflict = updateExisting
        ? 'ON CONFLICT(work_id, episode_id) DO UPDATE SET ' +
          'episode_label = excluded.episode_label, ' +
          'episode_url = excluded.episode_url, ' +
          'thumbnail_url = excluded.thumbnail_url'
        : 'ON CONFLICT(work_id, episode_id) DO NOTHING';
      return first(
        `INSERT INTO update_events (${keys.join(', ')}) ` +
        `VALUES (${keys.map(() => '?').join(', ')}) ${conflict} RETURNING *`,
        ...values,
      );
    },
    async markEventsRead(workId, upToDate) {
      await run(
        "UPDATE update_events SET read_at = datetime('now') " +
        'WHERE work_id = ? AND read_at IS NULL AND episode_date <= ?',
        workId, upToDate,
      );
    },
    listUnreadEvents() {
      return all(
        'SELECT e.*, w.title AS work_title, w.plugin_id, w.url AS work_url, ' +
        'w.thumbnail_url AS work_thumbnail_url, w.starred ' +
        'FROM update_events e JOIN works w ON w.id = e.work_id ' +
        'WHERE e.read_at IS NULL ORDER BY e.episode_date ASC, w.title ASC',
      );
    },
    async replaceScheduledReleases(workId, releases = []) {
      const dates = releases.map((r) => r.episodeDate).filter(Boolean);
      await run('DELETE FROM scheduled_releases WHERE work_id = ?', workId);
      for (const r of releases) {
        if (!r.episodeDate) continue;
        await run(
          'INSERT INTO scheduled_releases (work_id, release_date, episode_count) VALUES (?, ?, ?) ' +
          'ON CONFLICT(work_id, release_date) DO UPDATE SET episode_count = excluded.episode_count, ' +
          "updated_at = datetime('now')",
          workId, r.episodeDate, Number(r.episodeCount || 1),
        );
      }
      return dates;
    },
    listScheduledReleases(today) {
      return all(
        'SELECT r.*, w.title, w.url, w.thumbnail_url, w.plugin_id ' +
        'FROM scheduled_releases r JOIN works w ON w.id = r.work_id ' +
        'WHERE r.release_date >= ? ORDER BY r.release_date ASC, w.title ASC',
        today,
      );
    },
  };
}
