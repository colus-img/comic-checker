import test from 'node:test';
import assert from 'node:assert/strict';
import { runImport } from '../scripts/import.mjs';
import { buildMigrationSql } from '../scripts/migrate-cw-plugin-id.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { createDb } from '../src/db/d1.mjs';

test('preview reports counts without writing, commit inserts real Anime.md once', async () => {
  const d1 = createFakeD1();
  const lines = [];
  const log = (msg) => lines.push(msg);

  const preview = await runImport({ d1, commit: false, log });
  assert.equal(preview.total, 247);
  assert.equal(preview.skipped, 3);
  assert.equal(preview.inserted, 0);
  assert.equal((await createDb(d1).listWorks()).length, 0);
  assert.ok(lines.some((l) => l.includes('プレビュー')));

  const committed = await runImport({ d1, commit: true, log });
  assert.equal(committed.inserted, 247);
  assert.equal(committed.duplicates, 0);
  assert.equal(committed.states.scheduled, 106);
  assert.equal(committed.yearBoundary, '2026-12-31 → 2027-01-01');

  const again = await runImport({ d1, commit: true, log });
  assert.equal(again.inserted, 0);
  assert.equal(again.duplicates, 247);
});

test('migration SQL fixes Comic Walker rows only and uses stable KC_ codes', () => {
  const sql = buildMigrationSql();
  assert.match(sql, /plugin_id = 'comic-walker', external_id = 'KC_000264_S'/);
  assert.ok(sql.split('\n').filter((l) => l.startsWith('UPDATE')).length >= 150);
  assert.doesNotMatch(sql, /external_id = 'https:\/\/comic-walker\.com/);
});
