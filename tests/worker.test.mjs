import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from '../src/worker.mjs';
import { loadPlugins } from '../src/core/plugins.mjs';
import { createDb } from '../src/db/d1.mjs';
import { createFakeD1 } from './helpers/fake-d1.mjs';
import { todayIso } from '../src/core/helpers.mjs';

const ENV = { CC_PASSCODE: 'test-pass', ASSETS: { fetch: async () => new Response('static', { status: 200 }) } };

function setup() {
  const db = createDb(createFakeD1());
  const plugins = new Map(loadPlugins());
  plugins.set('comic-walker', {
    id: 'comic-walker',
    name: 'Comic Walker',
    match: (url) => url.hostname === 'comic-walker.com',
    extractWorkId: (url) => url.pathname.match(/(KC_[A-Za-z0-9_]+)/)?.[1] || null,
    async fetchWork() {
      return { nextUpdateDate: '2027-01-05', latestEpisode: '第2話', episodes: [] };
    },
  });
  const worker = createWorker(ENV, { plugins, db });
  return { worker, db };
}

async function login(worker) {
  const res = await worker.fetch(new Request('https://example.com/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: 'test-pass' }),
  }), ENV, {});
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

test('API requires a session cookie and login issues one', async () => {
  const { worker } = setup();
  const unauth = await worker.fetch(new Request('https://example.com/api/works'), ENV, {});
  assert.equal(unauth.status, 401);
  const cookie = await login(worker);
  assert.match(cookie, /^cc_session=/);
  const authed = await worker.fetch(new Request('https://example.com/api/works', { headers: { cookie } }), ENV, {});
  assert.equal(authed.status, 200);
});

test('work CRUD, manual date and read flow preserve the manual next date', async () => {
  const { worker } = setup();
  const cookie = await login(worker);
  const headers = { cookie, 'content-type': 'application/json' };

  const created = await worker.fetch(new Request('https://example.com/api/works', {
    method: 'POST', headers,
    body: JSON.stringify({
      title: '★宝石商のメイド',
      url: 'https://comic-walker.com/detail/KC_001268_S?episodeType=latest',
      state: 'undecided',
      unread_note: '2-20話未読',
    }),
  }), ENV, {});
  assert.equal(created.status, 201);
  const work = (await created.json()).work;
  assert.equal(work.plugin_id, 'comic-walker');

  const listed = await (await worker.fetch(new Request('https://example.com/api/works', { headers: { cookie } }), ENV, {})).json();
  assert.equal(listed.works.length, 1);

  const patched = await (await worker.fetch(new Request(`https://example.com/api/works/${work.id}`, {
    method: 'PATCH', headers, body: JSON.stringify({ next_update_date: '2026-12-28' }),
  }), ENV, {})).json();
  assert.equal(patched.work.next_update_date, '2026-12-28');
  assert.equal(patched.work.date_source, 'manual');

  const read = await (await worker.fetch(new Request(`https://example.com/api/works/${work.id}/read`, {
    method: 'POST', headers: { cookie },
  }), ENV, {})).json();
  assert.equal(read.work.next_update_date, '2026-12-28');
  assert.equal(read.work.read_up_to, '第2話');
  assert.equal(read.work.unread_note, '2-20話未読');
});

test('missing CC_PASSCODE fails closed instead of exposing the API', async () => {
  const { worker } = setup();
  const env = { ...ENV, CC_PASSCODE: '' };
  const res = await worker.fetch(new Request('https://example.com/api/works'), env, {});
  assert.equal(res.status, 401);
  const login = await worker.fetch(new Request('https://example.com/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: '' }),
  }), env, {});
  assert.equal(login.status, 401);
});

test('duplicate POST /api/works returns the existing work instead of 500', async () => {
  const { worker } = setup();
  const cookie = await login(worker);
  const headers = { cookie, 'content-type': 'application/json' };
  const payload = JSON.stringify({
    title: '重複テスト',
    url: 'https://comic-walker.com/detail/KC_001268_S?episodeType=latest',
    state: 'undecided',
  });
  const first = await worker.fetch(new Request('https://example.com/api/works', { method: 'POST', headers, body: payload }), ENV, {});
  assert.equal(first.status, 201);
  const second = await worker.fetch(new Request('https://example.com/api/works', { method: 'POST', headers, body: payload }), ENV, {});
  assert.equal(second.status, 200);
  const body = await second.json();
  assert.equal(body.work.title, '重複テスト');
  assert.equal(body.duplicated, true);
});

test('POST /api/capture can fetch observed info for the capture screen', async () => {
  const { worker } = setup();
  const cookie = await login(worker);
  const res = await worker.fetch(new Request('https://example.com/api/capture', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://comic-walker.com/detail/KC_001268_S?episodeType=latest', title: '宝石商のメイド', fetch: true }),
  }), ENV, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.plugin.id, 'comic-walker');
  assert.equal(body.info.nextUpdateDate, '2027-01-05');
  assert.equal(body.info.latestEpisode, '第2話');
});

test('POST /api/works/:id/read advances manual-plugin cadence over manual date', async () => {
  const { worker } = setup();
  const cookie = await login(worker);
  const headers = { cookie, 'content-type': 'application/json' };
  const created = await (await worker.fetch(new Request('https://example.com/api/works', {
    method: 'POST', headers,
    body: JSON.stringify({
      title: 'サンデーうぇぶり作品',
      url: 'https://www.sunday-webry.com/episode/1',
      date_mode: 'cadence',
      cadence_json: JSON.stringify({ type: 'weekly', weekdays: [2] }),
      next_update_date: '2027-01-26',
    }),
  }), ENV, {})).json();
  assert.equal(created.work.date_source, 'manual');

  const res = await worker.fetch(new Request(`https://example.com/api/works/${created.work.id}/read`, {
    method: 'POST', headers: { cookie },
  }), ENV, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.work.date_source, 'estimated');
  assert.equal(body.work.date_confidence, 'estimated');
  assert.notEqual(body.work.next_update_date, '2027-01-26');
});

test('PATCH without next_update_date preserves date_source and date_confidence', async () => {
  const { worker, db } = setup();
  const cookie = await login(worker);
  const headers = { cookie, 'content-type': 'application/json' };
  const created = await (await worker.fetch(new Request('https://example.com/api/works', {
    method: 'POST', headers,
    body: JSON.stringify({
      title: 'テスト', url: 'https://www.sunday-webry.com/episode/1',
      date_mode: 'cadence',
      cadence_json: JSON.stringify({ type: 'weekly', weekdays: [2] }),
    }),
  }), ENV, {})).json();
  await db.updateWork(created.work.id, {
    next_update_date: '2026-12-29', date_confidence: 'estimated', date_source: 'estimated',
  });

  const res = await worker.fetch(new Request(`https://example.com/api/works/${created.work.id}`, {
    method: 'PATCH', headers, body: JSON.stringify({ memo: 'メモだけ変更' }),
  }), ENV, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.work.memo, 'メモだけ変更');
  assert.equal(body.work.date_source, 'estimated');
  assert.equal(body.work.date_confidence, 'estimated');
  assert.equal(body.work.next_update_date, '2026-12-29');

  const changed = await (await worker.fetch(new Request(`https://example.com/api/works/${created.work.id}`, {
    method: 'PATCH', headers, body: JSON.stringify({ next_update_date: '2027-01-05' }),
  }), ENV, {})).json();
  assert.equal(changed.work.date_source, 'manual');
  assert.equal(changed.work.date_confidence, 'confirmed');
});

test('scheduled uses dedicated 12:00 JST cron for /new and 15-minute cron for batches', async () => {
  const { worker, db } = setup();
  await db.setSetting('last_daily_new', '2000-01-01');
  let newFetched = 0;
  const plugins = new Map([
    ['manual', loadPlugins().get('manual')],
    ['comic-walker', {
      id: 'comic-walker', name: 'CW',
      match: (url) => url.hostname === 'comic-walker.com',
      extractWorkId: (url) => url.pathname.match(/(KC_[A-Za-z0-9_]+)/)?.[1] || null,
      async fetchWork() { return { episodes: [] }; },
      async fetchNewUpdates() { newFetched++; return []; },
    }],
  ]);
  const daily = createWorker(ENV, { plugins, db });
  const result = await daily.scheduled({ cron: '0 3 * * *' }, ENV, {});
  assert.equal(result.mode, 'daily_new');
  assert.equal(newFetched, 1);
  const batch = await daily.scheduled({ cron: '*/15 * * * *' }, ENV, {});
  assert.equal(batch.mode, 'batch');
  assert.equal(newFetched, 1);
});

test('scheduled cron processes at most two works per invocation', async () => {
  const { worker, db } = setup();
  await db.setSetting('last_daily_new', todayIso(new Date()));
  await db.setSetting('daily_new_enabled', 'true');
  await db.setSetting('auto_check_enabled', 'true');
  for (let i = 1; i <= 5; i++) {
    const w = await db.insertWork({
      title: `cron ${i}`, plugin_id: 'comic-walker', external_id: `KC_00000${i}_S`,
      url: `https://comic-walker.com/detail/KC_00000${i}_S`, state: 'scheduled',
    });
    await db.setDueAt(w.id, '2000-01-01');
  }
  const result = await worker.scheduled({}, ENV, {});
  assert.equal(result.mode, 'batch');
  assert.equal(result.processed, 2);
});

test('POST /api/plugins/test resolves plugin by URL', async () => {
  const { worker } = setup();
  const cookie = await login(worker);
  const res = await worker.fetch(new Request('https://example.com/api/plugins/test', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://comic-walker.com/detail/KC_000696_S?episodeType=latest' }),
  }), ENV, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.plugin.id, 'comic-walker');
  assert.equal(body.externalId, 'KC_000696_S');
});
