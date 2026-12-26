import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAnimeMd, importWorks, urlKey } from '../src/core/importer.mjs';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { todayIso } from '../src/core/helpers.mjs';

const fixture = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/anime-sample.md'),
  'utf8',
);

const byTitle = (works, needle) => works.find((w) => w.title.includes(needle));

test('parseAnimeMd resolves dates across the year divider and maps sections to states', () => {
  const { works, skipped } = parseAnimeMd(fixture);
  assert.equal(works.length, 10);
  assert.equal(skipped.length, 1);
  assert.equal(byTitle(works, '皇帝の薬膳妃').nextUpdateDate, '2026-12-22');
  assert.equal(byTitle(works, '皇帝の薬膳妃').state, 'scheduled');
  assert.equal(byTitle(works, 'アイム・ウォッチング・ユー').nextUpdateDate, '2026-12-31');
  assert.equal(byTitle(works, '弟子入り厨娘ごはん日記').nextUpdateDate, '2027-01-01');
  assert.equal(byTitle(works, 'アフタヌーンティー').nextUpdateDate, '2027-02-04');
  assert.equal(byTitle(works, 'フードコートで、また明日。').state, 'undecided');
  assert.equal(byTitle(works, '僕の声を聞いてほしい').state, 'unlikely');
  assert.equal(byTitle(works, 'モテキ').state, 'completed');
  assert.equal(byTitle(works, 'バカに告白').state, 'completed');
  assert.equal(byTitle(works, '無視されるアニメ'), undefined);
});

test('urlKey maps Comic Walker detail URLs to the comic-walker plugin and stable code', () => {
  const emperor = byTitle(parseAnimeMd(fixture).works, '皇帝の薬膳妃');
  assert.equal(emperor.pluginId, 'comic-walker');
  assert.equal(emperor.externalId, 'KC_000264_S');
  assert.equal(emperor.checkUrl, 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest');
  assert.deepEqual(
    urlKey('https://comic-walker.com/detail/KC_000696_S?episodeType=latest'),
    { pluginId: 'comic-walker', externalId: 'KC_000696_S', checkUrl: 'https://comic-walker.com/detail/KC_000696_S?episodeType=latest' },
  );
});

test('parseAnimeMd keeps memo, star, unread notes and extra URLs as plain text', () => {
  const { works } = parseAnimeMd(fixture);
  const emperor = byTitle(works, '皇帝の薬膳妃');
  assert.equal(emperor.unreadNote, '3-11話未読');
  assert.match(emperor.memo, /火 12\/22/);
  assert.equal(emperor.dateConfidence, 'confirmed');

  const natori = byTitle(works, 'なとりとしずは');
  assert.equal(natori.dateConfidence, 'estimated');
  assert.match(natori.memo, /隔週火/);

  const sister = byTitle(works, '妹は知っている');
  assert.equal(sister.starred, 1);
  assert.equal(sister.pluginId, 'yanmaga.jp');
  assert.equal(sister.url, 'https://yanmaga.jp/comics/%E5%A6%B9%E3%81%AF%E7%9F%A5%E3%81%A3%E3%81%A6%E3%81%84%E3%82%8B');
  assert.match(sister.memo, /comic-days\.com\/episode\/12207421983745401564/);
  assert.equal(sister.unreadNote, '18-40, 45-62話未読');
});

test('importWorks seeds last_episode_date with min(MD date, import date)', async () => {
  const db = createDb(createFakeD1());
  const parsed = parseAnimeMd(fixture);
  await importWorks(db, parsed, { commit: true, importDate: '2026-12-25' });
  const works = await db.listWorks();
  assert.equal(works.length, 10);
  // 過去のMD日付は「最後に観測した話の日付」として使う
  assert.equal(byTitle(works, '皇帝の薬膳妃').last_episode_date, '2026-12-22');
  // 未来の次回予定日はインポート日に丸めて、新着を見逃さない
  assert.equal(byTitle(works, 'アイム・ウォッチング・ユー').last_episode_date, '2026-12-25');
  assert.equal(byTitle(works, '弟子入り厨娘ごはん日記').last_episode_date, '2026-12-25');
  // 日付なし（更新未定など）もインポート日
  assert.equal(byTitle(works, 'フードコートで、また明日。').last_episode_date, '2026-12-25');
  assert.equal(todayIso(new Date('2026-12-24T16:00:00Z')), '2026-12-25');
});

test('importWorks commits once and skips duplicates on a second run', async () => {
  const db = createDb(createFakeD1());
  const parsed = parseAnimeMd(fixture);
  const preview = await importWorks(db, parsed, { commit: false });
  assert.equal(preview.inserted, 0);
  assert.equal((await db.listWorks()).length, 0);

  const first = await importWorks(db, parsed, { commit: true });
  assert.equal(first.inserted, 10);
  assert.equal(first.duplicates, 0);
  assert.equal(first.skipped, 1);

  const second = await importWorks(db, parsed, { commit: true });
  assert.equal(second.inserted, 0);
  assert.equal(second.duplicates, 10);
});
