import { hasComputableCadence } from './cadence-form.js';

// 一覧の掲載サイトアイコン表記
export function siteLabel(pluginId) {
  if (!pluginId) return '—';
  if (pluginId === 'comic-walker') return 'comic-walker';
  if (pluginId === 'manual') return '手動';
  if (pluginId === 'comic.pixiv.net') return 'pixiv';
  return pluginId.replace(/^www\./, '').split('.')[0];
}

// 編集フォームの値からPATCH本文を作る（日付が変わったときだけ next_update_date を含める）
export function buildWorkBody(form, initialDate = '') {
  const currentDate = form.date || '';
  const body = {
    title: (form.title || '').trim(),
    url: (form.url || '').trim(),
    state: form.state || 'undecided',
    date_mode: form.date_mode || 'inherit',
    cadence_json: (form.cadence_json || '').trim() || null,
    memo: form.memo || '',
    starred: form.starred ? 1 : 0,
  };
  if (currentDate !== (initialDate || '')) {
    body.next_update_date = currentDate || null;
  }
  return body;
}

// サーバーが resolveByUrl() で判定した has_plugin を優先し、
// 無ければ既知プラグインID一覧でフォールバック判定する。
// バナーには「登録済みの更新」と「新連載」だけを出す
export function filterBannerItems(items = []) {
  return items.filter((i) => i.registered || i.isNewSerialization);
}

// manualプラグインで「読んだ」を出す条件: cadence モードかつ周期が計算できること
export function canShowManualReadButton(work, defaultDateMode = 'date') {
  const mode = work?.date_mode === 'inherit' ? defaultDateMode : work?.date_mode;
  return mode === 'cadence' && hasComputableCadence(work?.cadence_json);
}

// 「未読の更新」は溜まった過去分だけ。当日分は「今日」の欄に任せる。
export function filterBacklogEvents(events = [], today = '') {
  return events.filter((e) => e.episode_date && e.episode_date < today);
}

export function isManualPlugin(work, pluginIds = new Set()) {
  if (typeof work?.has_plugin === 'boolean') return !work.has_plugin;
  return !pluginIds.has(work?.plugin_id) || work?.plugin_id === 'manual';
}
