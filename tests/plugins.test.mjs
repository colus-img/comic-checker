import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlugins, resolveByUrl, fetchWork, fetchNewUpdates } from '../src/core/plugins.mjs';
import { todayIso, parseSlashDate } from '../src/core/helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const detailHtml = fs.readFileSync(path.join(fixtures, 'cw-detail.html'), 'utf8');
const spiceHtml = fs.readFileSync(path.join(fixtures, 'cw-spice.html'), 'utf8');
const newHtml = fs.readFileSync(path.join(fixtures, 'cw-new.html'), 'utf8');

const makeCtx = (html, now = new Date(2026, 11, 23)) => ({
  now,
  todayIso,
  parseSlashDate,
  async fetchText() {
    if (html instanceof Error) throw html;
    return html;
  },
});

test('Comic Walker extractWorkId normalizes series detail URLs', () => {
  const plugins = loadPlugins();
  const resolved = resolveByUrl(plugins, 'https://comic-walker.com/detail/KC_000696_S?episodeType=latest');
  assert.equal(resolved.plugin.id, 'comic-walker');
  assert.equal(resolved.externalId, 'KC_000696_S');
});

test('Comic Walker fetchWork parses __NEXT_DATA__ for schedule, thumbnail and episode history', async () => {
  const plugins = loadPlugins();
  const { plugin } = resolveByUrl(plugins, 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest');
  const { result, error } = await fetchWork(plugin, { external_id: 'KC_000264_S' }, makeCtx(detailHtml));
  assert.equal(error, null);
  assert.equal(result.nextUpdateDate, '2026-12-29');
  assert.equal(result.latestEpisode, '第35話③');
  assert.equal(result.latestEpisodeDate, '2026-12-22');
  assert.match(result.thumbnailUrl, /^https:\/\/cdn\.comic-walker\.com\//);
  assert.ok(result.episodes.length >= 8);
  assert.equal(result.episodes.every((e) => e.isActive), true);
  assert.deepEqual(result.episodes[0], {
    episodeId: 'KC_0002640003600031_E',
    episodeDate: '2026-12-22',
    episodeLabel: '第35話③',
    episodeUrl: 'https://comic-walker.com/detail/KC_000264_S/episodes/KC_0002640003600031_E?episodeType=latest',
    thumbnailUrl: result.episodes[0].thumbnailUrl,
    isActive: true,
  });
  const older = result.episodes.find((e) => e.episodeDate === '2026-12-15');
  assert.equal(older.episodeLabel, '第35話②');
  for (let i = 1; i < result.episodes.length; i++) {
    assert.ok(result.episodes[i - 1].episodeDate >= result.episodes[i].episodeDate);
  }
});

test('Comic Walker excludes inactive / scheduled-future episodes from observation', async () => {
  const plugins = loadPlugins();
  const { plugin } = resolveByUrl(plugins, 'https://comic-walker.com/detail/KC_006051_S?episodeType=latest');
  const { result, error } = await fetchWork(plugin, { external_id: 'KC_006051_S' }, makeCtx(spiceHtml));
  assert.equal(error, null);
  assert.equal(result.latestEpisode, 'Log18-2');
  assert.equal(result.latestEpisodeDate, '2026-04-17');
  assert.equal(result.nextUpdateDate, null);
  for (const ep of result.episodes) {
    assert.equal(ep.isActive, true);
    assert.ok(ep.episodeDate <= '2026-12-23');
  }
  assert.equal(result.episodes.some((e) => /^Log[2-6]-/.test(e.episodeLabel)), false);
  assert.deepEqual(result.scheduledReleases, [
    { episodeDate: '2027-01-05', episodeCount: 12 },
  ]);
  assert.match(result.latestEpisodeUrl, /\?episodeType=latest$/);
});

test('Comic Walker reports undecided when nextUpdateDateText is 未定 or null', async () => {
  const plugins = loadPlugins();
  const { plugin } = resolveByUrl(plugins, 'https://comic-walker.com/detail/KC_000264_S');
  for (const replacement of ['"nextUpdateDateText":"未定"', '"nextUpdateDateText":null']) {
    const html = detailHtml.replace('"nextUpdateDateText":"2026/12/29"', replacement);
    const { result } = await fetchWork(plugin, { external_id: 'KC_000264_S' }, makeCtx(html));
    assert.equal(result.nextUpdateDate, null);
    assert.equal(result.status, 'undecided');
  }
});

test('Comic Walker ignores unpublished placeholder dates (9999)', async () => {
  const plugins = loadPlugins();
  const { plugin } = resolveByUrl(plugins, 'https://comic-walker.com/detail/KC_000264_S');
  const html = detailHtml.replaceAll('"updateDate":"2026-12-22T02:00:00Z"', '"updateDate":"9999-12-31T02:00:00Z"');
  const { result } = await fetchWork(plugin, { external_id: 'KC_000264_S' }, makeCtx(html));
  assert.equal(result.episodes[0].episodeDate, '2026-12-15');
  assert.equal(result.latestEpisodeDate, '2026-12-15');
});

test('Comic Walker fetchNewUpdates requests /new with no-cache and returns only today items', async () => {
  const plugins = loadPlugins();
  const { plugin } = resolveByUrl(plugins, 'https://comic-walker.com/new');
  let headers = null;
  const { items, error } = await fetchNewUpdates(plugin, {
    ...makeCtx(newHtml),
    async fetchText(url, options) {
      headers = options?.headers;
      return newHtml;
    },
  });
  assert.equal(headers?.['Cache-Control'], 'no-cache');
  assert.equal(error, null);
  assert.ok(items.length > 0);
  for (const item of items) assert.equal(item.episodeDate, '2026-12-23');
  assert.equal(items[0].code, 'KC_021603_S');
  assert.equal(items[0].episodeId, 'KC_0216030000400011_E');
  assert.equal(items[0].isNewSerialization, true);
  assert.equal(items.some((i) => i.isNewSerialization === false), true);
  assert.ok(items[0].episodeLabel);
  for (const item of items) assert.ok(item.episodeUrl.endsWith('?episodeType=latest'));
});

test('fetchWork captures errors without throwing', async () => {
  const plugins = loadPlugins();
  const { plugin } = resolveByUrl(plugins, 'https://comic-walker.com/detail/KC_000264_S');
  const { result, error } = await fetchWork(plugin, { external_id: 'KC_000264_S' }, makeCtx(new Error('network down')));
  assert.equal(result, null);
  assert.match(error, /network down/);
});

test('unknown URLs fall back to the manual plugin', () => {
  const plugins = loadPlugins();
  const resolved = resolveByUrl(plugins, 'https://example.com/comic/123');
  assert.equal(resolved.plugin.id, 'manual');
  assert.equal(resolved.externalId, 'https://example.com/comic/123');
});
