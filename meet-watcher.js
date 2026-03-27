'use strict';

// ============================================================
// Google Meet チャット監視スクリプト
//
// 検知モード:
//   Mode 1: [data-message-id]           チャットパネルが開いているとき
//   Mode 2: [data-key^="notification-"] パネルが閉じているとき（通知ポップアップ）
//
// Meet の通知ポップアップ内の構造:
//   送信者名 → <span> 要素
//   メッセージ本文 → 子要素を持たない葉 <div> 要素
//   アイコン → <i> 要素
//   → 葉 <div> を拾えば本文だけ取れる
// ============================================================

const PRIMARY_SEL      = '[data-message-id]';
const NOTIFICATION_SEL = '[data-key^="notification-"]';

// ---- jsname 自動学習 ----------------------------------------
let learnedJsname = null;

chrome.storage.local.get(['danmaku_jsname'], ({ danmaku_jsname }) => {
  if (danmaku_jsname) {
    learnedJsname = danmaku_jsname;
    console.log('[DanmakuComment] 学習済みjsname 復元:', learnedJsname);
  }
});

function saveLearnedJsname(jsname) {
  learnedJsname = jsname;
  chrome.storage.local.set({ danmaku_jsname: jsname });
  console.log('[DanmakuComment] jsname 自動検出 →', jsname);
}

function clearLearnedJsname() {
  learnedJsname = null;
  chrome.storage.local.remove('danmaku_jsname');
  console.log('[DanmakuComment] jsname リセット（再学習待ち）');
}

function tryLearnJsname(msgEl) {
  const correctText = msgEl.textContent?.trim();
  if (!correctText) return;
  if (learnedJsname) {
    const existing = msgEl.querySelector?.(`[jsname="${learnedJsname}"]`);
    if (!existing || existing.textContent?.trim() !== correctText) {
      clearLearnedJsname();
    } else {
      return;
    }
  }
  const root = msgEl.closest?.('[data-key]') ?? msgEl;
  for (const el of root.querySelectorAll('[jsname]')) {
    if (el === msgEl) continue;
    if (el.textContent?.trim() === correctText) {
      saveLearnedJsname(el.getAttribute('jsname'));
      return;
    }
  }
}

// ---- テキスト抽出 -------------------------------------------
/**
 * 通知ポップアップから { sender, message } を取り出す。
 * Meet 通知の構造:
 *   送信者名 → 葉 <span>
 *   メッセージ本文 → 葉 <div>
 *   アイコン → <i>
 */
function extractFromNotification(notifEl) {
  // 送信者: 最初に見つかる葉 <span>
  let sender = null;
  for (const span of notifEl.querySelectorAll('span')) {
    const text = span.textContent?.trim();
    if (text && text.length > 0) { sender = text; break; }
  }

  // 本文: 最初に見つかる葉 <div>
  let message = null;
  for (const div of notifEl.querySelectorAll('div')) {
    if (div.children.length > 0) continue;
    const text = div.textContent?.trim();
    if (text && text.length >= 1 && text.length <= 300) { message = text; break; }
  }

  return message ? { sender, message } : null;
}

/**
 * チャットパネルの [data-message-id] 要素付近から送信者名を探す。
 * パネルではメッセージの上部に送信者名がある構造が多い。
 */
function extractSenderFromPanel(msgEl) {
  // 最大5階層上まで遡り、その中の葉 <span> を送信者候補とする
  let el = msgEl.parentElement;
  for (let i = 0; i < 5; i++) {
    if (!el || el === document.body) break;
    for (const span of el.querySelectorAll('span')) {
      if (span.children.length > 0) continue;
      const text = span.textContent?.trim();
      // 短すぎず長すぎない → 人名らしい
      if (text && text.length >= 1 && text.length <= 40) return text;
    }
    el = el.parentElement;
  }
  return null;
}

// ---- 重複排除 -----------------------------------------------
const sentMsgIds = new Set();  // data-message-id ベース（パネル開時用）
const sentTexts  = new Map();  // テキストベース（通知 ↔ パネル 間の重複排除）

function isAlreadySent(text) {
  const last = sentTexts.get(text);
  return !!last && Date.now() - last < 30_000;
}

function sendComment(message, sender) {
  if (!message || message.length < 1 || message.length > 300) return;
  if (isAlreadySent(message)) return;

  sentTexts.set(message, Date.now());
  if (sentTexts.size > 500) {
    for (const [k, t] of sentTexts) {
      if (Date.now() - t > 60_000) sentTexts.delete(k);
    }
  }

  // (送信者名) メッセージ 形式に整形
  const text = sender ? `(${sender}) ${message}` : message;
  console.log('[DanmakuComment] 送信:', text);
  chrome.runtime.sendMessage({ type: 'DANMAKU_COMMENT', text });
}

// ---- ノード処理 ---------------------------------------------
const SKIP_TAGS = new Set([
  'button', 'input', 'textarea', 'select',
  'script', 'style', 'svg', 'img', 'video', 'audio', 'iframe',
]);

function processNode(node) {
  if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
  if (SKIP_TAGS.has(node.tagName?.toLowerCase())) return;

  // ---- Mode 1: [data-message-id]（パネルが開いているとき）----

  // 1a: ノード自体 or 子孫が [data-message-id] に一致
  try {
    const els = node.matches?.(PRIMARY_SEL)
      ? [node]
      : [...node.querySelectorAll(PRIMARY_SEL)];

    if (els.length > 0) {
      const isBulk = els.length > 3; // 4件超 = 履歴ロード
      for (const el of els) {
        const msgId = el.getAttribute('data-message-id');
        if (sentMsgIds.has(msgId)) continue;
        sentMsgIds.add(msgId);
        if (sentMsgIds.size > 500) sentMsgIds.delete(sentMsgIds.values().next().value);
        if (!isBulk) {
          sendComment(el.textContent?.trim(), extractSenderFromPanel(el));
          tryLearnJsname(el);
        }
      }
      return;
    }
  } catch (_) {}

  // 1b: [data-message-id] の子要素が後から追加されたケース
  //     （親が空で先に追加 → 子が別 mutation で追加される構造に対応）
  try {
    const ancestor = node.closest?.('[data-message-id]');
    if (ancestor) {
      const msgId = ancestor.getAttribute('data-message-id');
      if (!sentMsgIds.has(msgId)) {
        sentMsgIds.add(msgId);
        sendComment(ancestor.textContent?.trim(), extractSenderFromPanel(ancestor));
        tryLearnJsname(ancestor);
      }
      return;
    }
  } catch (_) {}

  // ---- Mode 2: 通知ポップアップ（パネルが閉じているとき）----

  // 2a: ノード自体 or 子孫が通知コンテナに一致
  try {
    const notifs = node.matches?.(NOTIFICATION_SEL)
      ? [node]
      : [...node.querySelectorAll(NOTIFICATION_SEL)];

    if (notifs.length > 0) {
      for (const notif of notifs) {
        const result = extractFromNotification(notif);
        if (result) sendComment(result.message, result.sender);
      }
      return;
    }
  } catch (_) {}

  // 2b: 通知の子要素が後から追加されたケース
  //     葉 <div>（本文）が追加されたタイミングで確実に拾える
  try {
    const notifAncestor = node.closest?.(NOTIFICATION_SEL);
    if (notifAncestor) {
      const result = extractFromNotification(notifAncestor);
      if (result) sendComment(result.message, result.sender);
    }
  } catch (_) {}
}

// ---- 初期既読マーク -----------------------------------------
function markExisting() {
  for (const el of document.querySelectorAll(PRIMARY_SEL)) {
    const msgId = el.getAttribute?.('data-message-id');
    if (msgId) sentMsgIds.add(msgId);
    const text = el.textContent?.trim();
    if (text) sentTexts.set(text, Date.now());
  }
}

// ---- 永続 Observer ------------------------------------------
const bodyObserver = new MutationObserver((mutations) => {
  for (const { addedNodes } of mutations) {
    for (const node of addedNodes) processNode(node);
  }
});

function init() {
  markExisting();
  bodyObserver.observe(document.body, { childList: true, subtree: true });
  console.log('[DanmakuComment] Meet監視スクリプト起動');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
