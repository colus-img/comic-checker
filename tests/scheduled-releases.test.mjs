import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { createWorker } from '../src/worker.mjs';
import { loadPlugins } from '../src/core/plugins.mjs';

const ENV = { CC_PASSCODE: 'test-pass', ASSETS: { fetch: async () => new Response('static') } };

test('scheduled releases are stored per work/date and replaced on later checks', async () => {
  const db = createDb(createFakeD1());
  const work = await db.insertWork({
    title: '狼と香辛料　Spring Log', plugin_id: 'comic-walker',
    external_id: 'KC_006051_S', url: 'https://comic-walker.com/detail/KC_006051_S?episodeType=latest',
    state: 'completed',
  });
  await db.replaceScheduledReleases(work.id, [{ episodeDate: '2027-01-05', episodeCount: 12 }]);
  let rows = await db.listScheduledReleases('2026-12-26');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, '狼と香辛料　Spring Log');
  assert.equal(rows[0].release_date, '2027-01-05');
  assert.equal(rows[0].episode_count, 12);
  assert.equal(rows[0].url, 'https://comic-walker.com/detail/KC_006051_S?episodeType=latest');

  // 予定が消えた／変わった場合は古い行を削除して置き換える
  await db.replaceScheduledReleases(work.id, [{ episodeDate: '2027-02-01', episodeCount: 4 }]);
  rows = await db.listScheduledReleases('2026-12-26');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].release_date, '2027-02-01');
  assert.equal(rows[0].episode_count, 4);

  // 公開日を過ぎた予定は一覧に出ない
  assert.equal((await db.listScheduledReleases('2027-02-02')).length, 0);
});

test('GET /api/scheduled-releases returns upcoming batch releases', async () => {
  const db = createDb(createFakeD1());
  const work = await db.insertWork({
    title: '狼と香辛料　Spring Log', plugin_id: 'comic-walker',
    external_id: 'KC_006051_S', url: 'https://comic-walker.com/detail/KC_006051_S?episodeType=latest',
    state: 'completed',
  });
  await db.replaceScheduledReleases(work.id, [{ episodeDate: '2027-01-05', episodeCount: 12 }]);
  const worker = createWorker(ENV, { plugins: loadPlugins(), db });
  const login = await worker.fetch(new Request('https://example.com/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: 'test-pass' }),
  }), ENV, {});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const res = await worker.fetch(new Request('https://example.com/api/scheduled-releases', {
    headers: { cookie },
  }), ENV, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.releases.length, 1);
  assert.equal(body.releases[0].episode_count, 12);
});
