// Comic Walker / カドコミ用プラグイン
// 詳細ページの __NEXT_DATA__ から次回更新予定日・表紙・全話の公開日を取得する。

const HOST = 'comic-walker.com';

function parseNextData(html) {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) throw new Error('__NEXT_DATA__ not found');
  return JSON.parse(match[1]);
}

function firstQueryData(nextData) {
  return nextData.props?.pageProps?.dehydratedState?.queries?.[0]?.state?.data;
}

function toJstDate(iso) {
  if (!iso) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(iso));
}

function toIsoDate(slashDate) {
  if (!slashDate) return null;
  const m = String(slashDate).match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function statusOf(status, nextUpdateDateText) {
  if (status === 'completed' || status === 'finished' || status === 'end') return 'completed';
  if (status === 'hiatus' || status === 'suspended') return 'hiatus';
  // 連載中だが次回更新予定日が出ていない = サイト上「未定」
  // CW は null ではなく文字列 "未定" を返すことがある
  if (!nextUpdateDateText || /未定/.test(String(nextUpdateDateText))) return 'undecided';
  return undefined;
}

export default {
  id: 'comic-walker',
  name: 'Comic Walker',
  match(url) {
    return url.hostname === HOST;
  },
  extractWorkId(url) {
    const m = url.pathname.match(/\/(?:detail|contents\/detail)\/((?:KC_|KDCW_)[A-Za-z0-9_]+)/);
    return m ? m[1] : null;
  },
  async fetchWork(work, ctx) {
    const code = work.external_id || this.extractWorkId(new URL(work.url));
    if (!code) return { latestEpisode: null, status: 'completed' };
    const url = `https://${HOST}/detail/${code}?episodeType=latest`;
    const html = await ctx.fetchText(url);
    const data = firstQueryData(parseNextData(html));
    if (!data?.work) throw new Error('work data not found in __NEXT_DATA__');

    const today = ctx.todayIso(ctx.now || new Date());
    const allEpisodes = data.latestEpisodes?.result || [];

    // isActive=false かつ未来日（9999の未公開プレースホルダを除く）は
    // 「過去話の一括公開予定」。エピソード単位ではなく公開日ごとに件数だけ集約する。
    const batches = new Map();
    for (const e of allEpisodes) {
      if (e.isActive !== false || !e.updateDate || e.updateDate.startsWith('9999')) continue;
      const date = toJstDate(e.updateDate);
      if (!date || date <= today) continue;
      batches.set(date, (batches.get(date) || 0) + 1);
    }
    const scheduledReleases = [...batches.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([episodeDate, episodeCount]) => ({ episodeDate, episodeCount }));

    const episodes = allEpisodes
      // 未公開プレースホルダ(9999)・isActive=false・未来日は除外する。
      // isActive=false かつ未来の updateDate は「公開予定（まだ読めない）」の話であり
      // （例：過去話の一括無料解放予定）、今は未読にせず last_episode_date も汚さない。
      // 公開日を迎えて isActive=true になった時点で、新しく読める話として未読に載る。
      .filter((e) => e.updateDate && !e.updateDate.startsWith('9999') && e.isActive !== false)
      .map((e) => ({
        episodeId: e.code || null,
        episodeDate: toJstDate(e.updateDate),
        episodeLabel: e.title || '',
        episodeUrl: e.code
          ? `https://${HOST}/detail/${code}/episodes/${e.code}?episodeType=latest`
          : '',
        thumbnailUrl: e.thumbnail || '',
        isActive: Boolean(e.isActive),
      }))
      .filter((ep) => ep.episodeDate && ep.episodeDate <= today)
      .sort((a, b) => b.episodeDate.localeCompare(a.episodeDate));

    const latest = episodes[0] || null;
    return {
      thumbnailUrl: data.work.thumbnail || '',
      nextUpdateDate: toIsoDate(data.work.nextUpdateDateText),
      latestEpisode: latest?.episodeLabel || null,
      latestEpisodeDate: latest?.episodeDate || null,
      latestEpisodeUrl: latest?.episodeUrl || null,
      status: statusOf(data.work.serializationStatus, data.work.nextUpdateDateText),
      episodes,
      scheduledReleases,
    };
  },
  async fetchNewUpdates(ctx) {
    const html = await ctx.fetchText(`https://${HOST}/new`, {
      headers: { 'Cache-Control': 'no-cache' },
    });
    const data = firstQueryData(parseNextData(html));
    const items = data?.result || [];
    const today = ctx.todayIso(ctx.now || new Date());
    return items
      .map((item) => ({
        code: item.code,
        episodeId: item.episode?.code || null,
        title: item.title,
        episodeLabel: item.episode?.title || '',
        episodeUrl: item.episode?.code
          ? `https://${HOST}/detail/${item.code}/episodes/${item.episode.code}?episodeType=latest`
          : `https://${HOST}/detail/${item.code}?episodeType=latest`,
        thumbnailUrl: item.thumbnail || '',
        episodeDate: toJstDate(item.latestUpdateDate),
        isNewSerialization: Boolean(item.isNewSerialization),
      }))
      .filter((item) => item.episodeDate === today);
  },
  rateLimit: { concurrency: 3, delayMs: 200 },
};
