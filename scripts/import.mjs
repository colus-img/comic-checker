// docs/Anime.md を D1 へ一度だけ取り込む CLI
//   node scripts/import.mjs --preview
//   node scripts/import.mjs --commit [--local]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseAnimeMd, importWorks } from '../src/core/importer.mjs';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from '../tests/helpers/fake-d1.mjs';
import { todayIso } from '../src/core/helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultMd = path.join(root, 'docs', 'Anime.md');

const COLUMNS = [
  'title', 'plugin_id', 'external_id', 'url', 'check_url', 'state',
  'next_update_date', 'date_confidence', 'date_source', 'date_mode',
  'last_episode_date', 'unread_note', 'memo', 'starred',
];

const sqlQuote = (v) => {
  if (v === null || v === undefined) return 'NULL';
  return "'" + String(v).replaceAll("'", "''") + "'";
};

export function buildInsertSql(parsed, importDate = todayIso()) {
  return parsed.works.map((w) => {
    const row = {
      title: w.title, plugin_id: w.pluginId, external_id: w.externalId,
      url: w.url, check_url: w.checkUrl, state: w.state,
      next_update_date: w.nextUpdateDate, date_confidence: w.dateConfidence,
      date_source: w.dateSource, date_mode: w.dateMode,
      last_episode_date: w.nextUpdateDate && w.nextUpdateDate < importDate ? w.nextUpdateDate : importDate,
      unread_note: w.unreadNote, memo: w.memo, starred: w.starred,
    };
    return `INSERT OR IGNORE INTO works (${COLUMNS.join(', ')}) VALUES ` +
      `(${COLUMNS.map((c) => sqlQuote(row[c])).join(', ')});`;
  }).join('\n') + '\n';
}

export async function runImport({ mdPath = defaultMd, d1 = createFakeD1(), commit = false, log = console.log } = {}) {
  const text = fs.readFileSync(mdPath, 'utf8');
  const parsed = parseAnimeMd(text);
  const result = await importWorks(createDb(d1), parsed, { commit });
  const states = {};
  for (const w of parsed.works) states[w.state] = (states[w.state] || 0) + 1;
  const summary = {
    total: parsed.works.length,
    skipped: parsed.skipped.length,
    inserted: result.inserted,
    duplicates: result.duplicates,
    estimated: parsed.works.filter((w) => w.dateConfidence === 'estimated').length,
    states,
    yearBoundary: '2026-12-31 → 2027-01-01',
  };
  log(`${commit ? '取り込み完了' : 'プレビュー'}: ${summary.total} 件 / 除外 ${summary.skipped} 件 / ` +
    `挿入 ${summary.inserted} 件 / 重複 ${summary.duplicates} 件`);
  log(`  状態内訳: ${JSON.stringify(summary.states)} / 推定日 ?: ${summary.estimated} 件`);
  log(`  年越し: ${summary.yearBoundary}`);
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const commit = args.includes('--commit');
  const local = args.includes('--local');
  const mdIdx = args.indexOf('--md');
  const mdPath = mdIdx >= 0 ? args[mdIdx + 1] : defaultMd;

  if (!commit) {
    await runImport({ mdPath, commit: false });
  } else {
    const text = fs.readFileSync(mdPath, 'utf8');
    const parsed = parseAnimeMd(text);
    const tmp = path.join(os.tmpdir(), `comic-checker-import-${Date.now()}.sql`);
    fs.writeFileSync(tmp, buildInsertSql(parsed), 'utf8');
    const wrangler = path.join(root, 'node_modules', '.bin', 'wrangler');
    const flag = local ? '--local' : '--remote';
    execFileSync(wrangler, ['d1', 'execute', 'comic-checker', flag, '--file', tmp], { stdio: 'inherit' });
    fs.unlinkSync(tmp);
    await runImport({ mdPath, commit: false });
    console.log('取り込みを実行しました（既存行は INSERT OR IGNORE でスキップされます）');
  }
}
