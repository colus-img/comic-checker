// プロトタイプ用の最小インタラクション（見た目確認のためのダミー）
// 実装時は API 呼び出しに置き換える

const toast = document.getElementById('toast');
let toastTimer;

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2200);
}

const modal = document.getElementById('edit-modal');

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const title = el.dataset.title;

  if (action === 'add' || action === 'edit') {
    if (modal) modal.hidden = false;
    return;
  }
  if (action === 'close-modal') {
    if (modal) modal.hidden = true;
    return;
  }
  if (action === 'read') {
    showToast(`「${title || '作品'}」を読んだ → 次回更新日を取得して移動（プロトタイプ）`);
    return;
  }
  if (action === 'check' || action === 'check-all') {
    showToast('更新をチェック（プロトタイプ）');
    return;
  }
  if (action === 'save-settings') {
    showToast('設定を保存（プロトタイプ）');
    return;
  }
  if (action === 'toggle-backlog') {
    const section = document.getElementById('backlog-section');
    if (section) {
      section.hidden = !section.hidden;
      el.textContent = section.hidden ? '未読スタックを表示（プロトタイプ）' : '通常表示に切り替え（プロトタイプ）';
    }
    return;
  }
  if (action === 'close') {
    showToast('閉じる（プロトタイプ）');
  }
});

document.addEventListener('click', (event) => {
  const tab = event.target.closest('.tab');
  if (!tab) return;
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
  tab.classList.add('active');
  showToast(`フィルタ: ${tab.textContent}（プロトタイプ）`);
});

document.addEventListener('submit', (event) => {
  if (event.target.matches('.edit-form')) {
    event.preventDefault();
    if (modal) modal.hidden = true;
    showToast('作品を保存（プロトタイプ）');
  }
});
