// API 駆動のフロントエンド（素の ESM／ビルド不要）
import {
  serializeCadence, deserializeCadence, cadenceSummary, hasComputableCadence,
} from './cadence-form.js';
import {
  buildWorkBody, isManualPlugin, filterBannerItems, canShowManualReadButton,
} from './work-form.js';
import { collectBacklogRows } from './backlog.js';

const $ = (id) => document.getElementById(id);
const page = document.body.dataset.page;

const sourceLabel = { plugin: '自動取得', import: '取込', manual: '手動', estimated: '推定' };

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d + days);
  return todayIso(date);
}

function shortDate(iso, confidence) {
  if (!iso) return '未定';
  const mmdd = `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
  return confidence === 'estimated' ? `${mmdd}?` : mmdd;
}

function weekdayJa(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return ['日', '月', '火', '水', '木', '金', '土'][new Date(y, m - 1, d).getDay()];
}

function placeholder(title, site) {
  const colors = {
    'comic-walker.com': '#2563eb', 'yanmaga.jp': '#dc2626', 'comic-days.com': '#0f766e',
    'www.sunday-webry.com': '#0284c7', 'hayacomic.jp': '#7c3aed', 'heros-web.com': '#ea580c',
  };
  const color = colors[site] || '#64748b';
  const initial = (title || '?').replace(/^★/, '').slice(0, 1);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="128"><rect width="96" height="128" fill="${color}"/><text x="48" y="74" font-size="44" fill="#fff" text-anchor="middle" font-family="sans-serif">${initial}</text></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

function siteLabel(pluginId) {
  return (pluginId === 'comic-walker' ? 'CW'
    : pluginId === 'manual' ? '手動'
      : pluginId.replace(/^www\./, '').split('.')[0]);
}

function tpl(id) {
  const node = $(id)?.content.cloneNode(true);
  return node?.firstElementChild || null;
}

function setText(root, key, value) {
  const node = root.querySelector(`[data-bind="${key}"]`);
  if (node) node.textContent = value ?? '';
}

let toastTimer;
function toast(message) {
  const node = $('toast');
  if (!node) return;
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 2400);
}

let state = {
  works: [], events: [], settings: {}, plugins: [], pluginIds: new Set(['comic-walker']),
};

function groupWorks(works, today) {
  const groups = [
    { key: 'today', label: '今日', date: today, works: [] },
    { key: 'tomorrow', label: '明日', date: addDays(today, 1), works: [] },
    { key: 'week', label: '今週', date: '', works: [] },
    { key: 'later', label: '以降', date: '', works: [] },
    { key: 'undecided', label: '更新未定', date: '', works: [] },
    { key: 'unlikely', label: '更新なさそう', date: '', works: [] },
    { key: 'completed', label: '読了', date: '', works: [] },
  ];
  const get = (key) => groups.find((g) => g.key === key);
  for (const w of works) {
    if (w.state !== 'scheduled' || !w.next_update_date) {
      (get(w.state) || get('undecided')).works.push(w);
      continue;
    }
    const d = w.next_update_date;
    if (d <= today) get('today').works.push(w);
    else if (d === addDays(today, 1)) get('tomorrow').works.push(w);
    else if (d <= addDays(today, 7)) get('week').works.push(w);
    else get('later').works.push(w);
  }
  return groups.filter((g) => g.works.length > 0);
}

function makeWorkRow(work) {
  const row = tpl('work-row-template');
  if (!row) return null;
  row.dataset.id = work.id;
  row.dataset.source = work.date_source || '';
  const img = row.querySelector('[data-bind="thumb"]');
  if (img) img.src = work.thumbnail_url || placeholder(work.title, work.plugin_id);
  const link = row.querySelector('[data-bind="title"]');
  if (link) {
    link.textContent = work.title;
    link.href = work.url || '#';
  }
  setText(row, 'star', work.starred ? '★' : '');
  setText(row, 'site', siteLabel(work.plugin_id));
  setText(row, 'episode', work.last_episode_label || '');
  setText(row, 'memo', work.memo || '');
  setText(row, 'date', shortDate(work.next_update_date, work.date_confidence));
  const dateNode = row.querySelector('[data-bind="date"]');
  if (work.date_confidence === 'estimated') dateNode.classList.add('estimated');
  setText(row, 'source', sourceLabel[work.date_source] || '');
  const delayed = row.querySelector('[data-bind="delayed"]');
  if (work.date_confidence === 'estimated' && work.next_update_date && work.next_update_date < todayIso()) {
    delayed.textContent = '更新が遅れている';
  } else {
    delayed.remove();
  }
  if (isManualPlugin(work, state.pluginIds)) {
    // プラグイン未対応作品は「再チェック」を出さない
    row.querySelector('[data-action="check"]')?.remove();
    const noCadence = row.querySelector('[data-bind="no-cadence"]');
    if (canShowManualReadButton(work, state.settings.date_mode_default || 'date')) {
      noCadence?.remove();
    } else {
      row.querySelector('[data-action="read"]')?.remove();
      // 周期はあるが date モードで固定されている場合は「更新周期未設定」とは出さない
      if (hasComputableCadence(work.cadence_json)) noCadence?.remove();
    }
  } else {
    row.querySelector('[data-bind="no-cadence"]')?.remove();
  }
  if (work.state === 'completed') row.querySelector('[data-action="read"]')?.remove();
  return row;
}

function renderWorks() {
  const root = $('work-groups');
  if (!root) return;
  root.innerHTML = '';
  const tab = document.querySelector('.tab.active')?.dataset.filter || 'all';
  const site = $('site-filter')?.value || '';
  const starred = $('star-filter')?.checked;
  const q = ($('search')?.value || '').trim().toLowerCase();

  const filtered = state.works.filter((w) => {
    if (tab !== 'all' && w.state !== tab) return false;
    if (site && w.plugin_id !== site) return false;
    if (starred && !w.starred) return false;
    if (q && !`${w.title} ${w.memo} ${w.unread_note}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const today = todayIso();
  // 期限切れのmanualプラグイン作品は「今日」ではなく「未読の更新」側に出す
  const inList = filtered.filter((w) => !(
    isManualPlugin(w, state.pluginIds) && w.state === 'scheduled'
    && w.next_update_date && w.next_update_date < today
  ));
  for (const group of groupWorks(inList, today)) {
    const section = tpl('group-template');
    setText(section, 'label', group.label);
    setText(section, 'date', group.date || '');
    setText(section, 'count', `${group.works.length} 件`);
    const list = section.querySelector('[data-bind="rows"]');
    for (const w of group.works) {
      const row = makeWorkRow(w);
      if (row) list.appendChild(row);
    }
    root.appendChild(section);
  }
}

function makeBacklogWorkRow(row) {
  const { kind, event, work } = row;
  // 実観測イベントも「今日」と同じ行レイアウトで描画するため、作品情報と合成する
  const display = kind === 'event'
    ? {
        ...(work || {}),
        id: work?.id,
        title: work?.title || event.work_title,
        url: event.episode_url || event.work_url || work?.url || '#',
        plugin_id: event.plugin_id || work?.plugin_id || 'comic-walker',
        thumbnail_url: event.thumbnail_url || event.work_thumbnail_url || work?.thumbnail_url || '',
        starred: work?.starred ?? event.starred ?? 0,
        last_episode_label: event.episode_label || '',
        memo: work?.memo || '',
        unread_note: work?.unread_note || '',
        next_update_date: event.episode_date,
        date_confidence: 'confirmed',
        date_source: 'plugin',
        state: 'scheduled',
      }
    : work;
  const element = makeWorkRow(display);
  if (!element) return null;
  element.querySelector('[data-action="check"]')?.remove();
  element.querySelector('[data-bind="no-cadence"]')?.remove();
  if (kind === 'event') {
    const btn = element.querySelector('[data-action="read"]');
    if (btn) {
      btn.dataset.action = 'read-event';
      btn.dataset.eventId = String(event.id);
      delete btn.dataset.id;
    }
  }
  return element;
}

function renderBacklog() {
  const root = $('backlog-section');
  const intro = $('backlog-intro');
  if (!root || !intro) return;
  root.innerHTML = '';
  const rows = collectBacklogRows(state.events, state.works, todayIso(), state.pluginIds);
  if (!rows.length) {
    intro.hidden = true;
    return;
  }
  intro.hidden = false;
  const byDate = new Map();
  for (const r of rows) {
    if (!byDate.has(r.sortDate)) byDate.set(r.sortDate, []);
    byDate.get(r.sortDate).push(r);
  }
  const dates = [...byDate.keys()].sort();
  $('backlog-range').textContent = `${dates[0]} 〜 ${dates[dates.length - 1]} ・ ${rows.length} 件`;
  for (const date of dates) {
    const group = byDate.get(date);
    const section = tpl('backlog-day-template');
    setText(section, 'date', shortDate(date));
    setText(section, 'weekday', `(${weekdayJa(date)})`);
    setText(section, 'count', `${group.length} 件`);
    const list = section.querySelector('[data-bind="rows"]');
    for (const r of group) {
      const row = makeBacklogWorkRow(r);
      if (row) list.appendChild(row);
    }
    root.appendChild(section);
  }
}

function renderScheduledReleases(releases = []) {
  const panel = $('releases-panel');
  const root = $('releases-list');
  if (!panel || !root) return;
  root.innerHTML = '';
  if (!releases.length) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  for (const r of releases) {
    const row = tpl('release-row-template');
    row.href = r.url || '#';
    const [y, m, d] = (r.release_date || '').split('-').map(Number);
    const weekday = y ? ['日', '月', '火', '水', '木', '金', '土'][new Date(y, m - 1, d).getDay()] : '';
    setText(row, 'date', `${m}/${d}(${weekday})`);
    setText(row, 'title', r.title);
    setText(row, 'count', `${r.episode_count}話`);
    root.appendChild(row);
  }
}

function renderBanner(items = [], errors = [], rawCount = null) {
  const root = $('today-updates');
  if (!root) return;
  root.innerHTML = '';
  if (errors.length) {
    const warn = document.createElement('span');
    warn.className = 'banner-error';
    warn.textContent = '更新チェックに失敗しました: ' + errors.map((e) => e.error).join(' / ');
    root.appendChild(warn);
  }
  const visible = filterBannerItems(items);
  for (const item of visible) {
    const a = tpl('banner-item-template');
    a.href = item.episodeUrl || '#';
    const badge = a.querySelector('[data-bind="new"]');
    if (!item.isNewSerialization) badge?.remove();
    setText(a, 'site', 'CW');
    setText(a, 'title', item.title || item.code);
    setText(a, 'episode', item.episodeLabel || '');
    root.appendChild(a);
  }
  if (!visible.length) {
    const p = document.createElement('span');
    p.className = 'panel-desc';
    p.textContent = rawCount === null
      ? '当日の更新はまだ取得されていません（Cron が毎日チェックします）'
      : `当日の更新はありません（/new 取得 ${rawCount} 件／登録作品・新連載 0 件）`;
    root.appendChild(p);
  }
}

async function refresh() {
  const [worksRes, eventsRes, settingsRes] = await Promise.all([
    api('/api/works'), api('/api/unread-events'), api('/api/settings'),
  ]);
  state.works = worksRes.works || [];
  state.events = eventsRes.events || [];
  state.settings = settingsRes.settings || {};
  if (Array.isArray(worksRes.plugins)) {
    state.plugins = worksRes.plugins;
    state.pluginIds = new Set(worksRes.plugins.filter((p) => p.id !== 'manual').map((p) => p.id));
  }
  $('today-label').textContent = `今日 ${shortDate(todayIso())}(${weekdayJa(todayIso())})`;
  const select = $('site-filter');
  if (select) {
    const current = select.value;
    const sites = [...new Set(state.works.map((w) => w.plugin_id))].sort();
    select.innerHTML = '<option value="">すべてのサイト</option>' +
      sites.map((s) => `<option value="${s}">${siteLabel(s)}</option>`).join('');
    select.value = current;
  }
  renderWorks();
  renderBacklog();
}

function openModal(work = null) {
  const modal = $('edit-modal');
  if (!modal) return;
  $('modal-title').textContent = work ? '作品を編集' : '作品を追加';
  $('edit-id').value = work?.id || '';
  $('f-title').value = work?.title || '';
  $('f-url').value = work?.url || '';
  $('f-state').value = work?.state || 'undecided';
  $('f-date').value = work?.next_update_date || '';
  $('f-date').dataset.initial = $('f-date').value;
  $('f-mode').value = work?.date_mode || 'inherit';
  $('f-cadence').value = work?.cadence_json || '';
  $('f-memo').value = work?.memo || '';
  $('f-starred').checked = Boolean(work?.starred);
  $('edit-source').textContent = sourceLabel[work?.date_source] || '—';
  $('edit-read-up-to').textContent = work?.read_up_to || '未記録';
  const latest = work?.last_episode_label
    ? work.last_episode_label + (work.last_episode_date ? ` (${shortDate(work.last_episode_date)})` : '')
    : '未取得';
  $('edit-latest-episode').textContent = latest;
  $('edit-unread-note').textContent = work?.unread_note || 'なし';
  applyCadenceForm(work?.cadence_json);
  modal.hidden = false;
}

function readCadenceForm() {
  const type = $('f-cadence-type').value;
  const weekdays = [...document.querySelectorAll('#cadence-editor input[name="wd"]:checked')]
    .map((el) => Number(el.value));
  const nths = [...document.querySelectorAll('#cadence-editor input[name="nth"]:checked')]
    .map((el) => (el.value === 'last' ? 'last' : Number(el.value)));
  return {
    type,
    weekdays,
    weekday: Number($('f-cadence-weekday').value),
    nths,
    day: $('f-cadence-last-day').checked ? 'last' : Number($('f-cadence-day').value || 25),
    days: Number($('f-cadence-days').value || 14),
    anchor: $('f-cadence-anchor').value,
  };
}

function updateCadence() {
  const state = readCadenceForm();
  const json = serializeCadence(state);
  $('f-cadence').value = json || '';
  $('cadence-summary').textContent = json ? cadenceSummary(json) : cadenceSummary(null);
  const show = (selector, visible) => {
    document.querySelectorAll(`#cadence-editor ${selector}`)
      .forEach((el) => { el.hidden = !visible; });
  };
  show('.cadence-weekdays', state.type === 'weekly');
  show('.cadence-single-weekday', ['biweekly', 'nth_weekday'].includes(state.type));
  show('.cadence-nths', state.type === 'nth_weekday');
  show('.cadence-monthly', state.type === 'monthly_day');
  show('.cadence-interval', state.type === 'interval');
  show('.cadence-anchor', ['biweekly', 'interval'].includes(state.type));
  $('cadence-editor').hidden = $('f-mode').value !== 'cadence' && !json;
}

function applyCadenceForm(json) {
  const state = deserializeCadence(json);
  $('f-cadence-type').value = state.type;
  document.querySelectorAll('#cadence-editor input[name="wd"]')
    .forEach((el) => { el.checked = state.weekdays.includes(Number(el.value)); });
  $('f-cadence-weekday').value = String(state.weekday);
  document.querySelectorAll('#cadence-editor input[name="nth"]')
    .forEach((el) => { el.checked = state.nths.map(String).includes(el.value); });
  $('f-cadence-last-day').checked = state.day === 'last';
  $('f-cadence-day').value = state.day === 'last' ? 25 : String(state.day);
  $('f-cadence-days').value = String(state.days);
  $('f-cadence-anchor').value = state.anchor || '';
  updateCadence();
}

async function saveWorkForm(event) {
  event.preventDefault();
  const id = $('edit-id').value;
  const body = buildWorkBody({
    title: $('f-title').value,
    url: $('f-url').value,
    state: $('f-state').value,
    date_mode: $('f-mode').value,
    cadence_json: $('f-cadence').value,
    memo: $('f-memo').value,
    starred: $('f-starred').checked,
    date: $('f-date').value,
  }, $('f-date').dataset.initial || '');
  if (id) await api(`/api/works/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  else await api('/api/works', { method: 'POST', body: JSON.stringify(body) });
  $('edit-modal').hidden = true;
  toast('保存しました');
  await refresh();
}

async function initSettings() {
  const { settings } = await api('/api/settings');
  const radio = document.querySelector(`input[name="date_mode_default"][value="${settings.date_mode_default}"]`);
  if (radio) radio.checked = true;
  $('auto-check').checked = settings.auto_check_enabled !== 'false';
  $('interval').value = settings.check_interval_days;
  $('daily-new').checked = settings.daily_new_enabled !== 'false';
  $('delay').value = settings.delay_cycles;
  $('auto-url').checked = settings.auto_url_update !== 'false';
}

async function saveSettings() {
  const body = {
    date_mode_default: document.querySelector('input[name="date_mode_default"]:checked')?.value || 'date',
    auto_check_enabled: $('auto-check').checked ? 'true' : 'false',
    check_interval_days: $('interval').value,
    daily_new_enabled: $('daily-new').checked ? 'true' : 'false',
    delay_cycles: $('delay').value,
    auto_url_update: $('auto-url').checked ? 'true' : 'false',
  };
  await api('/api/settings', { method: 'PATCH', body: JSON.stringify(body) });
  toast('設定を保存しました');
}

async function initCapture() {
  const params = new URLSearchParams(location.search);
  const url = params.get('url') || '';
  const title = params.get('title') || '';
  $('cap-url').textContent = url;
  $('cap-title').textContent = title;
  const { plugin, externalId, work, candidate, info } = await api('/api/capture', {
    method: 'POST', body: JSON.stringify({ url, title, fetch: true }),
  });
  $('cap-plugin').textContent = plugin.name;
  $('cap-external-id').textContent = externalId;
  $('cap-episode').textContent = info?.latestEpisode || '—';
  $('cap-episode-date').textContent = info?.latestEpisodeDate || '—';
  $('cap-next-date').textContent = info?.nextUpdateDate || '—';
  $('cap-status').textContent = info?.error ? `取得失敗: ${info.error}` : (info?.status || '—');
  $('cap-matched').textContent = work ? `「${work.title}」として登録済みです。` : 'この URL は未登録です。「新規登録として追加」から登録できます。';
  $('capture-read').disabled = !work;
  state.capture = { url, title, work, candidate };
}

async function initBookmarklet() {
  const target = `${location.origin}/capture?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)`;
  $('bookmarklet-link').href = `javascript:window.open('${target}')`;
}

document.addEventListener('click', async (event) => {
  const tab = event.target.closest('.tab');
  if (tab) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    renderWorks();
    return;
  }
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const row = el.closest('[data-id], [data-event-id]');
  const id = row?.dataset.id;
  const eventId = row?.dataset.eventId;
  const work = state.works.find((w) => String(w.id) === id);

  try {
    if (page === 'capture' && action === 'read') {
      const wid = state.capture?.work?.id;
      if (!wid) return;
      await api(`/api/works/${wid}/read`, { method: 'POST' });
      toast('読んだとして記録しました');
      location.href = '/';
      return;
    }
    if (page === 'capture' && action === 'add') {
      await api('/api/works', {
        method: 'POST',
        body: JSON.stringify({
          title: state.capture?.candidate?.title || state.capture?.title || state.capture?.url || '無題',
          url: state.capture?.url || '',
          state: 'undecided',
        }),
      });
      toast('新規登録しました');
      location.href = '/';
      return;
    }
    if (action === 'add') { openModal(); return; }
    if (action === 'edit') { openModal(work); return; }
    if (action === 'close-modal') { $('edit-modal').hidden = true; return; }
    if (action === 'toggle-backlog') {
      const section = $('backlog-section');
      section.hidden = !section.hidden;
      el.textContent = section.hidden ? '未読スタックを表示' : '未読スタックを隠す';
      return;
    }
    if (action === 'read' && id) {
      await api(`/api/works/${id}/read`, { method: 'POST' });
      toast(`「${work?.title}」を読んだ`);
      await refresh();
      return;
    }
    if (action === 'read-event' && eventId) {
      await api(`/api/unread-events/${eventId}/read`, { method: 'POST' });
      toast('この話を読んだ');
      await refresh();
      return;
    }
    if (action === 'check' && id) {
      await api(`/api/works/${id}/check`, { method: 'POST' });
      toast('更新をチェックしました');
      await refresh();
      return;
    }
    if (action === 'check-all') {
      await api('/api/checks/undecided', { method: 'POST' });
      toast('更新未定の作品をチェックしました');
      await refresh();
      return;
    }
    if (action === 'save-settings') { await saveSettings(); return; }
    if (action === 'close') { location.href = '/'; return; }
  } catch (err) {
    toast(`エラー: ${err.message}`);
  }
});

document.addEventListener('submit', (event) => {
  if (event.target.matches('#edit-form')) saveWorkForm(event);
});

document.addEventListener('change', (event) => {
  if (event.target.matches('#site-filter, #star-filter')) {
    renderWorks();
  } else if (event.target.matches('#f-mode, #f-cadence-type, #cadence-editor input, #cadence-editor select')) {
    if (event.target.matches('#f-cadence-type') && event.target.value !== 'none') {
      $('f-mode').value = 'cadence';
    }
    updateCadence();
  }
});
document.addEventListener('input', (event) => {
  if (event.target.matches('#search')) renderWorks();
});

(async () => {
  try {
    if (page === 'index') {
      await refresh();
      const [{ todayItems, errors, rawCount }, { releases }] = await Promise.all([
        api('/api/checks/new', { method: 'POST' }),
        api('/api/scheduled-releases'),
      ]);
      renderBanner(todayItems || [], errors || [], rawCount);
      renderScheduledReleases(releases || []);
    } else if (page === 'settings') await initSettings();
    else if (page === 'capture') await initCapture();
    else if (page === 'bookmarklet') await initBookmarklet();
  } catch (err) {
    toast(`読み込みエラー: ${err.message}`);
  }
})();
