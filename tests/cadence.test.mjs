import test from 'node:test';
import assert from 'node:assert/strict';
import { nextEstimatedDate, computeNextDate, isDelayed } from '../src/core/cadence.mjs';

const now = new Date(2026, 11, 23); // 2026-12-23 (水)

const work = (cadence, extra = {}) => ({
  date_mode: 'inherit',
  cadence_json: cadence ? JSON.stringify(cadence) : null,
  cadence_anchor: null,
  ...extra,
});

test('weekly cadence returns the next matching weekday strictly after today', () => {
  assert.equal(nextEstimatedDate(work({ type: 'weekly', weekdays: [3] }), now), '2026-12-30');
  assert.equal(nextEstimatedDate(work({ type: 'weekly', weekdays: [1, 5] }), now), '2026-12-25');
});

test('biweekly cadence uses anchor for parity', () => {
  assert.equal(
    nextEstimatedDate(work({ type: 'biweekly', weekday: 2, anchor: '2026-12-22' }), now),
    '2027-01-05',
  );
});

test('nth_weekday, monthly_day and interval cadences are computed', () => {
  assert.equal(nextEstimatedDate(work({ type: 'nth_weekday', nth: 2, weekday: 5 }), now), '2027-01-08');
  assert.equal(nextEstimatedDate(work({ type: 'monthly_day', day: 25 }), now), '2026-12-25');
  assert.equal(nextEstimatedDate(work({ type: 'interval', days: 14, anchor: '2026-12-22' }), now), '2027-01-05');
});

test('nth_weekday supports multiple nths such as 2nd and 4th Friday', () => {
  const now = new Date(2026, 11, 23); // 2026-12-23 (水)
  assert.equal(nextEstimatedDate(work({ type: 'nth_weekday', nths: [2, 4], weekday: 5 }), now), '2026-12-25');
  assert.equal(nextEstimatedDate(work({ type: 'nth_weekday', nths: [2, 4], weekday: 5 }), new Date(2026, 11, 26)), '2027-01-08');
  assert.equal(nextEstimatedDate(work({ type: 'nth_weekday', nths: [1, 'last'], weekday: 1 }), now), '2026-12-28');
});

test('biweekly and interval use last_episode_date as anchor fallback', () => {
  const now = new Date(2026, 11, 23); // 2026-12-23 (水)
  const base = { date_mode: 'cadence', cadence_anchor: null, last_episode_date: '2026-12-22' };
  assert.equal(
    nextEstimatedDate({ ...base, cadence_json: JSON.stringify({ type: 'biweekly', weekday: 2 }) }, now),
    '2027-01-05',
  );
  assert.equal(
    nextEstimatedDate({ ...base, cadence_json: JSON.stringify({ type: 'interval', days: 14 }) }, now),
    '2027-01-05',
  );
  // 明示的な anchor が一番優先される
  assert.equal(
    nextEstimatedDate({ ...base, cadence_json: JSON.stringify({ type: 'biweekly', weekday: 2, anchor: '2026-12-15' }) }, now),
    '2026-12-29',
  );
  // anchor も last_episode_date も無いときは今日を基準にする
  assert.equal(
    nextEstimatedDate({ ...base, last_episode_date: null, cadence_json: JSON.stringify({ type: 'interval', days: 14 }) }, now),
    '2027-01-06',
  );
});

test('variable and missing cadences return null', () => {
  assert.equal(nextEstimatedDate(work({ type: 'variable' }), now), null);
  assert.equal(nextEstimatedDate(work(null), now), null);
});

test('invalid cadence JSON is treated as no cadence instead of throwing', () => {
  const bad = { ...work(null), cadence_json: '{not json' };
  assert.equal(nextEstimatedDate(bad, now), null);
  assert.equal(typeof isDelayed({ ...bad, state: 'scheduled', date_confidence: 'estimated', next_update_date: '2026-12-01' }, now, 2), 'boolean');
});

test('computeNextDate honors date mode default and per-work override', () => {
  assert.deepEqual(computeNextDate(work({ type: 'weekly', weekdays: [3] }), now, 'date'), {
    date: null, confidence: 'confirmed', source: 'plugin',
  });
  assert.deepEqual(computeNextDate(work({ type: 'weekly', weekdays: [3] }), now, 'cadence'), {
    date: '2026-12-30', confidence: 'estimated', source: 'estimated',
  });
  assert.deepEqual(
    computeNextDate(work({ type: 'weekly', weekdays: [3] }, { date_mode: 'date' }), now, 'cadence'),
    { date: null, confidence: 'confirmed', source: 'plugin' },
  );
});

test('isDelayed requires estimated scheduled work and missed cycles', () => {
  const base = {
    state: 'scheduled',
    date_confidence: 'estimated',
    next_update_date: '2026-12-15',
    cadence_json: JSON.stringify({ type: 'weekly', weekdays: [3] }),
  };
  assert.equal(isDelayed(base, now, 2), true);
  assert.equal(isDelayed({ ...base, next_update_date: '2026-12-22' }, now, 2), false);
  assert.equal(isDelayed({ ...base, date_confidence: 'confirmed' }, now, 2), false);
  assert.equal(isDelayed({ ...base, state: 'undecided' }, now, 2), false);
});
