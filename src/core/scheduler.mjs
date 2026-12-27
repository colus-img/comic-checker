import { fetchNewUpdates, resolveByUrl } from './plugins.mjs';
import { checkWork, listWorks } from './works.mjs';
import { todayIso, addDaysIso, deriveEpisodeId } from './helpers.mjs';

async function seedQueue(db, today) {
  await db.raw.prepare(
    "INSERT OR IGNORE INTO check_queue (work_id, due_at) " +
    "SELECT id, ? FROM works WHERE state IN ('scheduled', 'undecided') AND plugin_id <> 'manual'",
  ).bind(today).run();
}

export async function runCronBatch(db, plugins, now = new Date(), { maxWorks = 2 } = {}) {
  const today = todayIso(now);
  if (await db.getSetting('auto_check_enabled', 'true') === 'false') {
    return { processed: 0, errors: [] };
  }
  await seedQueue(db, today);
  const interval = Number(await db.getSetting('check_interval_days', '3')) || 3;
  const dueAt = addDaysIso(today, interval);
  const targets = await db.listDueWorks(today, maxWorks);
  const errors = [];

  // 1 呼び出しあたり最大 maxWorks 件・順次実行（Workers Free の制約内）
  for (const work of targets) {
    const outcome = await checkWork(db, plugins, work.id, now);
    if (outcome.error) errors.push({ workId: work.id, error: outcome.error });
    await db.setDueAt(work.id, dueAt);
  }
  return { processed: targets.length, errors };
}

export async function runDailyNew(db, plugins, now = new Date(), items = null, { force = false } = {}) {
  const today = todayIso(now);
  const errors = [];

  try {
    // 画面表示のたびに /new を取りに行かない: 当日分はDBのイベントから返す
    // force=true（12:00 JST の専用Cron／手動ボタン）のときは必ず取り直す
    if (!force && items === null && await db.getSetting('last_daily_new') === today) {
      const events = (await db.listUnreadEvents()).filter((e) => e.episode_date === today);
      return {
        todayItems: events.map((e) => ({
          title: e.work_title,
          episodeLabel: e.episode_label,
          episodeUrl: e.episode_url || e.work_url,
          thumbnailUrl: e.thumbnail_url || e.work_thumbnail_url,
          episodeDate: e.episode_date,
        })),
        cached: true,
        errors: [],
      };
    }

    let collected = items;
    if (collected === null) {
      collected = [];
      for (const plugin of plugins.values()) {
        if (plugin.id === 'manual' || typeof plugin.fetchNewUpdates !== 'function') continue;
        const { items: fetched, error } = await fetchNewUpdates(plugin, { now });
        if (error) {
          errors.push({ pluginId: plugin.id, error });
          console.error(`[runDailyNew] /new fetch failed (${plugin.id}): ${error}`);
          continue;
        }
        collected.push(...fetched);
      }
    }
    const rawCount = (collected || []).length;
    const works = await listWorks(db);
    const byExternal = new Map(works.map((w) => [w.external_id, w]));
    const byUrl = new Map(works.map((w) => [w.url, w]));
    const linked = (collected || [])
      .filter((item) => item.episodeDate === today)
      .map((item) => ({
        ...item,
        work: byExternal.get(item.code) || byUrl.get(item.episodeUrl) || null,
      }));
    const todayItems = linked.map(({ work: _w, ...item }) => ({
      ...item,
      registered: Boolean(_w),
    }));

    // 当日の更新を update_events に記録するだけで、works の予定日・anchor は変更しない
    for (const { work, ...item } of linked) {
      if (!work) continue;
      await db.recordUpdateEvent({
        work_id: work.id,
        episode_id: deriveEpisodeId(item),
        episode_date: item.episodeDate,
        episode_label: item.episodeLabel || '',
        episode_url: item.episodeUrl || '',
        thumbnail_url: item.thumbnailUrl || '',
      }, { updateExisting: false });
    }
    // 取得に失敗した日は「完了」扱いにせず、次回Cronで再試行させる
    if (errors.length === 0) await db.setSetting('last_daily_new', today);
    return { todayItems, cached: false, errors, rawCount };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[runDailyNew] failed:', message, err);
    return {
      todayItems: [],
      cached: false,
      errors: [...errors, { scope: 'runDailyNew', error: message }],
      fatal: true,
    };
  }
}

export async function matchCapture(db, plugins, url, title = '') {
  const resolved = resolveByUrl(plugins, url);
  const works = await listWorks(db);
  const work = works.find((w) => w.url === url || w.check_url === url
    || (w.plugin_id === resolved.plugin.id && w.external_id === resolved.externalId)) || null;
  return {
    work,
    candidate: {
      title,
      url,
      pluginId: resolved.plugin.id,
      externalId: resolved.externalId,
    },
  };
}
