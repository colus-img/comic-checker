// 新しいコミックサイトを追加するためのテンプレート
// 1. このファイルを src/plugins/<site-id>.mjs にコピー
// 2. id / name / match / extractWorkId / fetchWork を実装
// 3. src/core/plugins.mjs の loadPlugins() に 1 行追加
//
// fetchWork は「観測できた事実」だけを返す。推定日計算・状態遷移・DB保存はコアが行う。

export default {
  id: 'example-site',
  name: 'Example Site',
  match(url) {
    return url.hostname === 'example.com';
  },
  extractWorkId(url) {
    return url.pathname;
  },
  // resolveCheckUrl?(url, ctx) { return 'https://example.com/series/1'; }
  async fetchWork(work, ctx) {
    const html = await ctx.fetchText(work.check_url || work.url);
    // ここで html をパースする
    return {
      // thumbnailUrl: 'https://...',
      // nextUpdateDate: 'YYYY-MM-DD',
      // latestEpisode: '第N話',
      // latestEpisodeDate: 'YYYY-MM-DD',
      // latestEpisodeUrl: 'https://...',
      // status: 'completed' | 'hiatus',
      // episodes: [{ episodeDate, episodeLabel, episodeUrl, thumbnailUrl, isActive }],
    };
  },
  // async fetchNewUpdates(ctx) { return [{ code, title, episodeLabel, episodeUrl, thumbnailUrl, episodeDate }]; }
  rateLimit: { concurrency: 2, delayMs: 300 },
};
