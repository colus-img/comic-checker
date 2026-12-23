// プロトタイプ用のモックデータ（Anime.md と Comic Walker の実ページから抜粋）
// 実装時は API から取得したデータに差し替える

const cwThumbs = {
  '★宝石商のメイド': 'https://cdn.comic-walker.com/integration/cdpf/resources/001268/resized/4abc7c02-3b85-4e24-b268-3f396d671dd0.jpg',
  'クソバイトカナデ': 'https://cdn.comic-walker.com/integration/cdpf/resources/020119/resized/4dc01501-6f77-4abb-9e7c-4e6755892f89.jpg',
  '盛りあがらないデート': 'https://cdn.comic-walker.com/integration/cdpf/resources/008661/resized/e6ee66ce-ef6f-41eb-ae80-2312b7025083.jpg',
  '皇帝の薬膳妃': 'https://cdn.comic-walker.com/integration/cdpf/resources/000264/resized/c8dd2bed-d34d-4826-aaf1-5c160097c6f4.jpg',
  '女子高生の無駄づかい': 'https://cdn.comic-walker.com/integration/cdpf/resources/000696/resized/601ef3b6-fc81-4ae2-b2ee-7a4ea7c9f94e.jpg',
  '近すぎる2人': 'https://cdn.comic-walker.com/integration/cdpf/resources/008362/resized/43a649e2-82f3-4863-a501-81a3b01c7d41.jpg',
  'フードコートで、また明日。': 'https://cdn.comic-walker.com/integration/cdpf/resources/005741/resized/25002c5d-1d1b-4af8-9de2-254559378bcc.jpg',
  '★本なら売るほど': 'https://cdn.comic-walker.com/integration/cdpf/resources/006231/resized/260056de-2376-4d00-9260-49b019af5a87.jpg',
  '僕の声を聞いてほしい!!': 'https://cdn.comic-walker.com/integration/cdpf/resources/005078/resized/1ade9f29-397e-4c44-8905-83ac16624a17.jpg',
  'リコリス・リコイル': 'https://cdn.comic-walker.com/integration/cdpf/resources/003821/resized/09467c9d-df61-4502-8028-7857efe9d7c8.jpg',
};

// サムネイル未取得サイト用のプレースホルダ（実装時は各プラグインが og:image 等を取得）
const placeholder = (title, color) => {
  const initial = title.replace(/^★/, '').slice(0, 1);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="128"><rect width="96" height="128" fill="${color}"/><text x="48" y="74" font-size="44" fill="#fff" text-anchor="middle" font-family="sans-serif">${initial}</text></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
};

const siteColors = {
  'ヤンマガWeb': '#dc2626',
  'コミックDAYS': '#0f766e',
  'サンデーうぇぶり': '#0284c7',
  'ハヤコミ': '#7c3aed',
  'コミプレ': '#ea580c',
  'モーニング・ツー': '#4f46e5',
};

const thumb = (title, site) => {
  const bare = title.replace(/^★/, '');
  return cwThumbs[bare] || cwThumbs[title] || placeholder(bare, siteColors[site] || '#64748b');
};

const work = (title, site, extra = {}) => ({
  title,
  site,
  thumb: thumb(title, site),
  starred: false,
  latestEpisode: '',
  unreadNote: '',
  memo: '',
  dateLabel: '',
  estimated: false,
  source: 'import',
  ...extra,
});

export const todayLabel = '12/23(水)';

export const sourceLabel = {
  plugin: '自動取得',
  import: '取込',
  manual: '手動',
  estimated: '推定',
};

export const todayUpdates = [
  { title: '★宝石商のメイド', site: 'CW', episode: '第21話', thumb: thumb('宝石商のメイド', 'CW'), url: 'https://comic-walker.com/detail/KC_001268_S?episodeType=latest' },
  { title: 'クソバイトカナデ', site: 'CW', episode: '最新話', thumb: thumb('クソバイトカナデ', 'CW'), url: 'https://comic-walker.com/detail/KC_020119_S?episodeType=latest' },
  { title: '盛りあがらないデート', site: 'CW', episode: '最新話', thumb: thumb('盛りあがらないデート', 'CW'), url: 'https://comic-walker.com/detail/KC_008661_S?episodeType=latest' },
];

// 1週間チェックできなかった場合に「今日」の上に積み上がる未読更新（古い日 → 新しい日）
export const backlogGroups = [
  {
    date: '12/15',
    weekday: '火',
    works: [
      work('皇帝の薬膳妃', 'CW', { latestEpisode: '第35話②', source: 'plugin', url: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest' }),
      work('★宝石商のメイド', 'CW', { latestEpisode: '第20話', starred: true, source: 'plugin', url: 'https://comic-walker.com/detail/KC_001268_S?episodeType=latest' }),
    ],
  },
  {
    date: '12/18',
    weekday: '金',
    works: [
      work('まがりなりの春', 'コミックDAYS', { latestEpisode: '最新話', url: 'https://comic-days.com/episode/2551460909751738350' }),
      work('私の生徒', 'ヤンマガWeb', { latestEpisode: '第5話', url: 'https://yanmaga.jp/comics/%E7%A7%81%E3%81%AE%E7%94%9F%E5%BE%92' }),
    ],
  },
  {
    date: '12/20',
    weekday: '日',
    works: [
      work('大正學生愛妻家', 'モーニング・ツー', { latestEpisode: '最新話', url: 'https://comic-days.com/episode/2551460909859039686' }),
    ],
  },
  {
    date: '12/22',
    weekday: '火',
    works: [
      work('皇帝の薬膳妃', 'CW', { latestEpisode: '第35話③', source: 'plugin', url: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest' }),
      work('女子高生の無駄づかい', 'CW', { latestEpisode: '第152話', unreadNote: '21-126話未読', source: 'plugin', url: 'https://comic-walker.com/detail/KC_000696_S?episodeType=latest' }),
      work('夜のロボット', 'ハヤコミ', { latestEpisode: '第35話', unreadNote: '31話未読', url: 'https://hayacomic.jp/series/1d8d040531825/new' }),
    ],
  },
];

export const groups = [
  {
    key: 'today',
    label: '今日',
    date: '12/23',
    works: [
      work('★宝石商のメイド', 'CW', { starred: true, latestEpisode: '第21話', unreadNote: '2-20話未読', memo: '毎週水 / 4.5月中断あり', dateLabel: '12/23', source: 'plugin', url: 'https://comic-walker.com/detail/KC_001268_S?episodeType=latest' }),
      work('クソバイトカナデ', 'CW', { latestEpisode: '最新話', dateLabel: '12/23', source: 'plugin', url: 'https://comic-walker.com/detail/KC_020119_S?episodeType=latest' }),
      work('私の生徒', 'ヤンマガWeb', { latestEpisode: '第6話', memo: '水 / 6話→12/23', dateLabel: '12/23', url: 'https://yanmaga.jp/comics/%E7%A7%81%E3%81%AE%E7%94%9F%E5%BE%92' }),
      work('魔女とくゅらす', 'コミプレ', { latestEpisode: '第22話前', unreadNote: '3-7,16-17前話未読', memo: '隔週金水 / 22話前/12/23？', dateLabel: '12/23?', estimated: true, url: 'https://heros-web.com/series/2b64bc0622a2a/new' }),
      work('盛りあがらないデート', 'CW', { latestEpisode: '最新話', dateLabel: '12/23', source: 'plugin', url: 'https://comic-walker.com/detail/KC_008661_S?episodeType=latest' }),
    ],
  },
  {
    key: 'tomorrow',
    label: '明日',
    date: '12/24',
    works: [
      work('近すぎる2人', 'CW', { latestEpisode: '最新話', dateLabel: '12/24', source: 'plugin', url: 'https://comic-walker.com/detail/KC_008362_S?episodeType=latest' }),
      work('まがりなりの春', 'コミックDAYS', { latestEpisode: '最新話', memo: '隔週木 / 12/24', dateLabel: '12/24', url: 'https://comic-days.com/episode/2551460909751738350' }),
      work('大正學生愛妻家', 'モーニング・ツー', { latestEpisode: '最新話', memo: '第2第5木 / 12/24', dateLabel: '12/24', source: 'manual', url: 'https://comic-days.com/episode/2551460909859039686' }),
    ],
  },
  {
    key: 'later',
    label: '以降',
    date: '',
    works: [
      work('皇帝の薬膳妃', 'CW', { latestEpisode: '第35話③', unreadNote: '3-11話未読', memo: '火 / 12/22', dateLabel: '12/29', source: 'plugin', url: 'https://comic-walker.com/detail/KC_000264_S?episodeType=latest' }),
      work('女子高生の無駄づかい', 'CW', { latestEpisode: '第152話', unreadNote: '21-126話未読', memo: '152話→01/05', dateLabel: '01/05', source: 'plugin', url: 'https://comic-walker.com/detail/KC_000696_S?episodeType=latest' }),
      work('なとりとしずは', 'サンデーうぇぶり', { latestEpisode: '第11話', memo: '隔週火 / 11o話→12/22?', dateLabel: '12/22?', estimated: true, delayed: true, source: 'estimated', url: 'https://www.sunday-webry.com/episode/12207421984624483831' }),
      work('夜のロボット', 'ハヤコミ', { latestEpisode: '第35話', unreadNote: '31話未読', memo: '第4週火曜 / 35話→12/22？', dateLabel: '12/22?', estimated: true, delayed: true, source: 'estimated', url: 'https://hayacomic.jp/series/1d8d040531825/new' }),
    ],
  },
  {
    key: 'undecided',
    label: '更新未定',
    date: '',
    works: [
      work('フードコートで、また明日。', 'CW', { latestEpisode: '第23話', unreadNote: '4-21話未読', memo: '23話/12/13→3ヶ月→03/21x→未定', dateLabel: '未定', url: 'https://comic-walker.com/detail/KC_005741_S?episodeType=latest' }),
      work('★本なら売るほど', 'CW', { starred: true, latestEpisode: '第1話', memo: '1話/08/07→未定', dateLabel: '未定', url: 'https://comic-walker.com/detail/KC_006231_S?episodeType=latest' }),
    ],
  },
  {
    key: 'unlikely',
    label: '更新なさそう',
    date: '',
    works: [
      work('僕の声を聞いてほしい!!', 'CW', { latestEpisode: '第19話', memo: '第19話/23/12/20→未定', dateLabel: '未定', url: 'https://comic-walker.com/detail/KC_005078_S?episodeType=latest' }),
    ],
  },
  {
    key: 'completed',
    label: '読了',
    date: '',
    works: [
      work('リコリス・リコイル', 'CW', { latestEpisode: '最終50話', memo: '最終50話/12/05→読了', dateLabel: '読了', url: 'https://comic-walker.com/detail/KC_003821_S?episodeType=latest' }),
    ],
  },
];

export const settings = {
  dateMode: 'date',
  checkIntervalDays: 3,
  autoCheckEnabled: true,
  autoUrlUpdate: true,
  delayCycles: 2,
  passcodeSet: true,
  dailyNewEnabled: true,
};

export const plugins = [
  { id: 'comic-walker', name: 'Comic Walker', status: '自動取得', note: '次回更新予定日 / 最新UP / 話一覧 / /new 対応' },
  { id: 'manual', name: '手動入力（フォールバック）', status: '手動', note: '未対応サイトは自動でここに分類' },
];
