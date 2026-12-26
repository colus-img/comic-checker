import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { todayIso, parseSlashDate } from '../src/core/helpers.mjs';

test('createFakeD1 applies schema and DbApi inserts and reads a work', async () => {
  const db = createDb(createFakeD1());
  const inserted = await db.insertWork({
    title: '皇帝の薬膳妃',
    plugin_id: 'comic-walker',
    external_id: 'KC_000264_S',
    url: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest',
    check_url: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest',
    thumbnail_url: 'https://cdn.comic-walker.com/example.jpg',
    state: 'scheduled',
    next_update_date: '2026-12-29',
    date_confidence: 'confirmed',
    date_source: 'plugin',
    date_mode: 'inherit',
    starred: 0,
  });
  const work = await db.getWork(inserted.id);
  assert.equal(work.title, '皇帝の薬膳妃');
  assert.equal(work.next_update_date, '2026-12-29');
});

test('settings can be written and read with a fallback', async () => {
  const db = createDb(createFakeD1());
  assert.equal(await db.getSetting('check_interval_days', '3'), '3');
  await db.setSetting('check_interval_days', '5');
  assert.equal(await db.getSetting('check_interval_days', '3'), '5');
});

test('parseSlashDate resolves yearless MM/DD and todayIso formats local date', () => {
  assert.equal(parseSlashDate('12/22', 2026), '2026-12-22');
  assert.equal(parseSlashDate('1/5', 2027), '2027-01-05');
  assert.equal(parseSlashDate('火 12/22', 2026), '2026-12-22');
  assert.equal(todayIso(new Date(2026, 11, 23)), '2026-12-23');
});

test('todayIso uses Japan date even when UTC is still previous day', () => {
  assert.equal(todayIso(new Date('2026-12-22T16:00:00Z')), '2026-12-23');
  assert.equal(todayIso(new Date('2026-12-23T14:59:00Z')), '2026-12-23');
});

test('update_events record, list unread and mark read', async () => {
  const db = createDb(createFakeD1());
  const work = await db.insertWork({
    title: 'テスト作品', plugin_id: 'manual', external_id: 'https://example.com',
    url: 'https://example.com', state: 'scheduled',
  });
  await db.recordUpdateEvent({ work_id: work.id, episode_id: 'E2', episode_date: '2026-12-15', episode_label: '第35話②' });
  await db.recordUpdateEvent({ work_id: work.id, episode_id: 'E3', episode_date: '2026-12-22', episode_label: '第35話③' });
  assert.equal((await db.listUnreadEvents()).length, 2);
  await db.markEventsRead(work.id, '2026-12-22');
  assert.equal((await db.listUnreadEvents()).length, 0);
});
