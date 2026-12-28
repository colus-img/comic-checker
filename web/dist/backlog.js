import { isManualPlugin } from './work-form.js';

// 「未読の更新」の元データ:
// 1) 実ページから観測した未読エピソード (update_events)
// 2) プラグイン未対応で、予定日が今日より前の scheduled 作品
export function collectBacklogRows(events = [], works = [], today = '', pluginIds = new Set()) {
  const byId = new Map(works.map((w) => [w.id, w]));
  const rows = [];
  for (const e of events) {
    if (!e.episode_date || e.episode_date >= today) continue;
    const work = byId.get(e.work_id) || null;
    rows.push({
      kind: 'event', sortDate: e.episode_date, event: e, work,
      title: work?.title || e.work_title || '',
    });
  }
  for (const w of works) {
    if (!isManualPlugin(w, pluginIds)) continue;
    if (w.state !== 'scheduled' || !w.next_update_date || w.next_update_date >= today) continue;
    rows.push({ kind: 'work', sortDate: w.next_update_date, work: w, event: null, title: w.title });
  }
  return rows.sort((a, b) =>
    a.sortDate.localeCompare(b.sortDate) || (a.kind === 'work' ? -1 : 1));
}
