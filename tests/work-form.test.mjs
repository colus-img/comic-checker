import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkBody, isManualPlugin, filterBannerItems, filterBacklogEvents,
  canShowManualReadButton, siteLabel,
} from '../web/src/work-form.js';

const form = {
  title: '皇帝の薬膳妃',
  url: 'https://comic-walker.com/detail/KC_000264_S',
  state: 'scheduled',
  date_mode: 'cadence',
  cadence_json: '{"type":"weekly","weekdays":[3]}',
  memo: '火 / 12/22',
  starred: true,
  date: '2026-12-29',
};

test('buildWorkBody omits next_update_date when unchanged', () => {
  const body = buildWorkBody(form, '2026-12-29');
  assert.equal('next_update_date' in body, false);
  assert.equal(body.memo, '火 / 12/22');
  assert.equal(body.starred, 1);
});

test('buildWorkBody includes next_update_date when changed or cleared', () => {
  assert.equal(buildWorkBody({ ...form, date: '2027-01-05' }, '2026-12-29').next_update_date, '2027-01-05');
  assert.equal(buildWorkBody({ ...form, date: '' }, '2026-12-29').next_update_date, null);
});

test('isManualPlugin uses server-resolved has_plugin or falls back to plugin IDs', () => {
  const ids = new Set(['comic-walker']);
  assert.equal(isManualPlugin({ plugin_id: 'comic-walker' }, ids), false);
  assert.equal(isManualPlugin({ plugin_id: 'www.sunday-webry.com' }, ids), true);
  assert.equal(isManualPlugin({ plugin_id: 'comic-days.com' }, ids), true);
  assert.equal(isManualPlugin({ plugin_id: 'manual' }, ids), true);
  // サーバーが URL から実プラグインを解決した場合はそちらを優先
  assert.equal(isManualPlugin({ plugin_id: 'comic-days.com', has_plugin: true }, ids), false);
  assert.equal(isManualPlugin({ plugin_id: 'comic-walker', has_plugin: false }, ids), true);
});

test('filterBannerItems keeps only registered works and new serializations', () => {
  const items = [
    { code: 'A', registered: true, isNewSerialization: false },
    { code: 'B', registered: false, isNewSerialization: true },
    { code: 'C', registered: false, isNewSerialization: false },
    { code: 'D', registered: true, isNewSerialization: true },
  ];
  assert.deepEqual(filterBannerItems(items).map((i) => i.code), ['A', 'B', 'D']);
});

test('filterBacklogEvents keeps only dates before today', () => {
  const events = [
    { id: 1, episode_date: '2026-12-22' },
    { id: 2, episode_date: '2026-12-26' },
    { id: 3, episode_date: '2026-12-27' },
    { id: 4, episode_date: '2027-01-05' },
  ];
  assert.deepEqual(filterBacklogEvents(events, '2026-12-27').map((e) => e.id), [1, 2]);
});

test('siteLabel maps Comic Walker, pixiv and other hosts', () => {
  assert.equal(siteLabel('comic-walker'), 'comic-walker');
  assert.equal(siteLabel('comic.pixiv.net'), 'pixiv');
  assert.equal(siteLabel('manual'), '手動');
  assert.equal(siteLabel('www.sunday-webry.com'), 'sunday-webry');
  assert.equal(siteLabel('comic-days.com'), 'comic-days');
});

test('canShowManualReadButton requires cadence mode and a computable cadence', () => {
  const cadence = JSON.stringify({ type: 'weekly', weekdays: [2] });
  assert.equal(canShowManualReadButton({ date_mode: 'cadence', cadence_json: cadence }, 'date'), true);
  assert.equal(canShowManualReadButton({ date_mode: 'date', cadence_json: cadence }, 'date'), false);
  assert.equal(canShowManualReadButton({ date_mode: 'inherit', cadence_json: cadence }, 'date'), false);
  assert.equal(canShowManualReadButton({ date_mode: 'inherit', cadence_json: cadence }, 'cadence'), true);
  assert.equal(canShowManualReadButton({ date_mode: 'cadence', cadence_json: null }, 'date'), false);
  assert.equal(canShowManualReadButton({ date_mode: 'cadence', cadence_json: '{"type":"variable"}' }, 'date'), false);
});
