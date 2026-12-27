import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { loadPlugins } from '../src/core/plugins.mjs';
import { runCronBatch, runDailyNew, matchCapture } from '../src/core/scheduler.mjs';

const NOW = new Date(2026, 11, 23);

const stubPlugins = (calls = []) => new Map([
  ['manual', loadPlugins().get('manual')],
  ['comic-walker', {
    id: 'comic-walker', name: 'CW',
    match: (url) => url.hostname === 'comic-walker.com',
    extractWorkId: (url) => url.pathname.match(/(KC_[A-Za-z0-9_]+)/)?.[1] || null,
    async fetchWork(work) {
      calls.push(work.id);
      return { nextUpdateDate: '2027-01-05', latestEpisode: '第2話', episodes: [] };
    },
    async fetchNewUpdates() { return []; },
  }],
]);

const makeWork = (db, code, state = 'scheduled') => db.insertWork({
  title: `作品 ${code}`,
  plugin_id: 'comic-walker',
  external_id: code,
  url: `https://comic-walker.com/detail/${code}?episodeType=latest`,
  check_url: `https://comic-walker.com/detail/${code}?episodeType=latest`,
  state,
  next_update_date: '2026-12-25',
  cadence_anchor: '2026-12-22',
});

test('runDailyNew keeps only today items and does not mutate works', async () => {
  const db = createDb(createFakeD1());
  const work = await makeWork(db, 'KC_000264_S');
  const items = [
    { code: 'KC_000264_S', title: '皇帝の薬膳妃', episodeLabel: '第35話③', episodeDate: '2026-12-23', episodeUrl: 'https://example.com/e1' },
    { code: 'KC_999999_S', title: '未登録作品', episodeLabel: '第1話', episodeDate: '2026-12-23', episodeUrl: 'https://example.com/e2', isNewSerialization: true },
    { code: 'KC_000264_S', title: '皇帝の薬膳妃', episodeLabel: '第35話②', episodeDate: '2026-12-22', episodeUrl: 'https://example.com/e0' },
  ];
  const { todayItems, rawCount } = await runDailyNew(db, stubPlugins(), NOW, items);
  assert.equal(rawCount, 3);
  assert.equal(todayItems.length, 2);
  assert.equal(todayItems[0].episodeDate, '2026-12-23');
  const unchanged = await db.getWork(work.id);
  assert.equal(unchanged.next_update_date, '2026-12-25');
  assert.equal(unchanged.cadence_anchor, '2026-12-22');
  assert.equal((await db.listUnreadEvents()).length, 1);
  assert.equal(await db.getSetting('last_daily_new'), '2026-12-23');
  assert.equal(todayItems[0].registered, true);
  assert.equal(todayItems[1].registered, false);
});

test('runCronBatch respects maxWorks, due_at and state, and schedules next due date', async () => {
  const db = createDb(createFakeD1());
  const calls = [];
  const w1 = await makeWork(db, 'KC_000001_S');
  const w2 = await makeWork(db, 'KC_000002_S', 'undecided');
  await makeWork(db, 'KC_000003_S', 'completed');
  await db.setDueAt(w1.id, '2026-12-20');
  await db.setDueAt(w2.id, '2026-12-20');
  await db.setSetting('check_interval_days', '3');

  const result = await runCronBatch(db, stubPlugins(calls), NOW, { maxWorks: 1 });
  assert.equal(result.processed, 1);
  assert.equal(result.errors.length, 0);
  assert.equal(calls.length, 1);
  const due = await db.raw.prepare('SELECT * FROM check_queue WHERE work_id = ?').bind(w1.id).first();
  assert.equal(due.due_at, '2026-12-26');
  const w2Due = await db.raw.prepare('SELECT * FROM check_queue WHERE work_id = ?').bind(w2.id).first();
  assert.equal(w2Due.due_at, '2026-12-20');

  const second = await runCronBatch(db, stubPlugins(calls), NOW, { maxWorks: 8 });
  assert.equal(second.processed, 1);
  assert.equal(calls.length, 2);
});

test('runDailyNew does not mark the day done when fetching /new fails', async () => {
  const db = createDb(createFakeD1());
  const plugins = new Map([
    ['manual', loadPlugins().get('manual')],
    ['comic-walker', { id: 'comic-walker', name: 'CW', match: () => true, extractWorkId: () => null, async fetchNewUpdates() { throw new Error('blocked'); } }],
  ]);
  const { errors } = await runDailyNew(db, plugins, NOW);
  assert.equal(errors.length, 1);
  assert.equal(await db.getSetting('last_daily_new'), null);
});

test('runDailyNew reuses the cache instead of refetching /new on every call', async () => {
  const db = createDb(createFakeD1());
  await makeWork(db, 'KC_000264_S');
  await db.setSetting('last_daily_new', '2026-12-23');
  await db.recordUpdateEvent({ work_id: 1, episode_date: '2026-12-23', episode_label: '第35話③', episode_url: 'https://example.com/e1' });
  let fetched = 0;
  const plugins = new Map([
    ['manual', loadPlugins().get('manual')],
    ['comic-walker', { id: 'comic-walker', name: 'CW', match: () => true, extractWorkId: () => null, async fetchNewUpdates() { fetched++; return []; } }],
  ]);
  const { todayItems, cached } = await runDailyNew(db, plugins, NOW);
  assert.equal(fetched, 0);
  assert.equal(cached, true);
  assert.equal(todayItems.length, 1);
  assert.equal(todayItems[0].episodeDate, '2026-12-23');
});

test('runDailyNew force option refetches even when today was already recorded', async () => {
  const db = createDb(createFakeD1());
  await makeWork(db, 'KC_000264_S');
  await db.setSetting('last_daily_new', '2026-12-23');
  let fetched = 0;
  const plugins = new Map([
    ['manual', loadPlugins().get('manual')],
    ['comic-walker', {
      id: 'comic-walker', name: 'CW', match: () => true, extractWorkId: () => null,
      async fetchNewUpdates() {
        fetched++;
        return [{ code: 'KC_000264_S', episodeId: 'E1', episodeDate: '2026-12-23', episodeLabel: '第35話③', episodeUrl: 'https://example.com/e1' }];
      },
    }],
  ]);
  const forced = await runDailyNew(db, plugins, NOW, null, { force: true });
  assert.equal(fetched, 1);
  assert.equal(forced.todayItems.length, 1);
  assert.equal((await db.listUnreadEvents()).length, 1);
});

test('runDailyNew reports plugin fetch errors via errors array and console.error', async () => {
  const db = createDb(createFakeD1());
  const origError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const plugins = new Map([
      ['manual', loadPlugins().get('manual')],
      ['comic-walker', { id: 'comic-walker', name: 'CW', match: () => true, extractWorkId: () => null, async fetchNewUpdates() { throw new Error('edge blocked'); } }],
    ]);
    const result = await runDailyNew(db, plugins, NOW, null, { force: true });
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0].error, /edge blocked/);
    assert.ok(logged.some((l) => l.includes('edge blocked')));
  } finally {
    console.error = origError;
  }
});

test('runDailyNew catches unexpected DB errors instead of throwing 500', async () => {
  const db = createDb(createFakeD1());
  await makeWork(db, 'KC_000264_S');
  const broken = { ...db, recordUpdateEvent: async () => { throw new Error('no such column: episode_id'); } };
  const origError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const result = await runDailyNew(broken, stubPlugins(), NOW, [
      { code: 'KC_000264_S', episodeId: 'E1', episodeDate: '2026-12-23', episodeLabel: '第35話③', episodeUrl: 'https://example.com/e1' },
    ]);
    assert.equal(result.fatal, true);
    assert.match(result.errors[0].error, /no such column: episode_id/);
    assert.ok(logged.some((l) => l.includes('no such column: episode_id')));
  } finally {
    console.error = origError;
  }
});

test('matchCapture finds registered works and returns a candidate for unknown URLs', async () => {
  const db = createDb(createFakeD1());
  const work = await makeWork(db, 'KC_000264_S');
  const plugins = stubPlugins();

  const found = await matchCapture(db, plugins, work.url, '【第35話】皇帝の薬膳妃');
  assert.equal(found.work.id, work.id);

  const missing = await matchCapture(db, plugins, 'https://comic-walker.com/detail/KC_999999_S', '新しい作品');
  assert.equal(missing.work, null);
  assert.equal(missing.candidate.externalId, 'KC_999999_S');
  assert.equal(missing.candidate.title, '新しい作品');
});
