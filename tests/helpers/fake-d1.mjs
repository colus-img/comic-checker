import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const schemaPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/db/schema.sql',
);

// D1 互換の最小バインディング（node:sqlite ベース、テスト専用）
export function createFakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let bound = [];
      return {
        bind(...values) {
          bound = values;
          return this;
        },
        first() {
          return stmt.get(...bound) ?? null;
        },
        all() {
          return { results: stmt.all(...bound) };
        },
        run() {
          return stmt.run(...bound);
        },
      };
    },
    exec(sql) {
      db.exec(sql);
    },
    close() {
      db.close();
    },
  };
}
