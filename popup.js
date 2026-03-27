'use strict';

const DEFAULT_SETTINGS = {
  color:    '#ffffff',
  fontSize: 36,
  speed:    200,
  opacity:  0.9,
  enabled:  true,
};

// ---- DOM参照 -----------------------------------------------
const $ = (id) => document.getElementById(id);
const enabledEl   = $('enabled');
const colorEl     = $('color');
const fontSizeEl  = $('fontSize');
const speedEl     = $('speed');
const opacityEl   = $('opacity');
const previewText = $('previewText');
const savedMsg    = $('savedMsg');

// ---- プレビュー更新 ----------------------------------------
function updatePreview() {
  previewText.style.color    = colorEl.value;
  previewText.style.fontSize = fontSizeEl.value + 'px';
  previewText.style.opacity  = opacityEl.value;
  previewText.style.textShadow = [
    '1px  1px 0 #000', '-1px  1px 0 #000',
    '1px -1px 0 #000', '-1px -1px 0 #000',
  ].join(',');
}

function updateLabels() {
  $('fontSizeVal').textContent = fontSizeEl.value + ' px';
  $('speedVal').textContent    = speedEl.value    + ' px/s';
  $('opacityVal').textContent  = Math.round(opacityEl.value * 100) + ' %';
}

// ---- 設定の読み込み ----------------------------------------
chrome.storage.sync.get(DEFAULT_SETTINGS, (s) => {
  enabledEl.checked  = s.enabled;
  colorEl.value      = s.color;
  fontSizeEl.value   = s.fontSize;
  speedEl.value      = s.speed;
  opacityEl.value    = s.opacity;
  updateLabels();
  updatePreview();
});

// ---- イベントリスナー --------------------------------------
fontSizeEl.addEventListener('input', () => { updateLabels(); updatePreview(); });
opacityEl .addEventListener('input', () => { updateLabels(); updatePreview(); });
speedEl   .addEventListener('input', updateLabels);
colorEl   .addEventListener('input', updatePreview);

// 保存
$('saveBtn').addEventListener('click', () => {
  const s = {
    enabled:  enabledEl.checked,
    color:    colorEl.value,
    fontSize: Number(fontSizeEl.value),
    speed:    Number(speedEl.value),
    opacity:  Number(opacityEl.value),
  };
  chrome.storage.sync.set(s, () => {
    savedMsg.textContent = '設定を保存しました';
    setTimeout(() => { savedMsg.textContent = ''; }, 2000);
  });
});

// テスト送信: アクティブタブに直接テストメッセージを送る
// sendMessage が失敗（未注入）なら scripting API で注入してリトライする
$('testBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;

  const url = tab.url ?? '';
  // chrome:// や file:// などの注入不可ページは弾く
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    showMsg('このページには表示できません', 'error');
    return;
  }

  const msg = { type: 'DANMAKU_COMMENT', text: 'テスト弾幕コメント！🎉' };

  try {
    // まず sendMessage を試みる（content script が既に動いていれば届く）
    await chrome.tabs.sendMessage(tab.id, msg);
    showMsg('送信しました', 'ok');
  } catch (_) {
    // content script が未注入 → scripting API で動的に注入してリトライ
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['danmaku.js'] });
      // 注入直後は loadSettings が非同期なので少し待つ
      await new Promise((r) => setTimeout(r, 150));
      await chrome.tabs.sendMessage(tab.id, msg);
      showMsg('送信しました', 'ok');
    } catch (e) {
      showMsg('表示できないページです', 'error');
    }
  }
});

function showMsg(text, type) {
  savedMsg.textContent = text;
  savedMsg.style.color = type === 'error' ? '#c5221f' : '#188038';
  setTimeout(() => { savedMsg.textContent = ''; }, 2500);
}
