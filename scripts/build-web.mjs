// .slm + .styl → web/dist を生成するビルドスクリプト
// 依存: slm-neo, stylus（いずれも devDependencies）
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import slm from 'slm-neo';
import stylus from 'stylus';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'web', 'src');
const distDir = path.join(root, 'web', 'dist');

const titles = {
  index: '更新チェック',
  settings: '設定',
  bookmarklet: 'ブックマークレット',
  capture: '受け取り画面',
};

const captureSample = {
  url: 'https://comic-walker.com/detail/KC_001268_S?episodeType=latest',
  title: '【第21話】宝石商のメイド | Comic Walker',
  plugin: 'comic-walker',
  externalId: 'KC_001268_S',
  latestEpisode: '第21話',
  latestEpisodeDate: '2026/12/23',
  nextUpdateDate: '2026/12/30',
  status: '連載中',
  matchedTitle: '★宝石商のメイド',
};

export async function build() {
  await fs.mkdir(distDir, { recursive: true });
  const data = await import(pathToFileURL(path.join(srcDir, 'prototype-data.mjs')).href + '?t=' + Date.now());
  const files = (await fs.readdir(srcDir)).filter((f) => f.endsWith('.slm') && f !== 'layout.slm');

  for (const file of files) {
    const id = path.basename(file, '.slm');
    const filename = path.join(srcDir, file);
    const source = await fs.readFile(filename, 'utf8');
    const html = await slm.renderAsync(source, {
      ...data,
      page: { id, title: titles[id] || id },
      capture: data.capture || captureSample,
    }, {
      basePath: srcDir,
      filename,
      format: 'html',
    });
    await fs.writeFile(path.join(distDir, `${id}.html`), html, 'utf8');
  }

  const stylSource = await fs.readFile(path.join(srcDir, 'style.styl'), 'utf8');
  const css = await new Promise((resolve, reject) => {
    stylus(stylSource)
      .set('filename', path.join(srcDir, 'style.styl'))
      .render((err, result) => (err ? reject(err) : resolve(result)));
  });
  await fs.writeFile(path.join(distDir, 'style.css'), css, 'utf8');
  await fs.copyFile(path.join(srcDir, 'prototype.js'), path.join(distDir, 'app.js'));

  return { pages: files.length, out: distDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const watch = process.argv.includes('--watch');
  const run = async () => {
    try {
      const result = await build();
      console.log(`built ${result.pages} pages → ${result.out}`);
    } catch (err) {
      console.error(err);
    }
  };
  await run();
  if (watch) {
    const state = new Map();
    const snapshot = async () => {
      const entries = await fs.readdir(srcDir);
      for (const name of entries) {
        const full = path.join(srcDir, name);
        const stat = await fs.stat(full);
        if (stat.isFile()) state.set(name, stat.mtimeMs + ':' + stat.size);
      }
    };
    await snapshot();
    setInterval(async () => {
      const entries = await fs.readdir(srcDir);
      let changed = false;
      for (const name of entries) {
        const full = path.join(srcDir, name);
        const stat = await fs.stat(full);
        if (!stat.isFile()) continue;
        const sig = stat.mtimeMs + ':' + stat.size;
        if (state.get(name) !== sig) { changed = true; state.set(name, sig); }
      }
      if (changed) await run();
    }, 600);
    console.log('watching web/src ...');
  }
}
