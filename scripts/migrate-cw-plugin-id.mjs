// 初回インポート時に plugin_id がホスト名のままだった行を修正する SQL を出力する。
// 使い方:
//   node scripts/migrate-cw-plugin-id.mjs > /tmp/cw-fix.sql
//   pnpm exec wrangler d1 execute comic-checker --remote --file /tmp/cw-fix.sql
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAnimeMd } from '../src/core/importer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function buildMigrationSql(mdPath = path.join(root, 'docs', 'Anime.md')) {
  const { works } = parseAnimeMd(fs.readFileSync(mdPath, 'utf8'));
  const q = (v) => "'" + String(v).replaceAll("'", "''") + "'";
  return works
    .filter((w) => w.pluginId === 'comic-walker')
    .map((w) =>
      `UPDATE works SET plugin_id = 'comic-walker', external_id = ${q(w.externalId)}, ` +
      `check_url = ${q(w.checkUrl)} WHERE url = ${q(w.url)};`)
    .join('\n') + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(buildMigrationSql());
}
