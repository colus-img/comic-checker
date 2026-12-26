import test from 'node:test';
import assert from 'node:assert/strict';
import {
  serializeCadence, deserializeCadence, cadenceSummary, hasComputableCadence,
} from '../web/src/cadence-form.js';

test('serializeCadence builds a weekly cadence from selected weekdays', () => {
  assert.equal(
    serializeCadence({ type: 'weekly', weekdays: [1, 3, 5] }),
    '{"type":"weekly","weekdays":[1,3,5]}',
  );
  assert.equal(serializeCadence({ type: 'none' }), null);
});

test('serializeCadence builds a biweekly cadence with weekday and anchor', () => {
  assert.equal(
    serializeCadence({ type: 'biweekly', weekday: 2, anchor: '2026-12-22' }),
    '{"type":"biweekly","weekday":2,"anchor":"2026-12-22"}',
  );
});

test('serializeCadence supports multiple nth weekdays such as 2nd and 4th Friday', () => {
  assert.equal(
    serializeCadence({ type: 'nth_weekday', weekday: 5, nths: [2, 4] }),
    '{"type":"nth_weekday","nths":[2,4],"weekday":5}',
  );
});

test('deserializeCadence round-trips every supported type', () => {
  const samples = [
    '{"type":"weekly","weekdays":[3]}',
    '{"type":"biweekly","weekday":2,"anchor":"2026-12-22"}',
    '{"type":"nth_weekday","nths":[2,4],"weekday":5}',
    '{"type":"monthly_day","day":25}',
    '{"type":"interval","days":14,"anchor":"2026-12-22"}',
    '{"type":"variable"}',
  ];
  for (const json of samples) {
    assert.equal(serializeCadence(deserializeCadence(json)), json);
  }
  assert.equal(deserializeCadence('{bad json').type, 'none');
  assert.equal(deserializeCadence(null).type, 'none');
});

test('hasComputableCadence tells whether cadence can produce a next date', () => {
  assert.equal(hasComputableCadence(null), false);
  assert.equal(hasComputableCadence('{"type":"weekly","weekdays":[2]}'), true);
  assert.equal(hasComputableCadence('{"type":"biweekly","weekday":2,"anchor":"2026-12-22"}'), true);
  assert.equal(hasComputableCadence('{"type":"nth_weekday","nths":[2,4],"weekday":5}'), true);
  assert.equal(hasComputableCadence('{"type":"monthly_day","day":25}'), true);
  assert.equal(hasComputableCadence('{"type":"interval","days":14}'), true);
  assert.equal(hasComputableCadence('{"type":"variable"}'), false);
  assert.equal(hasComputableCadence('{"type":"weekly","weekdays":[]}'), false);
  assert.equal(hasComputableCadence('{bad json'), false);
});

test('cadenceSummary explains the setting in Japanese', () => {
  assert.equal(cadenceSummary({ type: 'weekly', weekdays: [1, 3, 5] }), '毎週 月・水・金');
  assert.equal(cadenceSummary({ type: 'biweekly', weekday: 2, anchor: '2026-12-22' }), '隔週 火（基準 2026-12-22）');
  assert.equal(cadenceSummary({ type: 'nth_weekday', nths: [2, 4], weekday: 5 }), '第2・第4 金');
  assert.equal(cadenceSummary({ type: 'monthly_day', day: 25 }), '毎月25日');
  assert.equal(cadenceSummary({ type: 'interval', days: 14, anchor: '2026-12-22' }), '14日周期（基準 2026-12-22）');
  assert.equal(cadenceSummary({ type: 'variable' }), '変動・不定期（候補日を手で選ぶ）');
  assert.equal(cadenceSummary(null), '設定しない');
});
