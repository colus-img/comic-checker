import { loadPlugins, resolveByUrl, fetchWork as runPluginFetch } from './core/plugins.mjs';
import { createDb } from './db/d1.mjs';
import {
  markRead, checkWork, setNextDate, createWork, updateWork, deleteWork, listWorks,
} from './core/works.mjs';
import { DEFAULT_SETTINGS } from './core/constants.mjs';
import { todayIso } from './core/helpers.mjs';
import { runCronBatch, runDailyNew, matchCapture } from './core/scheduler.mjs';

const COOKIE_NAME = 'cc_session';
const SESSION_MESSAGE = 'comic-checker-session';

async function sessionToken(passcode) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(passcode),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(SESSION_MESSAGE));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function isAuthorized(request, env) {
  // CC_PASSCODE 未設定のまま公開しない（fail-closed）
  if (!env.CC_PASSCODE) return false;
  const cookie = request.headers.get('cookie') || '';
  const entry = cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!entry) return false;
  return safeEqual(entry.slice(COOKIE_NAME.length + 1), await sessionToken(env.CC_PASSCODE));
}

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
});

function loginPage() {
  return new Response(
    '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>ログイン | コミック更新チェック</title>' +
    '<style>body{font-family:sans-serif;background:#f5f6f8;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}' +
    'form{background:#fff;padding:24px;border-radius:8px;border:1px solid #e2e5ea;width:280px}' +
    'input,button{width:100%;padding:8px;box-sizing:border-box;margin-top:10px}button{background:#2563eb;color:#fff;border:0;border-radius:6px}</style></head>' +
    '<body><form id="f"><h2>コミック更新チェック</h2><label>パスコード<input type="password" name="passcode" required></label>' +
    '<button type="submit">ログイン</button><p id="err" style="color:#b91c1c"></p></form>' +
    '<script>document.getElementById("f").addEventListener("submit",async e=>{e.preventDefault();' +
    'const r=await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},' +
    'body:JSON.stringify({passcode:new FormData(e.target).get("passcode")})});' +
    'if(r.ok)location.reload();else document.getElementById("err").textContent="パスコードが違います";});</script></body></html>',
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}

export function createWorker(baseEnv, { plugins = loadPlugins(), db = createDb(baseEnv.DB) } = {}) {
  async function handleApi(request, url, env) {
    const path = url.pathname;
    const method = request.method;

    if (path === '/api/login' && method === 'POST') {
      if (!env.CC_PASSCODE) return json({ error: 'passcode not configured' }, 401);
      const body = await request.json().catch(() => ({}));
      if (!safeEqual(String(body.passcode || ''), String(env.CC_PASSCODE || ''))) {
        return json({ error: 'invalid passcode' }, 401);
      }
      const token = await sessionToken(env.CC_PASSCODE);
      return json({ ok: true }, 200, {
        'set-cookie': `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`,
      });
    }
    if (path === '/logout') {
      return new Response('', { status: 302, headers: { location: '/', 'set-cookie': `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0` } });
    }
    if (!await isAuthorized(request, env)) return json({ error: 'unauthorized' }, 401);

    const body = method === 'POST' || method === 'PATCH'
      ? await request.json().catch(() => ({}))
      : {};

    if (path === '/api/works' && method === 'GET') {
      const filter = {
        state: url.searchParams.get('state') || undefined,
        plugin_id: url.searchParams.get('plugin') || undefined,
        q: url.searchParams.get('q') || undefined,
        starred: url.searchParams.get('starred') === '1',
      };
      const works = await listWorks(db, filter);
      return json({
        works: works.map((w) => ({
          ...w,
          has_plugin: resolveByUrl(plugins, w.url).plugin.id !== 'manual',
        })),
        plugins: [...plugins.values()].map((p) => ({ id: p.id, name: p.name })),
      });
    }
    if (path === '/api/works' && method === 'POST') {
      const { url: workUrl, next_update_date, ...rest } = body;
      const resolved = workUrl ? resolveByUrl(plugins, workUrl) : null;
      const pluginId = rest.plugin_id || resolved?.plugin.id || 'manual';
      const externalId = rest.external_id || resolved?.externalId || workUrl || String(Date.now());
      const existing = await db.raw.prepare(
        'SELECT * FROM works WHERE plugin_id = ? AND external_id = ?',
      ).bind(pluginId, externalId).first();
      if (existing) return json({ work: existing, duplicated: true }, 200);
      const inserted = await createWork(db, {
        title: rest.title || '無題',
        plugin_id: pluginId,
        external_id: externalId,
        url: workUrl || rest.url || '',
        check_url: rest.check_url || workUrl || '',
        thumbnail_url: rest.thumbnail_url || '',
        state: rest.state || 'undecided',
        unread_note: rest.unread_note || '',
        memo: rest.memo || '',
        starred: rest.starred ? 1 : 0,
        date_mode: rest.date_mode || 'inherit',
        cadence_json: rest.cadence_json || null,
      });
      if (next_update_date) await setNextDate(db, inserted.id, next_update_date);
      return json({ work: await db.getWork(inserted.id) }, 201);
    }

    const workMatch = path.match(/^\/api\/works\/(\d+)(?:\/(read|check))?$/);
    if (workMatch) {
      const id = Number(workMatch[1]);
      const action = workMatch[2];
      if (action === 'read' && method === 'POST') {
        const { work, error } = await markRead(db, plugins, id, new Date());
        return json({ work, error });
      }
      if (action === 'check' && method === 'POST') {
        const outcome = await checkWork(db, plugins, id, new Date(), { allowOverride: Boolean(body.allowOverride) });
        return json(outcome);
      }
      if (method === 'PATCH') {
        const { next_update_date, ...patch } = body;
        if (next_update_date !== undefined) await setNextDate(db, id, next_update_date || null);
        const allowed = { ...patch };
        delete allowed.date_source;
        delete allowed.date_confidence;
        delete allowed.plugin_id;
        delete allowed.external_id;
        const work = await updateWork(db, id, allowed);
        return json({ work });
      }
      if (method === 'DELETE') {
        return json({ ok: await deleteWork(db, id, url.searchParams.get('mode') || 'delete') });
      }
    }

    if (path === '/api/unread-events' && method === 'GET') {
      return json({ events: await db.listUnreadEvents() });
    }
    if (path === '/api/scheduled-releases' && method === 'GET') {
      return json({ releases: await db.listScheduledReleases(todayIso(new Date())) });
    }
    const eventMatch = path.match(/^\/api\/unread-events\/(\d+)\/read$/);
    if (eventMatch && method === 'POST') {
      await db.raw.prepare('UPDATE update_events SET read_at = datetime(\'now\') WHERE id = ?')
        .bind(Number(eventMatch[1])).run();
      return json({ ok: true });
    }

    if (path === '/api/checks/undecided' && method === 'POST') {
      const targets = (await listWorks(db, { state: 'undecided' })).slice(0, 2);
      const results = [];
      for (const w of targets) results.push(await checkWork(db, plugins, w.id, new Date()));
      return json({ results });
    }
    if (path === '/api/checks/new' && method === 'POST') {
      const { todayItems, errors, fatal, rawCount } = await runDailyNew(db, plugins, new Date(), null, { force: true });
      return json({ todayItems, errors, fatal: Boolean(fatal), rawCount });
    }

    if (path === '/api/settings') {
      if (method === 'PATCH') {
        for (const [k, v] of Object.entries(body)) await db.setSetting(k, v);
      }
      const settings = {};
      for (const key of Object.keys(DEFAULT_SETTINGS)) settings[key] = await db.getSetting(key, DEFAULT_SETTINGS[key]);
      return json({ settings });
    }
    if (path === '/api/plugins' && method === 'GET') {
      return json({ plugins: [...plugins.values()].map((p) => ({ id: p.id, name: p.name })) });
    }
    if (path === '/api/plugins/test' && method === 'POST') {
      const resolved = resolveByUrl(plugins, String(body.url || ''));
      return json({ plugin: { id: resolved.plugin.id, name: resolved.plugin.name }, externalId: resolved.externalId });
    }
    if (path === '/api/capture' && method === 'POST') {
      const { work, candidate } = await matchCapture(db, plugins, String(body.url || ''), String(body.title || ''));
      const plugin = plugins.get(candidate.pluginId);
      let info = null;
      if (body.fetch && plugin && plugin.id !== 'manual') {
        const target = work || {
          url: candidate.url, check_url: candidate.url, external_id: candidate.externalId,
        };
        const { result, error } = await runPluginFetch(plugin, target, { now: new Date() });
        info = error
          ? { error }
          : {
              nextUpdateDate: result?.nextUpdateDate || null,
              latestEpisode: result?.latestEpisode || null,
              latestEpisodeDate: result?.latestEpisodeDate || null,
              latestEpisodeUrl: result?.latestEpisodeUrl || null,
              thumbnailUrl: result?.thumbnailUrl || null,
              status: result?.status || null,
            };
      }
      return json({
        plugin: { id: candidate.pluginId, name: plugin?.name || candidate.pluginId },
        externalId: candidate.externalId,
        work,
        candidate,
        info,
      });
    }
    return json({ error: 'not found' }, 404);
  }

  return {
    async fetch(request, runtimeEnv = baseEnv, ctx = {}) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/api/') || url.pathname === '/logout') {
        return handleApi(request, url, runtimeEnv);
      }
      if (!await isAuthorized(request, runtimeEnv)) return loginPage();
      if (runtimeEnv.ASSETS) return runtimeEnv.ASSETS.fetch(request);
      return new Response('assets binding missing', { status: 500 });
    },
    async scheduled(controller, runtimeEnv = baseEnv, ctx = {}) {
      const now = new Date();
      // 03:00 UTC = 12:00 JST。Comic Walker の更新(11:00 JST)後に /new を取得する専用トリガー
      if (controller?.cron === '0 3 * * *') {
        if (await db.getSetting('daily_new_enabled', 'true') === 'false') {
          return { ok: true, mode: 'daily_new', skipped: true };
        }
        const result = await runDailyNew(db, plugins, now, null, { force: true });
        return {
          ok: !result.fatal && result.errors.length === 0,
          mode: 'daily_new',
          todayItems: result.todayItems.length,
          errors: result.errors,
        };
      }
      // Workers Free は1呼び出し10ms CPU。1ページのパースだけでも数ms使うため2件に絞る（*/15で1日192件処理可）
      const result = await runCronBatch(db, plugins, now, { maxWorks: 2 });
      return { ok: true, mode: 'batch', ...result };
    },
  };
}

export default {
  fetch(request, env, ctx) {
    return createWorker(env).fetch(request, env, ctx);
  },
  scheduled(controller, env, ctx) {
    return createWorker(env).scheduled(controller, env, ctx);
  },
};
