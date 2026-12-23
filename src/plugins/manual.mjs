// 未知サイト・手動管理のフォールバックプラグイン
export default {
  id: 'manual',
  name: '手動入力',
  match() { return false; },
  extractWorkId(url) { return url; },
  async fetchWork() { return null; },
};
