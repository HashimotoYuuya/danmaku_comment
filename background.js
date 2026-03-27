'use strict';

// ============================================================
// バックグラウンドサービスワーカー
// Meetタブから受け取ったコメントを転送する
//
// 転送先:
//   1. Meetタブ自身 (danmaku.js が注入済みのためそのまま受け取れる)
//   2. アクティブな非Meetタブ
// ============================================================

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type !== 'DANMAKU_COMMENT') return;

  // 送信元がMeetタブであることを確認
  const senderUrl = sender.tab?.url ?? '';
  if (!senderUrl.startsWith('https://meet.google.com/')) return;

  const meetTabId    = sender.tab.id;
  const meetWindowId = sender.tab.windowId;

  // 1. Meetタブ自身に送信（テスト用・画面共有時のガヤガヤ演出）
  chrome.tabs.sendMessage(meetTabId, message).catch(() => {});

  // 2. 全ウィンドウのアクティブタブを取得して非Meetタブにも転送
  chrome.tabs.query({ active: true }, (tabs) => {
    if (chrome.runtime.lastError || !tabs?.length) return;

    // 優先順: Meetと同じウィンドウのタブ → 他ウィンドウのタブ
    const target =
      tabs.find((t) => isValidTarget(t, meetWindowId)) ??
      tabs.find((t) => isValidTarget(t, null));

    if (!target) return;

    chrome.tabs.sendMessage(target.id, message).catch(() => {
      // コンテンツスクリプト未注入のタブ（新規タブなど）は無視
    });
  });
});

/**
 * 弾幕を送信してよいタブかどうかを判定する
 * @param {chrome.tabs.Tab} tab
 * @param {number|null} preferWindowId  null なら windowId を問わない
 */
function isValidTarget(tab, preferWindowId) {
  const url = tab.url ?? '';
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;
  if (url.startsWith('https://meet.google.com/')) return false;
  if (preferWindowId !== null && tab.windowId !== preferWindowId) return false;
  return true;
}
