// 編集ダイアログの周期フォーム ⇄ cadence_json の相互変換（UI非依存・テスト可能）

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];
const NTH_LABELS = { 1: '第1', 2: '第2', 3: '第3', 4: '第4', 5: '第5', last: '最終' };

export function deserializeCadence(json) {
  const state = {
    type: 'none', weekdays: [], weekday: 2, nths: [2],
    day: 25, days: 14, anchor: '',
  };
  if (!json) return state;
  let data;
  try {
    data = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    return state;
  }
  if (!data || typeof data !== 'object') return state;
  state.type = typeof data.type === 'string' ? data.type : 'none';
  if (Array.isArray(data.weekdays)) state.weekdays = data.weekdays.map(Number);
  if (typeof data.weekday === 'number') state.weekday = data.weekday;
  if (Array.isArray(data.nths)) state.nths = data.nths.map((n) => (n === 'last' ? 'last' : Number(n)));
  else if (data.nth !== undefined) state.nths = [data.nth === 'last' ? 'last' : Number(data.nth)];
  if (data.day !== undefined) state.day = data.day === 'last' ? 'last' : Number(data.day);
  if (Number(data.days) > 0) state.days = Number(data.days);
  if (data.anchor) state.anchor = String(data.anchor);
  return state;
}

export function serializeCadence(state) {
  switch (state.type) {
    case 'weekly': {
      const weekdays = [...new Set((state.weekdays || []).map(Number))].sort((a, b) => a - b);
      return weekdays.length ? JSON.stringify({ type: 'weekly', weekdays }) : null;
    }
    case 'biweekly': {
      const cadence = { type: 'biweekly', weekday: Number(state.weekday ?? 2) };
      if (state.anchor) cadence.anchor = state.anchor;
      return JSON.stringify(cadence);
    }
    case 'nth_weekday': {
      const nths = (state.nths || [2]).map((n) => (n === 'last' ? 'last' : Number(n)));
      return JSON.stringify({ type: 'nth_weekday', nths, weekday: Number(state.weekday ?? 5) });
    }
    case 'monthly_day':
      return JSON.stringify({ type: 'monthly_day', day: state.day === 'last' ? 'last' : Number(state.day || 25) });
    case 'interval': {
      const cadence = { type: 'interval', days: Number(state.days || 14) };
      if (state.anchor) cadence.anchor = state.anchor;
      return JSON.stringify(cadence);
    }
    case 'variable':
      return JSON.stringify({ type: 'variable' });
    default:
      return null;
  }
}

export function hasComputableCadence(json) {
  const state = deserializeCadence(json);
  if (state.type === 'weekly') return state.weekdays.length > 0;
  if (state.type === 'nth_weekday') return typeof state.weekday === 'number' && state.nths.length > 0;
  if (['biweekly', 'monthly_day', 'interval'].includes(state.type)) return true;
  return false;
}

export function cadenceSummary(cadence) {
  const state = deserializeCadence(cadence);
  switch (state.type) {
    case 'weekly':
      return '毎週 ' + (state.weekdays || []).map((w) => WEEKDAY_LABELS[w]).filter(Boolean).join('・');
    case 'biweekly':
      return '隔週 ' + WEEKDAY_LABELS[state.weekday] + (state.anchor ? `（基準 ${state.anchor}）` : '');
    case 'nth_weekday':
      return (state.nths || []).map((n) => NTH_LABELS[n] || `第${n}`).join('・') + ' ' + WEEKDAY_LABELS[state.weekday];
    case 'monthly_day':
      return state.day === 'last' ? '毎月末日' : `毎月${state.day}日`;
    case 'interval':
      return `${state.days}日周期` + (state.anchor ? `（基準 ${state.anchor}）` : '');
    case 'variable':
      return '変動・不定期（候補日を手で選ぶ）';
    default:
      return '設定しない';
  }
}
