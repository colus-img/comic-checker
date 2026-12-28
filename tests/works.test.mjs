import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import {
  markRead, checkWork, setNextDate, recordEpisodes,
  createWork, updateWork, deleteWork, listWorks,
} from '../src/core/works.mjs';
import manual from '../src/plugins/manual.mjs';

const NOW = new Date(2026, 11, 23);

let workSeq = 0;
const makeWork = (db, extra = {}) => db.insertWork({
  title: 'テスト作品',
  plugin_id: 'comic-walker',
  external_id: `KC_${String(++workSeq).padStart(6, '0')}_S`,
  url: 'https://comic-walker.com/detail/KC_000001_S?episodeType=latest',
  state: 'undecided',
  unread_note: '3-11話未読',
  memo: '火 / 12/22',
  ...extra,
});

const pluginMap = (resultOrFn) => {
  const fetchWork = typeof resultOrFn === 'function' ? resultOrFn : async () => resultOrFn;
  return new Map([
    ['manual', manual],
    ['comic-walker', { id: 'comic-walker', name: 'CW', match: () => true, extractWorkId: () => 'KC_000001_S', fetchWork }],
  ]);
};

test('markRead applies plugin observation, keeps memo and marks observed episodes read', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db);
  await db.recordUpdateEvent({ work_id: orig.id, episode_date: '2026-12-15', episode_label: '第1話' });
  const plugins = pluginMap({
    nextUpdateDate: '2026-12-29',
    latestEpisode: '第2話',
    latestEpisodeDate: '2026-12-22',
    latestEpisodeUrl: 'https://comic-walker.com/detail/KC_000001_S/episodes/E2',
    thumbnailUrl: 'https://cdn.example.com/thumb.jpg',
    episodes: [],
  });

  const { work, error } = await markRead(db, plugins, orig.id, NOW);
  assert.equal(error, null);
  assert.equal(work.state, 'scheduled');
  assert.equal(work.next_update_date, '2026-12-29');
  assert.equal(work.date_source, 'plugin');
  assert.equal(work.read_up_to, '第2話');
  assert.equal(work.unread_note, '3-11話未読');
  assert.equal(work.memo, '火 / 12/22');
  assert.equal(work.last_episode_url, 'https://comic-walker.com/detail/KC_000001_S/episodes/E2');
  assert.equal(work.thumbnail_url, 'https://cdn.example.com/thumb.jpg');
  assert.equal((await db.listUnreadEvents()).length, 0);
});

test('cadence mode computes an estimated date when plugin gives none', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    date_mode: 'cadence',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [3] }),
  });
  const plugins = pluginMap({ latestEpisode: '第2話', episodes: [] });
  const { work } = await markRead(db, plugins, orig.id, NOW);
  assert.equal(work.next_update_date, '2026-12-30');
  assert.equal(work.date_confidence, 'estimated');
  assert.equal(work.date_source, 'estimated');
  assert.equal(work.state, 'scheduled');
});

test('manual date survives markRead and checkWork unless allowOverride is true', async () => {
  const db = createDb(createFakeD1());
  const orig = await setNextDate(db, (await makeWork(db)).id, '2026-12-28');
  assert.equal(orig.date_source, 'manual');

  const plugins = pluginMap({ nextUpdateDate: '2027-01-05', latestEpisode: '第2話', episodes: [] });
  const afterRead = await markRead(db, plugins, orig.id, NOW);
  assert.equal(afterRead.work.next_update_date, '2026-12-28');
  const afterCheck = await checkWork(db, plugins, orig.id, NOW);
  assert.equal(afterCheck.work.next_update_date, '2026-12-28');

  const forced = await checkWork(db, plugins, orig.id, NOW, { allowOverride: true });
  assert.equal(forced.work.next_update_date, '2027-01-05');
  assert.equal(forced.work.date_source, 'plugin');
});

test('plugin failure preserves existing date and state and records error in check_log', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, { state: 'scheduled', next_update_date: '2026-12-25', date_source: 'plugin' });
  const plugins = pluginMap(() => { throw new Error('network down'); });

  const { work, result, error } = await checkWork(db, plugins, orig.id, NOW);
  assert.equal(result, null);
  assert.match(error, /network down/);
  assert.equal(work.next_update_date, '2026-12-25');
  assert.equal(work.state, 'scheduled');
  assert.equal(work.last_check_error, 'network down');
  const logs = await db.raw.prepare('SELECT * FROM check_log').bind().all();
  assert.equal(logs.results.length, 1);
  assert.match(logs.results[0].error, /network down/);
});

test('explicit status demotes state, but passed estimated date does not', async () => {
  const db = createDb(createFakeD1());
  const completed = await checkWork(db, pluginMap({ status: 'completed', episodes: [] }), (await makeWork(db)).id, NOW);
  assert.equal(completed.work.state, 'completed');

  const hiatus = await checkWork(db, pluginMap({ status: 'hiatus', episodes: [] }), (await makeWork(db)).id, NOW);
  assert.equal(hiatus.work.state, 'undecided');

  const delayed = await makeWork(db, {
    state: 'scheduled',
    next_update_date: '2026-12-15',
    date_confidence: 'estimated',
    date_source: 'estimated',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [3] }),
  });
  const kept = await checkWork(db, pluginMap({ episodes: [] }), delayed.id, NOW);
  assert.equal(kept.work.state, 'scheduled');
});

test('explicit undecided status clears stale next_update_date in date mode', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    state: 'scheduled', next_update_date: '2026-12-15',
    date_confidence: 'confirmed', date_source: 'plugin',
  });
  const { work } = await checkWork(db, pluginMap({ status: 'undecided', episodes: [] }), orig.id, NOW);
  assert.equal(work.state, 'undecided');
  assert.equal(work.next_update_date, null);
  assert.equal(work.date_source, null);
});

test('cadence estimate takes precedence over explicit undecided status in cadence mode', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    state: 'scheduled', next_update_date: '2026-12-15',
    date_mode: 'cadence',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [3] }),
  });
  const { work } = await checkWork(db, pluginMap({ status: 'undecided', episodes: [] }), orig.id, NOW);
  assert.equal(work.state, 'scheduled');
  assert.equal(work.next_update_date, '2026-12-30');
  assert.equal(work.date_confidence, 'estimated');
});

test('passed estimated date is re-estimated from cadence on check', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    state: 'scheduled',
    next_update_date: '2026-12-15',
    date_confidence: 'estimated',
    date_source: 'estimated',
    date_mode: 'cadence',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [3] }),
  });
  const { work } = await checkWork(db, pluginMap({ episodes: [] }), orig.id, NOW);
  assert.equal(work.next_update_date, '2026-12-30');
  assert.equal(work.date_confidence, 'estimated');
});

test('recordEpisodes accumulates backlog by date without duplicates', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db);
  const episodes = [
    { episodeDate: '2026-12-15', episodeLabel: '第35話②', thumbnailUrl: 'https://cdn.example.com/15.jpg' },
    { episodeDate: '2026-12-22', episodeLabel: '第35話③', thumbnailUrl: 'https://cdn.example.com/22.jpg' },
  ];
  await recordEpisodes(db, orig.id, episodes);
  await recordEpisodes(db, orig.id, episodes);
  const unread = await db.listUnreadEvents();
  assert.equal(unread.length, 2);
  assert.equal(unread[0].episode_date, '2026-12-15');
  assert.equal(unread[0].work_title, 'テスト作品');
  assert.equal(unread[1].episode_date, '2026-12-22');
  assert.equal(unread[1].thumbnail_url, 'https://cdn.example.com/22.jpg');
});

test('checkWork records only episodes newer than the last observed episode', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, { state: 'scheduled', last_episode_date: '2026-12-15', next_update_date: '2026-12-29' });
  const plugins = pluginMap({
    latestEpisode: '第3話',
    latestEpisodeDate: '2026-12-22',
    episodes: [
      { episodeDate: '2026-12-08', episodeLabel: '第1話' },
      { episodeDate: '2026-12-15', episodeLabel: '第2話' },
      { episodeDate: '2026-12-22', episodeLabel: '第3話' },
    ],
  });
  await checkWork(db, plugins, orig.id, NOW);
  const unread = await db.listUnreadEvents();
  assert.equal(unread.length, 1);
  assert.equal(unread[0].episode_date, '2026-12-22');
});

test('first observation with no cutoff records no backlog and seeds last_episode_date', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db);
  const plugins = pluginMap({
    latestEpisode: '第3話',
    latestEpisodeDate: '2026-12-22',
    episodes: [
      { episodeDate: '2025-01-07', episodeLabel: '第1話' },
      { episodeDate: '2026-12-15', episodeLabel: '第2話' },
      { episodeDate: '2026-12-22', episodeLabel: '第3話' },
    ],
  });
  const first = await checkWork(db, plugins, orig.id, NOW);
  assert.equal((await db.listUnreadEvents()).length, 0);
  assert.equal(first.work.last_episode_date, '2026-12-22');

  // 2回目以降は最後の観測日より新しい話だけが未読になる
  const plugins2 = pluginMap({
    latestEpisode: '第4話',
    latestEpisodeDate: '2026-12-29',
    episodes: [
      { episodeDate: '2026-12-22', episodeLabel: '第3話' },
      { episodeDate: '2026-12-29', episodeLabel: '第4話' },
    ],
  });
  await checkWork(db, plugins2, orig.id, new Date(2026, 11, 29));
  const unread = await db.listUnreadEvents();
  assert.equal(unread.length, 1);
  assert.equal(unread[0].episode_date, '2026-12-29');
});

test('manual plugin check is a no-op without recording an error', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, { plugin_id: 'manual', external_id: 'https://example.com/x', state: 'undecided' });
  const plugins = new Map([['manual', manual]]);
  const { work, result, error, skipped } = await checkWork(db, plugins, orig.id, NOW);
  assert.equal(error, null);
  assert.equal(result, null);
  assert.equal(skipped, true);
  assert.equal(work.last_check_error, null);
});

test('checkWork normalizes external_id from URL when plugins resolve it', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    plugin_id: 'comic-walker.com',
    url: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest',
    external_id: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest',
  });
  let seen = null;
  const plugins = new Map([['comic-walker', {
    id: 'comic-walker', name: 'CW',
    match: (url) => url.hostname === 'comic-walker.com',
    extractWorkId: (url) => url.pathname.match(/(KC_[A-Za-z0-9_]+)/)?.[1] || null,
    async fetchWork(work) { seen = work.external_id; return { episodes: [] }; },
  }]]);
  await checkWork(db, plugins, orig.id, NOW);
  assert.equal(seen, 'KC_000264_S');
});

test('cadence advances estimated dates even for manual-plugin works', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    plugin_id: 'www.sunday-webry.com',
    external_id: 'https://www.sunday-webry.com/episode/1',
    url: 'https://www.sunday-webry.com/episode/1',
    date_mode: 'cadence',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [2] }),
    state: 'scheduled',
    next_update_date: '2026-12-15',
    date_confidence: 'estimated',
    date_source: 'estimated',
  });
  const { work, error } = await markRead(db, new Map([['manual', manual]]), orig.id, NOW);
  assert.equal(error, null);
  assert.equal(work.next_update_date, '2026-12-29');
  assert.equal(work.date_confidence, 'estimated');
  assert.equal(work.date_source, 'estimated');
});

test('seeds last_episode_date with check date when plugin lacks episode dates', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db);
  const plugins = pluginMap({ latestEpisode: '第1話', latestEpisodeDate: null, episodes: [] });
  const first = await checkWork(db, plugins, orig.id, NOW);
  assert.equal(first.work.last_episode_date, '2026-12-23');

  const plugins2 = pluginMap({
    latestEpisode: '第2話',
    latestEpisodeDate: '2026-12-29',
    episodes: [{ episodeDate: '2026-12-29', episodeLabel: '第2話' }],
  });
  await checkWork(db, plugins2, orig.id, new Date(2026, 11, 29));
  const unread = await db.listUnreadEvents();
  assert.equal(unread.length, 1);
  assert.equal(unread[0].episode_date, '2026-12-29');
});

test('cadence mode overrides manual date on manual-plugin works', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    plugin_id: 'www.sunday-webry.com',
    external_id: 'https://www.sunday-webry.com/episode/1',
    url: 'https://www.sunday-webry.com/episode/1',
    date_mode: 'cadence',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [2] }),
  });
  await setNextDate(db, orig.id, '2027-01-26');

  const { work } = await markRead(db, new Map([['manual', manual]]), orig.id, NOW);
  assert.equal(work.next_update_date, '2026-12-29');
  assert.equal(work.date_confidence, 'estimated');
  assert.equal(work.date_source, 'estimated');
  assert.equal(work.state, 'scheduled');
});

test('date mode protects manual date on manual-plugin works', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    plugin_id: 'www.sunday-webry.com',
    external_id: 'https://www.sunday-webry.com/episode/1',
    url: 'https://www.sunday-webry.com/episode/1',
    date_mode: 'date',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [2] }),
  });
  await setNextDate(db, orig.id, '2027-01-26');

  const { work } = await markRead(db, new Map([['manual', manual]]), orig.id, NOW);
  assert.equal(work.next_update_date, '2027-01-26');
  assert.equal(work.date_source, 'manual');
  assert.equal(work.state, 'scheduled');
});

test('manual plugin without computable cadence keeps date and never becomes undecided', async () => {
  const db = createDb(createFakeD1());
  const orig = await makeWork(db, {
    plugin_id: 'www.sunday-webry.com',
    external_id: 'https://www.sunday-webry.com/episode/1',
    url: 'https://www.sunday-webry.com/episode/1',
    date_mode: 'cadence',
    cadence_json: JSON.stringify({ type: 'variable' }),
  });
  await setNextDate(db, orig.id, '2026-12-29');

  const { work } = await markRead(db, new Map([['manual', manual]]), orig.id, NOW);
  assert.equal(work.next_update_date, '2026-12-29');
  assert.equal(work.date_source, 'manual');
  assert.equal(work.state, 'scheduled');
});

test('createWork, updateWork, deleteWork and listWorks wrap DbApi', async () => {
  const db = createDb(createFakeD1());
  const created = await createWork(db, { title: '新規作品', plugin_id: 'manual', external_id: 'https://example.com', url: 'https://example.com', state: 'undecided' });
  assert.equal(created.title, '新規作品');
  const updated = await updateWork(db, created.id, { memo: 'メモ更新' });
  assert.equal(updated.memo, 'メモ更新');
  assert.equal((await listWorks(db, { q: '新規' })).length, 1);
  assert.equal(await deleteWork(db, created.id), true);
  assert.equal((await listWorks(db)).length, 0);
});
