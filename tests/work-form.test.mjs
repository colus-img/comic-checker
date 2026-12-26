import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkBody } from '../web/src/work-form.js';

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
