import test from 'node:test';
import assert from 'node:assert/strict';
import { collectBacklogRows } from '../web/src/backlog.js';

const pluginIds = new Set(['comic-walker']);

test('collectBacklogRows merges observed events and past-due manual-plugin works by date', () => {
  const events = [
    { id: 10, work_id: 1, episode_date: '2026-12-22', episode_label: '第35話③', episode_url: 'https://example.com/e1' },
  ];
  const works = [
    { id: 1, title: '皇帝の薬膳妃', plugin_id: 'comic-walker', state: 'scheduled', next_update_date: '2026-12-29', memo: '火 / 12/22', starred: 0 },
    { id: 2, title: 'なとりとしずは', plugin_id: 'www.sunday-webry.com', has_plugin: false, state: 'scheduled', next_update_date: '2026-12-20', memo: '隔週火 / 11o話→12/22?', date_source: 'import', date_confidence: 'confirmed', starred: 1 },
    { id: 3, title: '今日の作品', plugin_id: 'www.sunday-webry.com', has_plugin: false, state: 'scheduled', next_update_date: '2026-12-27', memo: '' },
    { id: 4, title: '更新未定', plugin_id: 'www.sunday-webry.com', has_plugin: false, state: 'undecided', next_update_date: null, memo: '' },
    { id: 5, title: 'CWの期限切れ', plugin_id: 'comic-walker', state: 'scheduled', next_update_date: '2026-12-15', memo: '' },
  ];
  const rows = collectBacklogRows(events, works, '2026-12-27', pluginIds);
  assert.deepEqual(rows.map((r) => [r.kind, r.sortDate, r.title]), [
    ['work', '2026-12-20', 'なとりとしずは'],
    ['event', '2026-12-22', '皇帝の薬膳妃'],
  ]);
  assert.equal(rows[0].work.starred, 1);
  assert.equal(rows[1].event.episode_label, '第35話③');
  assert.equal(rows[1].work.memo, '火 / 12/22');
});

test('collectBacklogRows ignores events on or after today', () => {
  const rows = collectBacklogRows(
    [{ id: 1, work_id: 1, episode_date: '2026-12-27', episode_label: '第1話' }],
    [], '2026-12-27', pluginIds,
  );
  assert.equal(rows.length, 0);
});
