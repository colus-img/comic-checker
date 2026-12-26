import { parseSlashDate, todayIso } from './helpers.mjs';

const YEAR_BEFORE_DIVIDER = 2026;
const YEAR_AFTER_DIVIDER = 2027;

export function urlKey(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { pluginId: 'manual', externalId: url, checkUrl: url };
  }
  const cwMatch = parsed.pathname.match(/\/(?:detail|contents\/detail)\/((?:KC_|KDCW_)[A-Za-z0-9_]+)/);
  if (parsed.hostname === 'comic-walker.com' && cwMatch) {
    const code = cwMatch[1];
    const checkUrl = code.startsWith('KC_')
      ? `https://comic-walker.com/detail/${code}?episodeType=latest`
      : url;
    return { pluginId: 'comic-walker', externalId: code, checkUrl };
  }
  return { pluginId: parsed.hostname, externalId: url, checkUrl: url };
}

function parseLine(line, section) {
  const match = line.match(/^- \[([^\]]+)\]\(([^)]+)\)(.*)$/);
  if (!match) return null;
  const [, title, url, rawRest] = match;

  // 2つ目以降のリンクはメモとして保持する（別URL・エイリアスにはしない）
  const extraLinks = [...rawRest.matchAll(/\[[^\]]*\]\((https?:\/\/[^)]+)\)/g)].map((m) => m[0]);
  const note = rawRest.replace(/\[[^\]]*\]\((https?:\/\/[^)]+)\)/g, '').trim();
  const memo = [note, ...extraLinks].filter(Boolean).join(' ').trim();

  if (/削除/.test(note) && !/削除候補/.test(note)) return { skipped: line };

  const unreadMatch = note.match(/((?:\d+(?:-\d+)?(?:,\s*)?)+話(?:前)?未読)/);
  const unreadNote = unreadMatch ? unreadMatch[1] : '';
  const starred = title.startsWith('★') ? 1 : 0;
  const estimated = /[?？]/.test(note.replace(/\?episodeType=\w+/, ''));

  let nextUpdateDate = null;
  if (section.state === 'scheduled') {
    const dates = [...note.matchAll(/(?<!\d)(\d{1,2})\/(\d{1,2})(?!\d)/g)]
      .map((m) => `${m[1]}/${m[2]}`);
    const preferred = section.month
      ? dates.find((d) => Number(d.split('/')[0]) === section.month) || dates[0]
      : dates[0];
    nextUpdateDate = section.date || (preferred ? parseSlashDate(preferred, section.year) : null);
  }

  const { pluginId, externalId, checkUrl } = urlKey(url);
  return {
    work: {
      title,
      pluginId,
      externalId,
      url,
      checkUrl,
      state: section.state,
      nextUpdateDate,
      dateConfidence: estimated ? 'estimated' : nextUpdateDate ? 'confirmed' : null,
      dateSource: 'import',
      dateMode: 'inherit',
      cadenceJson: null,
      cadenceAnchor: null,
      lastEpisodeLabel: null,
      lastEpisodeDate: null,
      readUpTo: null,
      unreadNote,
      memo,
      starred,
    },
  };
}

export function parseAnimeMd(text) {
  const works = [];
  const skipped = [];
  let inComic = false;
  let year = YEAR_BEFORE_DIVIDER;
  let section = { state: 'scheduled', date: null, month: null, year };

  for (const line of text.split(/\r?\n/)) {
    if (/^###\s+/.test(line)) {
      inComic = line.trim() === '### Comic';
      section = { state: 'scheduled', date: null, month: null, year };
      continue;
    }
    if (!inComic) continue;
    if (/^-{5,}/.test(line.trim())) {
      year = YEAR_AFTER_DIVIDER;
      section = { ...section, year };
      continue;
    }
    const heading = line.match(/^####\s+(.+?)\s*$/);
    if (heading) {
      const label = heading[1];
      if (label === '更新未定') section = { state: 'undecided', date: null, month: null, year };
      else if (label === '更新なさそう') section = { state: 'unlikely', date: null, month: null, year };
      else if (label === '読了') section = { state: 'completed', date: null, month: null, year };
      else if (/^\d{1,2}\/\d{1,2}$/.test(label)) {
        section = { state: 'scheduled', date: parseSlashDate(label, year), month: Number(label.split('/')[0]), year };
      } else if (/^\d{1,2}$/.test(label)) {
        section = { state: 'scheduled', date: null, month: Number(label), year };
      } else {
        section = { state: 'undecided', date: null, month: null, year };
      }
      continue;
    }
    if (line.startsWith('- [')) {
      const result = parseLine(line, section);
      if (!result) continue;
      if (result.skipped) skipped.push(result.skipped);
      else works.push(result.work);
    }
  }
  return { works, skipped };
}

const toRow = (w, importDate) => ({
  title: w.title,
  plugin_id: w.pluginId,
  external_id: w.externalId,
  url: w.url,
  check_url: w.checkUrl,
  state: w.state,
  next_update_date: w.nextUpdateDate,
  date_confidence: w.dateConfidence,
  date_source: w.dateSource,
  date_mode: w.dateMode,
  cadence_json: w.cadenceJson,
  cadence_anchor: w.cadenceAnchor,
  last_episode_label: w.lastEpisodeLabel,
  // MDの日付がインポート日より過去なら「最後に観測した更新日」として使い、
  // 未来の次回予定日ならインポート日に丸める（新着を見逃さないため）
  last_episode_date: w.lastEpisodeDate
    || (w.nextUpdateDate && w.nextUpdateDate < importDate ? w.nextUpdateDate : importDate),
  read_up_to: w.readUpTo,
  unread_note: w.unreadNote,
  memo: w.memo,
  starred: w.starred,
});

export async function importWorks(db, parsed, { commit = false, importDate = todayIso() } = {}) {
  let inserted = 0;
  let duplicates = 0;
  const known = new Set();
  for (const w of parsed.works) {
    const key = `${w.pluginId}\0${w.externalId}`;
    const existing = known.has(key) || (await db.raw.prepare(
      'SELECT id FROM works WHERE plugin_id = ? AND external_id = ?',
    ).bind(w.pluginId, w.externalId).first());
    if (existing) { duplicates += 1; continue; }
    known.add(key);
    if (commit) {
      await db.insertWork(toRow(w, importDate));
      inserted += 1;
    }
  }
  return { inserted, duplicates, skipped: parsed.skipped.length };
}
