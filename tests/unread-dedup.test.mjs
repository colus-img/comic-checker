import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { deriveEpisodeId } from '../src/core/helpers.mjs';
import { recordEpisodes } from '../src/core/works.mjs';
import { runDailyNew } from '../src/core/scheduler.mjs';
import { migrationSql } from '../scripts/migrate-episode-id.mjs';

const NOW = new Date('2026-12-23T03:00:00Z'); // JST 2026-12-23
const TODAY = '2026-12-23';

const makeWork = (db) => db.insertWork({
  title: '皇帝の薬膳妃', plugin_id: 'comic-walker', external_id: 'KC_000264_S',
  url: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest',
  state: 'scheduled',
});

test('deriveEpisodeId extracts the Comic Walker episode code from URL', () => {
  assert.equal(
    deriveEpisodeId({ episodeUrl: 'https://comic-walker.com/detail/KC_000264_S/episodes/KC_0002640003600031_E?episodeType=latest' }),
    'KC_0002640003600031_E',
  );
  assert.equal(deriveEpisodeId({ episodeId: 'KC_0002640003600031_E' }), 'KC_0002640003600031_E');
  assert.equal(deriveEpisodeId({ episodeDate: '2026-12-22', episodeLabel: '第35話③' }), '2026-12-22:第35話③');
});

test('same episode from /new and detail is one row; detail info wins and read_at is preserved', async () => {
  const db = createDb(createFakeD1());
  const work = await makeWork(db);
  const plugins = new Map([['comic-walker', { id: 'comic-walker', name: 'CW', match: () => true, extractWorkId: () => 'KC_000264_S', async fetchNewUpdates() { return []; } }]]);
  const item = {
    code: 'KC_000264_S',
    episodeId: 'KC_0002640003600031_E',
    episodeDate: TODAY,
    episodeLabel: '第35話③',
    episodeUrl: 'https://comic-walker.com/detail/KC_000264_S/episodes/KC_0002640003600031_E?episodeType=latest',
    thumbnailUrl: 'https://cdn.example.com/new.jpg',
  };

  await runDailyNew(db, plugins, NOW, [item]);
  let rows = await db.listUnreadEvents();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].episode_id, 'KC_0002640003600031_E');
  assert.equal(rows[0].episode_label, '第35話③');

  // /new がもう一度来ても上書きせず既読化も戻さない
  await runDailyNew(db, plugins, NOW, [item]);
  await db.markEventsRead(work.id, TODAY);
  assert.equal((await db.listUnreadEvents()).length, 0);

  await runDailyNew(db, plugins, NOW, [item]);
  assert.equal((await db.listUnreadEvents()).length, 0);

  // 詳細ページの正式タイトルで上書きされるが、read_at は既読のまま
  await recordEpisodes(db, work.id, [{
    ...item,
    episodeLabel: '第35話③　かぜ',
    thumbnailUrl: 'https://cdn.example.com/detail.jpg',
  }]);
  const all = await db.raw.prepare('SELECT * FROM update_events').bind().all();
  assert.equal(all.results.length, 1);
  assert.equal(all.results[0].episode_label, '第35話③　かぜ');
  assert.equal(all.results[0].thumbnail_url, 'https://cdn.example.com/detail.jpg');
  assert.ok(all.results[0].read_at);
});

test('two different episodes on the same date remain distinct rows', async () => {
  const db = createDb(createFakeD1());
  const work = await makeWork(db);
  await db.recordUpdateEvent({
    work_id: work.id, episode_id: 'KC_0002640003600011_E',
    episode_date: '2026-12-22', episode_label: '第35話①',
  });
  await db.recordUpdateEvent({
    work_id: work.id, episode_id: 'KC_0002640003600021_E',
    episode_date: '2026-12-22', episode_label: '第35話②',
  });
  assert.equal((await db.listUnreadEvents()).length, 2);
});

test('episode_id migration SQL is idempotent and merges duplicates keeping read status', () => {
  const d1 = createFakeD1();
  // 旧スキーマを再現して migrate SQL の適用先を作る
  d1.exec(`
    DROP TABLE update_events;
    CREATE TABLE update_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      work_id INTEGER NOT NULL,
      episode_date TEXT NOT NULL,
      episode_label TEXT NOT NULL DEFAULT '',
      episode_url TEXT NOT NULL DEFAULT '',
      thumbnail_url TEXT NOT NULL DEFAULT '',
      observed_at TEXT NOT NULL DEFAULT (datetime('now')),
      read_at TEXT,
      UNIQUE(work_id, episode_date, episode_label)
    );
  `);
  d1.exec(`
    INSERT INTO works (id, title, plugin_id, external_id, url, state)
    VALUES (1, '皇帝の薬膳妃', 'comic-walker', 'KC_000264_S', 'https://comic-walker.com/detail/KC_000264_S', 'scheduled');
    INSERT INTO update_events (work_id, episode_date, episode_label, episode_url) VALUES
      (1, '2026-12-22', '第35話③', 'https://comic-walker.com/detail/KC_000264_S/episodes/KC_0002640003600031_E?episodeType=latest'),
      (1, '2026-12-22', '第35話③　かぜ', 'https://comic-walker.com/detail/KC_000264_S/episodes/KC_0002640003600031_E?episodeType=latest');
    UPDATE update_events SET read_at = datetime('now') WHERE id = 1;
  `);
  const sql = migrationSql();
  d1.exec(sql);
  d1.exec(sql);
  const rows = d1.prepare('SELECT * FROM update_events').bind().all().results;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].episode_id, 'KC_0002640003600031_E');
  assert.ok(rows[0].read_at);
});
