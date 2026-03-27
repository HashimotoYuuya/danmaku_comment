'use strict';

// ============================================================
// 二重注入ガード
// chrome.scripting.executeScript で再注入されても listener が重複しないようにする
// ============================================================
if (window.__danmakuInitDone) {
  // 既に初期化済み。何もしない
} else {
  window.__danmakuInitDone = true;

// ============================================================
// 弾幕表示スクリプト
// バックグラウンドから受け取ったコメントを画面に右→左で流す
//
// ・pointer-events: none でページ操作を妨げない
// ・12レーンで重なりを防ぐ
// ・文字色 / 文字サイズ / 速度 は popup から設定可能
// ============================================================

const NUM_LANES = 12;
const LANE_TOP_OFFSET = 0.03;    // 上端から 3% あける
const LANE_BOTTOM_OFFSET = 0.08; // 下端から 8% あける（字幕等との干渉を避ける）

const DEFAULT_SETTINGS = {
  color:    '#ffffff',
  fontSize: 36,
  speed:    200,   // px/s
  opacity:  0.9,
  enabled:  true,
};

let settings = { ...DEFAULT_SETTINGS };

// レーンごとの「最終使用タイムスタンプ」（ms）
const laneLastUsed = new Array(NUM_LANES).fill(0);

// ---- 設定の読み込み ----------------------------------------

function loadSettings(cb) {
  chrome.storage.sync.get(DEFAULT_SETTINGS, (stored) => {
    settings = { ...DEFAULT_SETTINGS, ...stored };
    cb?.();
  });
}

// 設定変更をリアルタイムに反映
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const [key, { newValue }] of Object.entries(changes)) {
    if (key in settings) settings[key] = newValue;
  }
});

// ---- オーバーレイ ------------------------------------------

let overlay = null;

function ensureStyle() {
  if (document.getElementById('__danmaku-style__')) return;
  const style = document.createElement('style');
  style.id = '__danmaku-style__';
  style.textContent = `
    @keyframes __danmaku-slide__ {
      from { transform: translateX(0); }
      to   { transform: translateX(var(--danmaku-to, -200vw)); }
    }
  `;
  (document.head ?? document.documentElement).appendChild(style);
}

function getOverlay() {
  if (overlay && document.body?.contains(overlay)) return overlay;

  ensureStyle();

  overlay = document.createElement('div');
  overlay.id = '__danmaku-overlay__';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText = [
    'position:fixed',
    'top:0', 'left:0',
    'width:100%', 'height:100%',
    'pointer-events:none',
    'z-index:2147483647',
    'overflow:hidden',
    'contain:strict',
  ].join(';');

  document.body.appendChild(overlay);
  return overlay;
}

// ---- レーン管理 --------------------------------------------

/**
 * 前のコメントとの最小間隔 (ms)
 * 速度が速いほど短くなる（間隔が空いても意味がないので）
 */
function minLaneInterval() {
  const MIN_GAP_PX = 250;
  return (MIN_GAP_PX / settings.speed) * 1000;
}

/**
 * 最も空いているレーンを返す（最終使用が最も古いレーン）
 */
function pickLane() {
  const interval = minLaneInterval();
  const now = Date.now();

  // まず空きレーンを探す
  for (let i = 0; i < NUM_LANES; i++) {
    if (now - laneLastUsed[i] >= interval) return i;
  }

  // 全レーン使用中なら最も古いものを選ぶ（重なりは許容）
  let oldest = 0;
  for (let i = 1; i < NUM_LANES; i++) {
    if (laneLastUsed[i] < laneLastUsed[oldest]) oldest = i;
  }
  return oldest;
}

/**
 * レーン番号から画面上のY座標（px）を返す
 */
function laneY(index) {
  const usable = window.innerHeight * (1 - LANE_TOP_OFFSET - LANE_BOTTOM_OFFSET);
  const step   = usable / NUM_LANES;
  return Math.floor(window.innerHeight * LANE_TOP_OFFSET + index * step);
}

// ---- 弾幕表示 ----------------------------------------------

function showDanmaku(text) {
  if (!settings.enabled) return;
  if (!document.body) return;

  // 文字列が空やシステムメッセージのような場合は省略してもよいが、
  // ここでは内容をそのまま表示する（meet-watcher 側でフィルタ済み）

  const ov = getOverlay();
  const screenW = window.innerWidth;
  const lane = pickLane();
  laneLastUsed[lane] = Date.now();

  const el = document.createElement('span');
  el.textContent = text;
  el.style.cssText = [
    'position:absolute',
    `top:${laneY(lane)}px`,
    `left:${screenW}px`,     // 画面右端の外側からスタート
    'white-space:nowrap',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
    `font-size:${settings.fontSize}px`,
    'font-weight:bold',
    `color:${settings.color}`,
    `opacity:${settings.opacity}`,
    // 黒縁で視認性を確保（ニコニコ動画スタイル）
    'text-shadow:' + [
      '1px  1px 0 #000',
      '-1px  1px 0 #000',
      '1px -1px 0 #000',
      '-1px -1px 0 #000',
      '0 0 4px rgba(0,0,0,0.6)',
    ].join(','),
    'will-change:transform',
    'user-select:none',
    'line-height:1.2',
  ].join(';');

  ov.appendChild(el);

  // 要素の実際の幅が確定してからアニメーション設定
  requestAnimationFrame(() => {
    const elW = el.offsetWidth;
    const totalDistance = screenW + elW; // 右端から左端まで移動する距離
    const duration = totalDistance / settings.speed; // 秒

    el.style.setProperty('--danmaku-to', `-${totalDistance}px`);
    el.style.animation = `__danmaku-slide__ ${duration.toFixed(2)}s linear forwards`;

    el.addEventListener('animationend', () => el.remove(), { once: true });
  });
}

// ---- メッセージ受信 ----------------------------------------

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'DANMAKU_COMMENT') {
    showDanmaku(message.text);
  }
});

// ---- 起動 --------------------------------------------------

loadSettings();

} // end of double-injection guard
