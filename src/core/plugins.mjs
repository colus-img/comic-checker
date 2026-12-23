import manual from '../plugins/manual.mjs';
import comicWalker from '../plugins/comic-walker.mjs';
import { fetchText, fetchJson, todayIso, parseSlashDate, sleep } from './helpers.mjs';

// 新サイト対応時はここに 1 行追加する（コアは変更しない）
export function loadPlugins() {
  return new Map([manual, comicWalker].map((p) => [p.id, p]));
}

export function resolveByUrl(plugins, rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { plugin: plugins.get('manual'), externalId: rawUrl };
  }
  for (const plugin of plugins.values()) {
    if (plugin.match(url)) {
      const externalId = plugin.extractWorkId(url) || rawUrl;
      return { plugin, externalId };
    }
  }
  return { plugin: plugins.get('manual'), externalId: rawUrl };
}

function makeContext(ctx = {}) {
  return {
    fetchText,
    fetchJson,
    todayIso,
    parseSlashDate,
    sleep,
    now: new Date(),
    ...ctx,
  };
}

export async function fetchWork(plugin, work, ctx = {}) {
  try {
    const result = await plugin.fetchWork(work, makeContext(ctx));
    return { result: result ?? null, error: null };
  } catch (err) {
    return { result: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchNewUpdates(plugin, ctx = {}) {
  if (typeof plugin.fetchNewUpdates !== 'function') return { items: [], error: null };
  try {
    const items = await plugin.fetchNewUpdates(makeContext(ctx));
    return { items: items || [], error: null };
  } catch (err) {
    return { items: [], error: err instanceof Error ? err.message : String(err) };
  }
}
