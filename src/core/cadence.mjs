import { toJstDate } from './helpers.mjs';

function parseCadence(work) {
  const raw = work.cadence_json;
  if (!raw) return null;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseIso(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatIso(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date, days) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function nextWeekday(today, weekday) {
  let date = addDays(today, 1);
  for (let i = 0; i < 7; i++) {
    if (date.getDay() === weekday) return date;
    date = addDays(date, 1);
  }
  return null;
}

function nthWeekdayInMonth(year, month, nth, weekday) {
  if (nth === 'last') {
    const last = new Date(year, month + 1, 0);
    const diff = (last.getDay() - weekday + 7) % 7;
    return addDays(last, -diff);
  }
  const first = new Date(year, month, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return addDays(first, offset + (nth - 1) * 7);
}

function monthlyDayInMonth(year, month, day) {
  const lastDay = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, day === 'last' ? lastDay : Math.min(day, lastDay));
}

export function nextEstimatedDate(work, now = new Date()) {
  const cadence = parseCadence(work);
  if (!cadence) return null;

  const today = toJstDate(now);
  const anchor = parseIso(cadence.anchor || work.cadence_anchor) || today;

  if (cadence.type === 'weekly') {
    const candidates = (cadence.weekdays || [])
      .map((w) => nextWeekday(today, w))
      .filter(Boolean)
      .sort((a, b) => a - b);
    return candidates.length ? formatIso(candidates[0]) : null;
  }

  if (cadence.type === 'biweekly') {
    let date = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
    for (let i = 0; i < 60 && date <= today; i++) date = addDays(date, 14);
    if (date > today && typeof cadence.weekday === 'number') {
      while (date.getDay() !== cadence.weekday) date = addDays(date, 1);
    }
    return date > today ? formatIso(date) : null;
  }

  if (cadence.type === 'nth_weekday') {
    const nths = Array.isArray(cadence.nths)
      ? cadence.nths
      : [cadence.nth ?? 2];
    if (typeof cadence.weekday !== 'number') return null;
    const candidates = [];
    for (let i = 0; i < 3; i++) {
      for (const nth of nths) {
        candidates.push(nthWeekdayInMonth(today.getFullYear(), today.getMonth() + i, nth, cadence.weekday));
      }
    }
    const next = candidates.filter((d) => d > today).sort((a, b) => a - b)[0];
    return next ? formatIso(next) : null;
  }

  if (cadence.type === 'monthly_day') {
    for (let i = 0; i < 3; i++) {
      const date = monthlyDayInMonth(today.getFullYear(), today.getMonth() + i, cadence.day);
      if (date > today) return formatIso(date);
    }
    return null;
  }

  if (cadence.type === 'interval' && Number(cadence.days) > 0) {
    let date = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
    for (let i = 0; i < 400 && date <= today; i++) date = addDays(date, Number(cadence.days));
    return date > today ? formatIso(date) : null;
  }

  return null;
}

export function computeNextDate(work, now = new Date(), dateModeDefault = 'date') {
  const mode = work.date_mode === 'inherit' ? dateModeDefault : work.date_mode;
  if (mode !== 'cadence') return { date: null, confidence: 'confirmed', source: 'plugin' };
  const date = nextEstimatedDate(work, now);
  return date
    ? { date, confidence: 'estimated', source: 'estimated' }
    : { date: null, confidence: null, source: null };
}

function periodDays(cadence) {
  if (!cadence) return 7;
  if (cadence.type === 'biweekly') return 14;
  if (cadence.type === 'nth_weekday' || cadence.type === 'monthly_day') return 30;
  if (cadence.type === 'interval' && cadence.days > 0) return cadence.days;
  if (cadence.type === 'weekly') return 7 / Math.max(1, (cadence.weekdays || []).length);
  return 7;
}

export function isDelayed(work, now = new Date(), cycles = 2) {
  if (work.state !== 'scheduled' || work.date_confidence !== 'estimated' || !work.next_update_date) {
    return false;
  }
  const due = parseIso(work.next_update_date);
  const today = toJstDate(now);
  const elapsed = daysBetween(due, today);
  if (elapsed <= 0) return false;
  const cadence = parseCadence(work);
  const missed = Math.floor(elapsed / periodDays(cadence)) + 1;
  return missed >= cycles;
}
