import { BROWSER_USER_AGENT } from './constants.mjs';

// Workers は UTC 前提のため、日本時間（JST）の暦日で統一する。
export function todayIso(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function addDaysIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

// JST の暦日を表す Date（曜日計算用に年月日だけをローカル Date 化する）
export function toJstDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return new Date(get('year'), get('month') - 1, get('day'));
}

export function parseSlashDate(text, year) {
  if (typeof text !== 'string') return null;
  const match = text.match(/(?<!\d)(\d{1,2})\/(\d{1,2})(?!\d)/);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export async function fetchText(url, options = {}) {
  const headers = {
    'User-Agent': BROWSER_USER_AGENT,
    'Accept-Language': 'ja,en;q=0.9',
    ...(options.headers || {}),
  };
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

export async function fetchJson(url, options = {}) {
  return JSON.parse(await fetchText(url, options));
}

// エピソードURLまたは明示IDから、サイトをまたいでも安定な話IDを導出する
export function deriveEpisodeId({ episodeId, episodeUrl, episodeDate, episodeLabel } = {}) {
  if (episodeId) return String(episodeId);
  if (episodeUrl) {
    const m = String(episodeUrl).match(/\/episodes\/([^/?#]+)/);
    if (m) return m[1];
    try {
      return new URL(episodeUrl).href.split('?')[0].split('#')[0];
    } catch { /* fall through */ }
  }
  return `${episodeDate || ''}:${episodeLabel || ''}`;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
