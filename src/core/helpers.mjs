import { BROWSER_USER_AGENT } from './constants.mjs';

export function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
