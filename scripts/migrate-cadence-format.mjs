// 旧形式の {"type":"nth_weekday","nth":N,"weekday":W} を
// 新形式の {"type":"nth_weekday","nths":[N],"weekday":W} へ変換する冪等SQL。
//   node scripts/migrate-cadence-format.mjs > /tmp/cadence.sql
//   pnpm exec wrangler d1 execute comic-checker --remote --file /tmp/cadence.sql
export function migrationSql() {
  return [
    "UPDATE works SET cadence_json = json_object(",
    "  'type', 'nth_weekday',",
    "  'nths', json_array(json_extract(cadence_json, '$.nth')),",
    "  'weekday', json_extract(cadence_json, '$.weekday')",
    ")",
    "WHERE json_extract(cadence_json, '$.type') = 'nth_weekday'",
    "  AND json_extract(cadence_json, '$.nths') IS NULL",
    "  AND json_extract(cadence_json, '$.nth') IS NOT NULL;",
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(migrationSql());
}
