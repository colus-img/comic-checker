import { fetchWork as runFetchWork, resolveByUrl } from './plugins.mjs';
import { computeNextDate } from './cadence.mjs';
import { todayIso, deriveEpisodeId } from './helpers.mjs';

export async function recordEpisodes(db, workId, episodes = []) {
  for (const ep of episodes) {
    if (!ep?.episodeDate) continue;
    await db.recordUpdateEvent({
      work_id: workId,
      episode_id: deriveEpisodeId(ep),
      episode_date: ep.episodeDate,
      episode_label: ep.episodeLabel || '',
      episode_url: ep.episodeUrl || '',
      thumbnail_url: ep.thumbnailUrl || '',
    }, { updateExisting: true });
  }
}

async function applyObservation(db, work, result, plugin, { now, allowOverride }) {
  const patch = { last_checked_at: todayIso(now), last_check_error: null };
  if (result.thumbnailUrl) patch.thumbnail_url = result.thumbnailUrl;
  if (result.latestEpisode) {
    patch.last_episode_label = result.latestEpisode;
    patch.last_episode_date = result.latestEpisodeDate || null;
    patch.last_episode_url = result.latestEpisodeUrl || null;
    // 公開日を返さないプラグインでも、チェック時点を基準に以降の差分を取れるようにする
    if (!patch.last_episode_date && !work.last_episode_date) {
      patch.last_episode_date = todayIso(now);
    }
  }
  // 全話履歴を毎回 INSERT しない: 前回観測より新しい話だけを記録する。
  // 観測履歴が無い初回は未読スタックへ一切登録せず、last_episode_date だけを初期化する。
  const cutoff = work.last_episode_date;
  const observed = cutoff
    ? (result.episodes || []).filter((ep) => ep?.episodeDate && ep.episodeDate > cutoff)
    : [];
  await recordEpisodes(db, work.id, observed);
  if (result.scheduledReleases) {
    await db.replaceScheduledReleases(work.id, result.scheduledReleases);
  }

  const manualOverride = work.date_source === 'manual' && !allowOverride;
  if (!manualOverride) {
    let next = null;
    if (result.nextUpdateDate) {
      next = { date: result.nextUpdateDate, confidence: 'confirmed', source: 'plugin' };
    } else {
      const defaultMode = await db.getSetting('date_mode_default', 'date');
      next = computeNextDate(work, now, defaultMode);
    }
    if (next.date) {
      patch.next_update_date = next.date;
      patch.date_confidence = next.confidence;
      patch.date_source = next.source;
      patch.state = 'scheduled';
    } else if (!work.next_update_date && work.state === 'scheduled') {
      patch.next_update_date = null;
      patch.date_confidence = null;
      patch.date_source = null;
      patch.state = 'undecided';
    }
  }

  // 状態の自動降格はプラグインの明示的な status のみ
  if (result.status === 'completed') patch.state = 'completed';
  else if (result.status === 'hiatus') patch.state = 'undecided';

  const updated = await db.updateWork(work.id, patch);
  const { episodes: _episodes, ...summary } = result;
  await db.appendCheckLog({
    work_id: work.id,
    plugin_id: plugin.id,
    result_json: JSON.stringify({ ...summary, episodeCount: (result.episodes || []).length }),
    error: null,
    applied: true,
  });
  return updated;
}

async function applyCadenceForManualPlugin(db, work, now) {
  const defaultMode = await db.getSetting('date_mode_default', 'date');
  const mode = work.date_mode === 'inherit' ? defaultMode : work.date_mode;
  if (mode !== 'cadence' || work.date_source === 'manual') return work;
  const next = computeNextDate(work, now, defaultMode);
  if (!next.date) return work;
  return db.updateWork(work.id, {
    last_checked_at: todayIso(now),
    last_check_error: null,
    next_update_date: next.date,
    date_confidence: next.confidence,
    date_source: next.source,
    state: 'scheduled',
  });
}

export async function checkWork(db, plugins, workId, now = new Date(), { allowOverride = false } = {}) {
  const work = await db.getWork(workId);
  if (!work) return { work: null, result: null, error: 'work not found' };
  const direct = plugins.get(work.plugin_id);
  const plugin = direct || resolveByUrl(plugins, work.url).plugin;
  if (plugin.id === 'manual') {
    const updated = await applyCadenceForManualPlugin(db, work, now);
    return { work: updated, result: null, error: null, skipped: true };
  }
  const externalId = direct ? work.external_id : (resolveByUrl(plugins, work.url).externalId || work.external_id);
  const { result, error } = await runFetchWork(plugin, { ...work, external_id: externalId }, { now });

  if (error || !result) {
    const message = error || 'plugin returned no result';
    const updated = await db.updateWork(work.id, {
      last_checked_at: todayIso(now),
      last_check_error: message,
    });
    await db.appendCheckLog({
      work_id: work.id,
      plugin_id: plugin.id,
      result_json: null,
      error: message,
      applied: false,
    });
    return { work: updated, result: null, error: message };
  }
  const updated = await applyObservation(db, work, result, plugin, { now, allowOverride });
  return { work: updated, result, error: null };
}

export async function markRead(db, plugins, workId, now = new Date()) {
  const { work, error } = await checkWork(db, plugins, workId, now);
  if (!work) return { work: null, error };
  await db.markEventsRead(workId, todayIso(now));
  const label = work.last_episode_label;
  const updated = label && label !== work.read_up_to
    ? await db.updateWork(workId, { read_up_to: label })
    : work;
  return { work: updated, error };
}

export async function setNextDate(db, workId, date, { source = 'manual' } = {}) {
  return db.updateWork(workId, {
    next_update_date: date || null,
    date_confidence: date ? 'confirmed' : null,
    date_source: date ? source : null,
    state: date ? 'scheduled' : 'undecided',
  });
}

// 「手動解除」: 手動日付の固定を外し、cadence が有効なら周期から次回日を再計算する
export async function clearManualDate(db, workId, now = new Date()) {
  const work = await db.getWork(workId);
  if (!work) return null;
  const defaultMode = await db.getSetting('date_mode_default', 'date');
  const next = computeNextDate(work, now, defaultMode);
  return db.updateWork(workId, {
    next_update_date: next.date || null,
    date_confidence: next.date ? next.confidence : null,
    date_source: next.date ? next.source : null,
    state: next.date ? 'scheduled' : 'undecided',
  });
}

export const createWork = (db, work) => db.insertWork(work);
export const updateWork = (db, id, patch) => db.updateWork(id, patch);
export const deleteWork = (db, id, mode = 'delete') => {
  if (mode === 'archive') return db.updateWork(id, { state: 'completed' });
  return db.deleteWork(id);
};
export const listWorks = (db, filter) => db.listWorks(filter);
