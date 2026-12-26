import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { migrationSql } from '../scripts/migrate-cadence-format.mjs';

test('migration converts old nth cadence to nths array idempotently', () => {
  const d1 = createFakeD1();
  d1.exec(`
    INSERT INTO works (id, title, plugin_id, external_id, url, state, cadence_json) VALUES
      (1, '旧形式', 'manual', 'a', 'https://example.com/a', 'scheduled', '{"type":"nth_weekday","nth":2,"weekday":5}'),
      (2, '新形式', 'manual', 'b', 'https://example.com/b', 'scheduled', '{"type":"nth_weekday","nths":[2,4],"weekday":5}');
  `);
  const sql = migrationSql();
  d1.exec(sql);
  d1.exec(sql);
  const rows = d1.prepare('SELECT cadence_json FROM works ORDER BY id').bind().all().results;
  assert.equal(rows[0].cadence_json, '{"type":"nth_weekday","nths":[2],"weekday":5}');
  assert.equal(rows[1].cadence_json, '{"type":"nth_weekday","nths":[2,4],"weekday":5}');
});
