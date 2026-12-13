import { state, _ssGet, _ssSet, _ssGetJson, _ssSetJson } from './state.js';
import { capRefImagesForMode, pruneRefForSelection, renderLib, syncRefColVisibility, updatePromptCount } from './image.js';
import { VIDEO_MODEL_LIST, vPickRefresh } from './video.js';

export { API_AGNES, API_CF, API_MS, API_SENSE, applySingleKeepOne, bindPills, checkAllModels, closeModelPicker, closeSizeSettings, compressImage, currentSize, genLoaderHTML, getKey, getPicker, isAll, isCFKey, isMSKey, keyAgnes, keyCFAccount, keyForModel, keyMS, keySense, loadScript, modelAbbr, modelLabel, MODEL_AGNES_21, MODEL_AGNES_25, MODEL_CF_KLEIN_4B, MODEL_CF_KLEIN_9B, MODEL_SENSE, msModelId, openCountPicker, openModelPicker, openModePicker, openSizeSettings, PROMPT_MAX_AGNES, PROMPT_MAX_CF_FLUX, PROMPT_MAX_MS, promptLimitFor, refImageSupported, rerollLoader, restoreCount, restoreModels, restoreSize, saveKeysNow, scrollImagePanelToBottom, selectedModels, setMode, showErr, showToast, sleepStoppable, sizeForModel, switchTab, TAB_KEYS, toggleKeyUI, truncatePrompt, updateBtn, updatePickSummary };

const API_SENSE = "https://token.sensenova.cn";
const MODEL_SENSE = "sensenova-u1.6-lite";
const MODEL_AGNES_21 = "agnes-image-2.1-flash";
const MODEL_AGNES_25 = "agnes-image-2.5-flash";
const API_AGNES = "https://api.agnes-ai.cn";
const MODEL_CF_KLEIN_4B = "@cf/black-forest-labs/flux-2-klein-4b";   // multipart/form-data，width/height 256-1920，steps 固定 4
const MODEL_CF_KLEIN_9B = "@cf/black-forest-labs/flux-2-klein-9b";   // 同上，9B 质量更高
const MODEL_MS_ZIMG = "Tongyi-MAI/Z-Image-Turbo";   // 异步任务制（提交→轮询）
const MODEL_MS_QWEN21 = "Qwen/Qwen-Image-2.1";      // 文生图（异步）
const MODEL_MS_KREA2 = "krea/Krea-2-Turbo";         // 文生图（异步）
const MODEL_MS_MOSS = "OpenMOSS/MOSS-Image-SFT";    // 文生图（异步）
const MODEL_MS_FIBO = "briaai/Fibo-2.0-edit-turbo"; // 图像编辑（异步，需参考图 image_url）
const MODEL_MS_MMH3 = "MiniMax/MiniMax-H3-Image";   // 文生图+图像编辑（异步）；魔搭托管 W/H∈[64,2048]，steps 必须 6，参考图=顶层 image_url
const API_CF = "https://api.cloudflare.com";
const API_MS = "https://api-inference.modelscope.cn";

// 是否 Cloudflare 系模型（共用 keyCF 与 /cf/run 转发通道）
function isCFKey(mk) { return mk === 'cfKlein4b' || mk === 'cfKlein9b'; }
// 是否魔搭系模型（共用 keyMS 与 /ms/v1 异步转发通道）
function isMSKey(mk) { return mk === 'msZimg' || mk === 'msQwen21' || mk === 'msKrea2' || mk === 'msMoss' || mk === 'msFibo' || mk === 'msMmh3'; }
// 魔搭异步通道下，按模型 key 解析真实 modelId
function msModelId(mk) {
  switch (mk) {
    case 'msQwen21': return MODEL_MS_QWEN21;
    case 'msKrea2': return MODEL_MS_KREA2;
    case 'msMoss': return MODEL_MS_MOSS;
    case 'msFibo': return MODEL_MS_FIBO;
    case 'msMmh3': return MODEL_MS_MMH3;
    default: return MODEL_MS_ZIMG;
  }
}

function gcd2(a, b) { while (b) { const t = a % b; a = b; b = t; } return a; }
function sizeLabel(v) {
  const p = String(v).split('x'), w = parseInt(p[0], 10) || 0, h = parseInt(p[1], 10) || 0;
  const g = gcd2(w, h) || 1, rw = w / g, rh = h / g;
  const ratio = (rw <= 40 && rh <= 40) ? (rw + ':' + rh) : (w + '×' + h);
  const orient = w > h ? '横版' : (w < h ? '竖版' : '方形');
  return w + '×' + h + '（' + ratio + ' ' + orient + '）';
}

const TAB_KEYS = ['image', 'video', 'keys', 'docs'];   // 标签 key ↔ 面板 id（panel-<key>）/ URL hash
function switchTab(key, el) {
  document.querySelectorAll('.nav-item').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('show'));
  const item = el || document.querySelector('.nav-item[data-key="' + key + '"]');
  if (item) item.classList.add('active');
  const panel = document.getElementById('panel-' + key);
  if (panel) panel.classList.add('show');
  // 同步 URL hash（replaceState 不产生历史记录）：刷新后停留在当前标签
  try { history.replaceState(null, '', '#' + key); } catch (e) {}
}

// ---------- 会话状态持久化（刷新不丢：提示词 / 模型勾选 / 尺寸 / 数量 / 反推模型） ----------


// ---------- 生成中止：AbortController 取消进行中的 fetch；睡眠可被停止打断 ----------

// 可中断 sleep：期间每 ≤250ms 采样一次，stopped() 或 signal 被中止就立即结束。
// 图片生成传 AbortController；视频生成额外传 () => _videoStopped。
function sleepStoppable(ms, signal, stopped) {
  const stopped_ = stopped || function () { return state._stopGen; };
  return new Promise(function (resolve) {
    if (stopped_() || (signal && signal.aborted)) return resolve();
    const end = Date.now() + ms;
    (function tick() {
      const remain = end - Date.now();
      if (stopped_() || (signal && signal.aborted) || remain <= 0) return resolve();
      setTimeout(tick, Math.min(250, remain));
    })();
  });
}

// 各模型的提示词长度上限（字符）。超出时只截断「该模型自己的请求」，不影响其他模型
const PROMPT_MAX_AGNES = 9000;   // Agnes Image 2.0 / 2.1
const PROMPT_MAX_CF_FLUX = 2048; // Cloudflare FLUX 系列（Klein 4B/9B）
const PROMPT_MAX_MS = 4000;      // 魔搭 Z-Image Turbo
function promptLimitFor(mk) {
  if (mk === 'agnes21' || mk === 'agnes25') return PROMPT_MAX_AGNES;
  if (isCFKey(mk)) return PROMPT_MAX_CF_FLUX;
  if (isMSKey(mk)) return PROMPT_MAX_MS;
  return null;
}
// 超长时截断该模型自己的请求（提示词原样发送，不再自动追加质量词，直接截断即可）
function truncatePrompt(p, max) {
  if (p.length <= max) return p;
  return p.slice(0, max);
}

// 图片转 base64 并压缩
function compressImage(file, maxW = 1024, quality = 0.90) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();
    reader.onload = e => { img.src = e.target.result; };
    reader.onerror = reject;
    reader.readAsDataURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let w = img.width, h = img.height;
      if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
  });
}

function loadScript(src) {
  return new Promise(function (resolve, reject) {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = function () { reject(new Error('加载失败 ' + src)); };
    document.head.appendChild(s);
  });
}

// 记住 Key（四模型）
const keySense = document.getElementById('keySense');
const keyAgnes = document.getElementById('keyAgnes');
const keyCF = document.getElementById('keyCF');
const savedS = localStorage.getItem('sensenova_key');
if (savedS) keySense.value = savedS;
const savedA = localStorage.getItem('agnes_key');
if (savedA) keyAgnes.value = savedA;
const savedCF = localStorage.getItem('cf_key');
if (savedCF) keyCF.value = savedCF;
const keyCFAccount = document.getElementById('keyCFAccount');
const savedCFA = localStorage.getItem('cf_account');
if (savedCFA) keyCFAccount.value = savedCFA;
const keyMS = document.getElementById('keyMS');
const savedMS = localStorage.getItem('ms_key');
if (savedMS) keyMS.value = savedMS;

// Key 输入失焦/回车即保存，不必等点「生成」
const keyStorageMap = { keySense: 'sensenova_key', keyAgnes: 'agnes_key', keyCF: 'cf_key', keyCFAccount: 'cf_account', keyMS: 'ms_key' };
function saveKeysNow() {
  const remember = document.getElementById('remember').checked;
  Object.keys(keyStorageMap).forEach(function (id) {
    const el = document.getElementById(id);
    if (!el) return;
    const v = el.value.trim();
    if (!remember) { localStorage.removeItem(keyStorageMap[id]); return; }
    if (v) localStorage.setItem(keyStorageMap[id], v);
    // 空值不删：保留上次已保存的 Key，避免其他 Key 框为空时误删
  });
}
Object.keys(keyStorageMap).forEach(function (id) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('change', saveKeysNow);
});
document.getElementById('remember').addEventListener('change', saveKeysNow);

function selectedModels() {
  const boxes = document.querySelectorAll('input.model-check:checked');
  return Array.from(boxes).map(b => b.value);
}
function isSense() { return selectedModels().includes('sensenova'); }
function isAgnes() { return selectedModels().includes('agnes21') || selectedModels().includes('agnes25'); }
function isCF() { return selectedModels().some(isCFKey); }
function isMS() { return selectedModels().some(isMSKey); }
function isAll() { return selectedModels().length >= 2; }
let singleMode = false; // 默认多选；true 时勾选互斥（单选）
function checkAllModels(on) {
  const boxes = document.querySelectorAll('input.model-check');
  if (on && singleMode) {
    // 单选模式下「全选」只保留第一个，其余取消
    boxes.forEach((b, i) => { b.checked = (i === 0); });
  } else {
    boxes.forEach(b => { b.checked = on; });
  }
  toggleKeyUI();
  updatePickSummary();
  saveModels();
  if (typeof pruneRefForSelection === 'function') pruneRefForSelection();   // 全选/清空触发多选变化，清空发送引用（相册保留）
}
// ---------- 下拉弹层（即梦式）：无全屏遮罩，面板锚定在触发按钮下方 ----------
// 点击面板外 / 再点触发按钮 / Esc / 页面滚动 均关闭
const _dropHandlers = new Map();
function positionDropdown(card, anchorEl) {
  const r = anchorEl.getBoundingClientRect();
  const margin = 10;
  const gap = 4;
  const cw = card.offsetWidth || 520;
  let left = r.left;
  if (left + cw > window.innerWidth - margin) left = Math.max(margin, window.innerWidth - margin - cw);
  if (left < margin) left = margin;
  // 清空上一次的方向/高度约束
  card.style.top = 'auto';
  card.style.bottom = 'auto';
  card.style.maxHeight = '';
  const spaceBelow = window.innerHeight - margin - r.bottom;   // 按钮下方可用高度
  const spaceAbove = r.top - margin;                            // 按钮上方可用高度
  if (spaceBelow >= spaceAbove) {
    // 向下展开：贴着按钮底边，高度收缩到可用空间内（超出则内部滚动）
    card.style.top = (r.bottom + gap) + 'px';
    card.style.maxHeight = Math.max(140, spaceBelow - gap) + 'px';
  } else {
    // 向上展开：贴着按钮顶边，同样收缩 + 滚动
    card.style.bottom = (window.innerHeight - r.top + gap) + 'px';
    card.style.maxHeight = Math.max(140, spaceAbove - gap) + 'px';
  }
  card.style.left = left + 'px';
}
function openDrop(overlay, anchorEl) {
  if (!overlay) return;
  if (overlay.classList.contains('show')) { closeDrop(overlay); return; }   // 再点触发按钮 = 关闭
  closeAllDrops();   // 同一时间只开一个下拉
  overlay.classList.add('show');
  if (anchorEl) anchorEl.classList.add('drop-active');   // 触发按钮保持"选中"外观（同 hover）
  const panel = overlay.querySelector('.picker-card') || overlay;   // 定位的是内层卡片（overlay 是 pointer-events:none 的定位层）
  positionDropdown(panel, anchorEl);
  const onDown = function (e) {
    if (overlay.contains(e.target)) return;
    if (anchorEl && anchorEl.contains(e.target)) return;
    closeDrop(overlay);
  };
  _dropHandlers.set(overlay, { onDown: onDown, anchor: anchorEl });
  setTimeout(function () { document.addEventListener('mousedown', onDown); }, 0);
}
function closeDrop(card) {
  if (!card) return;
  card.classList.remove('show');
  const h = _dropHandlers.get(card);
  if (h) {
    document.removeEventListener('mousedown', h.onDown);
    if (h.anchor) h.anchor.classList.remove('drop-active');
    _dropHandlers.delete(card);
  }
}
function closeAllDrops() { _dropHandlers.forEach(function (h, card) { closeDrop(card); }); }
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAllDrops(); });
window.addEventListener('scroll', function (e) {   // 页面滚动时关闭（面板内滚动不触发）
  if (e.target === document || e.target === document.documentElement || e.target === document.body) closeAllDrops();
}, true);
window.addEventListener('resize', closeAllDrops);

// ---------- 弹层工厂：统一生成 picker 骨架 + 接管 open/close/遮罩/定位/焦点 ----------
// 每个弹层只声明「内容 + 行为」；壳（overlay/card/head/body/foot）与开关行为集中在这处维护。
// createPicker({ id, mode:'drop'|'modal', anchor, backdrop, title, closeAction, body, footer, onBeforeOpen, onClose })
//   → { id, el, body, foot, open, close, toggle, isOpen }
// modal 形态额外承担无障碍职责：role=dialog + aria-modal + aria-label、打开时焦点移入并锁定（Tab 循环）、
// Esc 关闭（输入框内打字时不关）、关闭时焦点归还触发元素。
const PICKERS = {};
function getPicker(id) { return PICKERS[id]; }
const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function createPicker(o) {
  const modal = o.mode === 'modal';
  const overlay = document.createElement('div');
  overlay.id = o.id;
  overlay.className = 'picker-overlay' + (modal ? '' : ' picker-drop');
  if (modal) {
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    if (o.title) overlay.setAttribute('aria-label', o.title.replace(/^[^\p{L}\p{N}]+/u, ''));   // 去掉标题前缀 emoji
    overlay.setAttribute('tabindex', '-1');   // 无可选焦点子元素时的兜底焦点目标
    if (o.backdrop) overlay.setAttribute('data-action', 'close-on-backdrop');
  }

  let inner = '<div class="picker-card">';
  if (o.title) {
    inner += '<div class="picker-head"><span>' + o.title + '</span><button type="button" class="picker-close" data-action="' + o.closeAction + '" title="关闭 (Esc)">✕</button></div>';
  }
  inner += '<div class="picker-body">' + (o.body || '') + '</div>';
  if (o.footer != null) inner += '<div class="picker-foot">' + o.footer + '</div>';
  inner += '</div>';
  overlay.innerHTML = inner;
  document.body.appendChild(overlay);

  let lastFocused = null;
  const focusables = function () {
    return Array.from(overlay.querySelectorAll(FOCUSABLE_SEL)).filter(function (el) { return el.offsetParent !== null; });
  };
  if (modal) {
    document.addEventListener('keydown', function (e) {
      if (!overlay.classList.contains('show')) return;
      if (e.key === 'Escape') {
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;   // 输入中按 Esc 不关（如角色描述）
        api.close();
        return;
      }
      if (e.key !== 'Tab') return;
      const nodes = focusables();
      if (!nodes.length) { e.preventDefault(); return; }
      const first = nodes[0], last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (!overlay.contains(active)) { e.preventDefault(); first.focus(); return; }   // 焦点逃出则拉回
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    });
  }

  const api = {
    id: o.id, el: overlay,
    body: overlay.querySelector('.picker-body'),
    foot: overlay.querySelector('.picker-foot'),
    open: function () {
      if (o.onBeforeOpen) o.onBeforeOpen(api);
      if (modal) {
        overlay.classList.add('show');
        lastFocused = document.activeElement;
        const nodes = focusables();
        if (nodes.length) nodes[0].focus(); else overlay.focus();   // 焦点移入对话框（onBeforeOpen 的延迟 focus 可覆盖）
      } else {
        const anchorEl = o.anchor ? document.getElementById(o.anchor) : null;
        openDrop(overlay, anchorEl);
      }
    },
    close: function () {
      if (modal) overlay.classList.remove('show'); else closeDrop(overlay);
      if (o.onClose) o.onClose(api);
      if (modal && lastFocused && typeof lastFocused.focus === 'function' && document.contains(lastFocused)) lastFocused.focus();   // 焦点归还
      lastFocused = null;
    },
    toggle: function () { (overlay.classList.contains('show') ? api.close : api.open)(); },
    isOpen: function () { return overlay.classList.contains('show'); }
  };
  PICKERS[o.id] = api;
  return api;
}
  createPicker({
    id: "modelPicker", mode: "drop"
    , anchor: "btnModelPick"
    , onBeforeOpen: function () { updatePickSummary(); }
    , onClose: function () { updatePickSummary(); }
    , title: "🎛️ 选择要生成的模型", closeAction: "close-model-picker"
    , body: "\n                <div class=\"mg-wrap\">\n          <div class=\"mg-tools\">\n            <span class=\"mg-title\">选择模型</span>\n            <button type=\"button\" class=\"btn-icon-text\" data-action=\"check-all-models\" data-on=\"true\"><svg viewBox=\"0 0 24 24\"><path d=\"M9 11l3 3L22 4\"/><path d=\"M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11\"/></svg>全选</button>\n            <button type=\"button\" class=\"btn-icon-text\" data-action=\"check-all-models\" data-on=\"false\"><svg viewBox=\"0 0 24 24\"><path d=\"M20 20H7L3 16C2.5 15.5 2.5 14.5 3 14L13 4C13.5 3.5 14.5 3.5 15 4L21 10C21.5 10.5 21.5 11.5 21 12L13 20\"/><path d=\"M16 13L7 4\"/></svg>清空</button>\n          </div>\n          <div class=\"mg-chips\">\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"sensenova\" checked><span>商汤</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"agnes21\" checked><span>Agnes 2.1</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"agnes25\" checked><span>Agnes 2.5</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"cfKlein4b\" checked><span>CF Klein 4B</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"cfKlein9b\" checked><span>CF Klein 9B</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"msZimg\" checked><span>魔搭 Z-Image</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"msQwen21\" checked><span>Qwen-Image 2.1</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"msKrea2\" checked><span>Krea 2 Turbo</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"msMoss\" checked><span>MOSS-Image-SFT</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"msMmh3\" checked><span>MiniMax-H3-Image</span></label>\n            <label class=\"mg-item\"><input type=\"checkbox\" class=\"model-check\" value=\"msFibo\"><span>Fibo-2.0-edit</span></label>\n          </div>\n        </div>\n      "
    , footer: "\n        <span id=\"pickCount\" class=\"pick-count\"></span>\n        <span><button type=\"button\" class=\"mini-btn\" data-action=\"close-model-picker\">✅ 完成</button></span>\n      "
  });
  createPicker({
    id: "modePicker", mode: "drop"
    , anchor: "btnModePick"
    , body: "\n        <label>创作类型</label>\n        <div class=\"mode-list\">\n          <button type=\"button\" class=\"mode-item active\" data-mode=\"t2i\" data-action=\"set-mode\"><svg width=\"1.32em\" height=\"1.32em\" viewBox=\"0 0 24 24\" preserveAspectRatio=\"xMidYMid meet\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\"><path d=\"M15 21 H7 A4 4 0 0 1 3 17 V7 A4 4 0 0 1 7 3 H17 A4 4 0 0 1 21 7 V12 L18.5 12 V7 A1.5 1.5 0 0 0 17 5.5 H7 A1.5 1.5 0 0 0 5.5 7 V17 A1.5 1.5 0 0 0 7 18.5 H15 Z\" fill=\"currentColor\"/><path d=\"M9 9 H14 A1 1 0 0 1 14 11 H9 A1 1 0 0 1 9 9 Z\" fill=\"currentColor\"/><path d=\"M9 13 H11 A1 1 0 0 1 11 15 H9 A1 1 0 0 1 9 13 Z\" fill=\"currentColor\"/><path d=\"M18.96 14.577a.727.727 0 0 1 1.34 0 4.577 4.577 0 0 0 2.395 2.413.737.737 0 0 1 0 1.352 4.577 4.577 0 0 0-2.395 2.413.727.727 0 0 1-1.34 0 4.578 4.578 0 0 0-2.395-2.413.738.738 0 0 1 0-1.352 4.577 4.577 0 0 0 2.394-2.413Z\" fill=\"currentColor\"/></svg>文生图</button>\n          <button type=\"button\" class=\"mode-item\" data-mode=\"i2i\" data-action=\"set-mode\"><svg width=\"1.28em\" height=\"1.28em\" viewBox=\"0 0 24 24\" preserveAspectRatio=\"xMidYMid meet\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\"><path d=\"M16.393 2.607a5 5 0 0 1 5 5v4.265A6 6 0 0 0 19.6 11.6c-.07 0-.139.002-.207.004V7.607a3 3 0 0 0-3-3H7.607a3 3 0 0 0-3 3v7.728l3.559-3.69a3.161 3.161 0 0 1 4.357-.184l2.536 2.219a5.992 5.992 0 0 0-1.05 1.74l-2.804-2.454a1.161 1.161 0 0 0-1.6.067l-4.628 4.8a2.998 2.998 0 0 0 2.63 1.56h6.265c.23.738.601 1.414 1.08 2H7.606l-.256-.007a5 5 0 0 1-4.634-3.956l-.068-.064.044-.047a5.01 5.01 0 0 1-.079-.67l-.007-.257V7.607a5 5 0 0 1 5-5h8.786Zm-.704 4.23a1.556 1.556 0 1 1 0 3.112 1.556 1.556 0 0 1 0-3.112Z\" fill=\"currentColor\"/><path d=\"M18.96 14.577a.727.727 0 0 1 1.34 0 4.577 4.577 0 0 0 2.395 2.413.737.737 0 0 1 0 1.352 4.577 4.577 0 0 0-2.395 2.413.727.727 0 0 1-1.34 0 4.578 4.578 0 0 0-2.395-2.413.738.738 0 0 1 0-1.352 4.577 4.577 0 0 0 2.394-2.413Z\" fill=\"currentColor\"/></svg>图生图</button>\n        </div>\n      "
    , footer: null
  });
  createPicker({
    id: "videoPicker", mode: "modal"
    , backdrop: true
    , onBeforeOpen: function () { vPickRefresh(); }
    , onClose: function () { vPickRefresh(); }
    , title: "🎛️ 选择要生成的视频模型", closeAction: "close-video-picker"
    , body: "\n        <div class=\"mg-wrap\">\n          <div class=\"mg-tools\">\n            <span class=\"inline-flex\">\n              <label class=\"mode-toggle\" title=\"切换：单选（互斥）/ 多选（可多选）\">\n                <input type=\"checkbox\" id=\"vModeSwitch\" checked>\n                <span class=\"mode-thumb\" aria-hidden=\"true\"></span>\n                <span class=\"mode-seg\" id=\"vModeSingleLbl\">单选</span>\n                <span class=\"mode-seg\" id=\"vModeMultiLbl\">多选</span>\n              </label>\n              <button type=\"button\" class=\"mini-btn\" data-action=\"check-all-video-models\" data-on=\"true\">全选</button>\n              <button type=\"button\" class=\"mini-btn\" data-action=\"check-all-video-models\" data-on=\"false\">清空</button>\n            </span>\n          </div>\n          <div class=\"mg-sec\">Agnes（本地转发/线上直连）</div>\n          <label class=\"mg-item\"><input type=\"checkbox\" class=\"v-model-check\" value=\"agnesVideo\" checked> Agnes Video 2.5 Flash</label>\n        </div>\n      "
    , footer: "\n        <span id=\"vPickCount\" class=\"pick-count\"></span>\n        <span><button type=\"button\" class=\"mini-btn\" data-action=\"close-video-picker\">✅ 完成</button></span>\n      "
  });
  createPicker({
    id: "charPicker", mode: "modal"
    , backdrop: true
    , onBeforeOpen: function () { var e=document.getElementById('charErr'),s=document.getElementById('charStatus'); if(e)e.textContent=''; if(s)s.textContent=''; setTimeout(function(){var d=document.getElementById('charDesc'); if(d)d.focus();},50); }
    , title: "✨ 一键生成角色设定图", closeAction: "close-char-picker"
    , body: "\n        <label>角色描述（写清发色/瞳色/服装等特征）</label>\n        <textarea id=\"charDesc\" placeholder=\"例如：银发红瞳的少女剑士，白色校服+藏青短裙，手持长刀\"></textarea>\n        <label class=\"mt-12\">用哪个图像模型生成</label>\n        <select id=\"charModel\">\n          <option value=\"msZimg\" selected>魔搭 Z-Image（免费，质量好）</option>\n          <option value=\"msQwen21\">Qwen-Image 2.1</option>\n          <option value=\"msKrea2\">Krea 2 Turbo</option>\n          <option value=\"msMoss\">MOSS-Image-SFT</option>\n          <option value=\"agnes25\">Agnes 图像 2.5</option>\n          <option value=\"agnes21\">Agnes 图像 2.1</option>\n          <option value=\"sensenova\">商汤</option>\n          <option value=\"cfKlein4b\">Cloudflare FLUX.2 Klein 4B</option>\n          <option value=\"cfKlein9b\">Cloudflare FLUX.2 Klein 9B</option>\n        </select>\n        <div id=\"charErr\" class=\"err\"></div>\n      "
    , footer: "\n        <span id=\"charStatus\" class=\"pick-count\"></span>\n        <span><button type=\"button\" id=\"btnCharGen\" class=\"mini-btn\" data-action=\"gen-char-sheet\">🎨 生成并设为参考图</button></span>\n      "
  });
  createPicker({
    id: "sizeSettings", mode: "drop"
    , anchor: "btnSizeSettings"
    , onBeforeOpen: function () { renderSizeMode(); }
    , title: "📐 生成设置", closeAction: "close-size-settings"
    , body: "\n        <label>画面比例</label>\n        <div class=\"ratio-row\" id=\"ratioRow\"></div>\n        <label class=\"mt-14\">分辨率</label>\n        <div class=\"res-row\" id=\"resRow\"></div>\n        <div id=\"sizeHint\" class=\"size-hint\" hidden></div>\n      "
    , footer: "\n        <span></span>\n        <span><button type=\"button\" class=\"mini-btn\" data-action=\"close-size-settings\">✅ 完成</button></span>\n      "
  });
  createPicker({
    id: "countPicker", mode: "drop"
    , anchor: "btnCountPick"
    , body: "\n        <label>选择生成数量</label>\n        <div class=\"pill-row\" id=\"countPills\"></div>\n      "
    , footer: null
  });
  createPicker({
    id: "descModelPicker", mode: "drop"
    , anchor: "btnDescModel"
    , title: "⚙️ 反推模型", closeAction: "close-desc-picker"
    , body: "\n        <label>选择反推模型</label>\n        <div class=\"pill-row\" id=\"descPills\"></div>\n      "
    , footer: null
  });
  createPicker({
    id: "promptLib", mode: "drop"
    , anchor: "btnPromptLib"
    , onBeforeOpen: function () { renderLib(); }
    , title: "📜 提示词库", closeAction: "close-prompt-lib"
    , body: "\n        <div class=\"lib-head\">\n          <span class=\"lib-note\">点击条目填入提示词</span>\n          <button type=\"button\" class=\"ghost lib-clear\" data-action=\"clear-lib\">清空全部</button>\n        </div>\n        <div id=\"libList\" class=\"lib-list\"></div>\n      "
    , footer: "\n        <span id=\"libPickCount\" class=\"pick-count\"></span>\n        <span><button type=\"button\" class=\"mini-btn\" data-action=\"close-prompt-lib\">✅ 完成</button></span>\n      "
  });
  createPicker({
    id: "videoSettings", mode: "modal"
    , backdrop: true
    , title: "🎬 视频生成设置", closeAction: "close-video-settings"
    , body: "\n        <label>分辨率</label>\n        <div class=\"pill-row\" id=\"vSizePills\"></div>\n        <label class=\"mt-16\">时长（秒）</label>\n        <div class=\"pill-row\" id=\"vSecondsPills\"></div>\n      "
    , footer: "\n        <span></span>\n        <span><button type=\"button\" class=\"mini-btn\" data-action=\"close-video-settings\">✅ 完成</button></span>\n      "
  });


// 文生图面板：把消息区滚到底部。#panel-image 是视口钉定的全宽内部滚动容器（body 不滚），
// 滚到底要作用在 #panel-image 本身；image.js / batch.js 追加新消息后用它显示最新消息
function scrollImagePanelToBottom() {
  const panel = document.getElementById('panel-image');
  if (panel) panel.scrollTo({ top: panel.scrollHeight, behavior: 'smooth' });
}

function openModelPicker() { getPicker('modelPicker').open(); }
function closeModelPicker() { getPicker('modelPicker').close(); }
function updatePickSummary() {
  const n = selectedModels().length;
  const modeTxt = singleMode ? '单选' : '多选';
  const s = document.getElementById('pickSummary');
  if (s) s.textContent = '已选 ' + n + ' 个 · ' + modeTxt;
  const c = document.getElementById('pickCount');
  if (c) c.textContent = '已选 ' + n + ' 个模型 · ' + modeTxt;
}
// 当前勾选的模型是否支持参考图（Agnes / 商汤 / Qwen-Image / MiniMax-H3 / Fibo / CF Klein 支持）
// 只要有一个选中的模型支持，就显示参考图入口；生成时各模型按自身支持情况决定是否发送
function refImageSupported() {
  const sels = selectedModels();
  return sels.some(m => m === 'agnes21' || m === 'agnes25' || m === 'msFibo' || m === 'sensenova' || m === 'msQwen21' || m === 'msMmh3' || m === 'cfKlein4b' || m === 'cfKlein9b');
}

function toggleKeyUI() {
  updateSizeOptions();
  updatePromptCount();
  // 参考图相册列（拍立得卡片，含空状态「＋」卡片）：模型支持参考图时始终给出卡片添加位
  if (typeof syncRefColVisibility === 'function') syncRefColVisibility();
}

// ---- 各模型支持的尺寸（按官方文档逐家核实，来源见各条注释）--------------------------------
// 数组第一项 = 该模型默认尺寸；值为 null = 模型输出尺寸固定，不参与多选时的尺寸交集。
const SIZE_FIXED_CF_FLUX = '1024x1024';
const MODEL_SIZES = {
  // 商汤日日新 U1.6 Lite：官方规则「W/H 为 32 的倍数、512–4096、比例 ≤ 3:1」，支持 2K/4K 常量或精确 WxH。
  // 下列为 8 比例 × 1K/2K/3K/4K 的合法档位（16:9·9:16·2:3·3:2 的 2K 采用官方建议值），全部满足上述约束
  sensenova: ['1024x1024', '2048x2048', '3072x3072', '4096x4096', '768x1024', '1536x2048', '2304x3072', '3072x4096', '1024x768', '2048x1536', '3072x2304', '4096x3072', '1024x576', '2720x1536', '3072x1728', '4096x2304', '576x1024', '1536x2720', '1728x3072', '2304x4096', '672x1024', '1664x2496', '2048x3072', '2720x4096', '1024x672', '2496x1664', '3072x2048', '4096x2720', '2048x864', '3072x1312', '4096x1760'],
  // Agnes 2.1 / 2.5（官方文档 agnes-image-2.x-flash「尺寸与宽高比」；2.5 与 2.1 支持尺寸一致）
  // 档位 1K/2K/3K/4K × 比例 1:1·3:4·4:3·16:9·9:16·2:3·3:2·21:9；"1024x768" 等精确尺寸会被标准化，故不再提供
  agnes21:   ['1024x1024', '2048x2048', '3072x3072', '4096x4096', '864x1152', '1728x2304', '2592x3456', '3456x4608', '1152x864', '2304x1728', '3456x2592', '4608x3456', '1312x736', '2624x1472', '3936x2208', '5248x2944', '736x1312', '1472x2624', '2208x3936', '2944x5248', '832x1248', '1664x2496', '2496x3744', '3328x4992', '1248x832', '2496x1664', '3744x2496', '4992x3328', '1568x672', '3136x1344', '4704x2016', '6272x2688'],
  agnes25:   ['1024x1024', '2048x2048', '3072x3072', '4096x4096', '864x1152', '1728x2304', '2592x3456', '3456x4608', '1152x864', '2304x1728', '3456x2592', '4608x3456', '1312x736', '2624x1472', '3936x2208', '5248x2944', '736x1312', '1472x2624', '2208x3936', '2944x5248', '832x1248', '1664x2496', '2496x3744', '3328x4992', '1248x832', '2496x1664', '3744x2496', '4992x3328', '1568x672', '3136x1344', '4704x2016', '6272x2688'],
  // 魔搭 Z-Image-Turbo（github.com/Tongyi-MAI/Z-Image README「Recommended Parameters」）：
  // 官方推荐 512×512 ~ 2048×2048（按总像素面积计，任意宽高比）
  msZimg:    ['1024x1024', '1280x720', '720x1280', '1344x768', '768x1344', '1152x864', '864x1152', '1536x1024', '1024x1536', '2048x1024', '1024x2048', '2048x2048', '2048x1536', '1536x2048', '2048x1376', '1376x2048', '2048x1152', '1152x2048'],
  // 魔搭新增（均走异步通道，网关会归一化到最接近档位；实测 1024×1024 可行）
  msQwen21:  ['1024x1024', '1280x720', '720x1280', '1152x864', '864x1152', '1536x1024', '1024x1536', '2048x1024', '1024x2048', '2048x2048', '2048x1536', '1536x2048', '2048x1376', '1376x2048', '2048x1152', '1152x2048'],
  msKrea2:   ['1024x1024', '1280x720', '720x1280', '1152x864', '864x1152', '1536x1024', '1024x1536', '2048x1024', '1024x2048', '2048x2048', '2048x1152', '1152x2048', '2048x1536', '1536x2048', '2048x1376', '1376x2048'],
  msMoss:    ['1024x1024', '1280x720', '720x1280', '1152x864', '864x1152', '1536x1024', '1024x1536', '2048x1024', '1024x2048', '2048x2048', '2048x1536', '1536x2048', '2048x1376', '1376x2048', '2048x1152', '1152x2048'],
  // MiniMax-H3-Image（魔搭托管）：实测 W/H 均 ∈ [64,2048]（超界报 400），1024/2048 档位全部可用；官方 16MP 大尺寸仅 MiniMax 自家 API 支持
  msMmh3:    ['1024x1024', '1280x720', '720x1280', '1152x864', '864x1152', '1536x1024', '1024x1536', '2048x1024', '1024x2048', '2048x2048', '2048x1536', '1536x2048', '2048x1376', '1376x2048', '2048x1152', '1152x2048'],
  // Fibo-2.0-edit-turbo 是图像编辑模型，必须有参考图（无参考图会报错）；实测支持多种尺寸，与其它魔搭模型同表
  msFibo:    ['1024x1024', '1280x720', '720x1280', '1152x864', '864x1152', '1536x1024', '1024x1536', '2048x1024', '1024x2048', '2048x2048', '2048x1536', '1536x2048', '2048x1376', '1376x2048', '2048x1152', '1152x2048'],
  // FLUX.2 Klein（4B/9B）：官方 width/height 范围均为 256-1920（默认 1024×768），steps 固定 4。
  // 档位覆盖 8 比例 × 1K/1.5K/最大档（各边 ≤1920）：1:1 / 3:4 / 4:3 / 16:9 / 9:16 / 2:3 / 3:2 / 21:9
  cfKlein4b: ['1024x1024', '1536x1536', '1920x1920', '864x1152', '1152x1536', '1440x1920', '1152x864', '1536x1152', '1920x1440', '1344x768', '1440x720', '1920x1080', '768x1344', '720x1440', '1080x1920', '832x1248', '1280x1920', '1248x832', '1920x1280', '1568x672', '1920x824'],
  cfKlein9b: ['1024x1024', '1536x1536', '1920x1920', '864x1152', '1152x1536', '1440x1920', '1152x864', '1536x1152', '1920x1440', '1344x768', '1440x720', '1920x1080', '768x1344', '720x1440', '1080x1920', '832x1248', '1280x1920', '1248x832', '1920x1280', '1568x672', '1920x824'],
};

// ---------- 分段胶囊按钮（替代下拉/数字输入，参考视频生成 UI 风格） ----------
// source: { get: () => 当前值, set: (v) => 写入值, options: () => [{value,label}] }
// 返回 sync 函数：值/选项被程序化改动后调用它刷新胶囊高亮
function bindPills(container, source) {
  function sync() {
    const cur = String(source.get());
    container.innerHTML = source.options().map(function (o) {
      return '<button type="button" class="pill' + (String(o.value) === cur ? ' active' : '') + '" data-value="' + o.value + '"' + (o.title ? ' title="' + o.title + '"' : '') + '>' + o.label + '</button>';
    }).join('');
    container.querySelectorAll('.pill').forEach(function (b) {
      b.addEventListener('click', function () {
        const v = b.dataset.value;
        if (v === String(source.get())) return;
        source.set(v);
        sync();
      });
    });
    if (source.onSync) source.onSync();
  }
  sync();
  return sync;
}

// ---------- 生成设置：即梦式「画面比例 + 分辨率 + 尺寸」 ----------
// 尺寸「选择态」由 state.sizeMode（比例+分辨率）+ currentSizeList() 推导，具体像素值用 currentSize() 读取（纯 JS，无隐藏下拉）
// 并吸附到勾选模型支持的最接近档位（保证发给上游的值一定合法）
const SIZE_RATIOS = [
  { id: 'auto', label: '智能', base: 0 },
  { id: '1:1', label: '1:1', base: 1024 },
  { id: '3:4', label: '3:4', base: 1152 },
  { id: '16:9', label: '16:9', base: 1312 },
  { id: '4:3', label: '4:3', base: 1152 },
  { id: '9:16', label: '9:16', base: 1312 },
  { id: '2:3', label: '2:3', base: 1248 },
  { id: '3:2', label: '3:2', base: 1248 },
  { id: '21:9', label: '21:9', base: 1568 }
];
const SIZE_RES = [
  { id: '1K', label: '1K', mul: 1 },
  { id: '2K', label: '2K', mul: 2 },
  { id: '3K', label: '3K', mul: 3 },
  { id: '4K', label: '4K', mul: 4 }
];

let _sizeModelNote = '';

function clampSizeV(v) {
  v = Math.round(parseInt(v, 10) || 0);
  return Math.min(4096, Math.max(256, v || 256));
}
function sizeDist(a, b) {
  const pa = String(a).split('x'), pb = String(b).split('x');
  const wa = +pa[0] || 1, ha = +pa[1] || 1, wb = +pb[0] || 1, hb = +pb[1] || 1;
  return Math.abs(Math.log((wa / ha) / (wb / hb))) * 2 + Math.abs(Math.log((wa * ha) / (wb * hb)));
}
function currentSizeList() {
  const sels = selectedModels();
  const rigid = sels.filter(function (mk) { return MODEL_SIZES[mk]; });
  const fixedOnly = sels.length > 0 && rigid.length === 0;
  if (!sels.length) return MODEL_SIZES.sensenova.slice();
  if (sels.length === 1) return (MODEL_SIZES[sels[0]] || [SIZE_FIXED_CF_FLUX]).slice();
  if (fixedOnly) return [SIZE_FIXED_CF_FLUX];
  let list = rigid.reduce(function (acc, mk) {
    return acc.filter(function (v) { return MODEL_SIZES[mk].indexOf(v) >= 0; });
  }, MODEL_SIZES[rigid[0]].slice());
  if (!list.length) list = MODEL_SIZES[rigid[0]].slice();
  return list;
}
function nearestSize(list, target) {
  let best = list[0], bd = Infinity;
  for (const v of list) { const d = sizeDist(v, target); if (d < bd) { bd = d; best = v; } }
  return best;
}
function targetSizeFor(mode) {
  const list = currentSizeList();
  if (!list.length) return '';
  if (mode.ratio === 'auto') return list[0];
  const p = String(mode.ratio).split(':');
  const rw = +p[0] || 1, rh = +p[1] || 1;
  const ratioDef = SIZE_RATIOS.find(function (r) { return r.id === mode.ratio; });
  const resDef = SIZE_RES.find(function (r) { return r.id === mode.res; });
  const edge = ((ratioDef && ratioDef.base) || 1024) * ((resDef && resDef.mul) || 2);
  const tw = rw >= rh ? edge : Math.round(edge * rw / rh);
  const th = rw >= rh ? Math.round(edge * rh / rw) : edge;
  return nearestSize(list, tw + 'x' + th);
}
// 「比例+分辨率」的原始目标像素（不依赖任何模型的档位表）：如 16:9 + 2K → 2048x1152
function rawTargetFor(mode) {
  if (!mode || mode.ratio === 'auto') return '1024x1024';
  const p = String(mode.ratio).split(':');
  const rw = +p[0] || 1, rh = +p[1] || 1;
  const ratioDef = SIZE_RATIOS.find(function (r) { return r.id === mode.ratio; });
  const resDef = SIZE_RES.find(function (r) { return r.id === mode.res; });
  const edge = ((ratioDef && ratioDef.base) || 1024) * ((resDef && resDef.mul) || 2);
  const tw = rw >= rh ? edge : Math.round(edge * rw / rh);
  const th = rw >= rh ? Math.round(edge * rh / rw) : edge;
  return tw + 'x' + th;
}
// 单模型生效尺寸（多选智能尺寸的核心）：每个模型独立吸附到「自己档位表」里最接近用户意图的档位，
// 不再要求所有勾选模型共用同一尺寸（旧的交集逻辑常把可选项压成只剩一两个尺寸）
// - 比例=智能：返回该模型自己的默认档（档位表第一项）
// - 固定尺寸模型：返回固定值
function sizeForModel(mk) {
  const list = MODEL_SIZES[mk];
  if (!list) return SIZE_FIXED_CF_FLUX;
  if (state.sizeMode.ratio === 'auto') return list[0];
  return nearestSize(list, rawTargetFor(state.sizeMode));
}
// 当前生效的最终像素尺寸（摘要显示用）：单选=该模型档位；多选=第一个选中模型的档位
// （生成时各模型实际按 sizeForModel 取自己的最近档，不再强制同一尺寸）
function currentSize() {
  const sels = selectedModels();
  if (!sels.length) return '1024x1024';
  return sizeForModel(sels[0]);
}
// 旧版 size_sel 迁移：反查最接近的「比例+分辨率」组合
function bestPairFor(size) {
  let best = { ratio: 'auto', res: '2K', cw: 1536, ch: 1536 }, bd = Infinity;
  for (const r of SIZE_RATIOS) {
    if (r.id === 'auto') continue;
    for (const res of SIZE_RES) {
      const t = targetSizeFor({ ratio: r.id, res: res.id, cw: 1536, ch: 1536 });
      if (!t) continue;
      const d = sizeDist(t, size);
      if (d < bd) { bd = d; best = { ratio: r.id, res: res.id, cw: 1536, ch: 1536 }; }
    }
  }
  return best;
}
function updateSizeHint() {
  const hint = document.getElementById('sizeHint');
  if (!hint) return;
  const msg = _sizeModelNote;
  hint.textContent = msg;
  hint.hidden = !msg;
}
function renderSizeMode() {
  const ratioRow = document.getElementById('ratioRow');
  const resRow = document.getElementById('resRow');
  if (!ratioRow || !resRow) return;
  ratioRow.innerHTML = SIZE_RATIOS.map(function (r) {
    const active = state.sizeMode.ratio === r.id;
    let ico;
    if (r.id === 'auto') {
      ico = '<span class="ratio-ico"><i class="rbox rbox-auto"></i></span>';
    } else {
      const p = r.id.split(':');
      const rw = +p[0], rh = +p[1];
      const bw = rw >= rh ? 22 : Math.max(6, Math.round(22 * rw / rh));
      const bh = rw >= rh ? Math.max(6, Math.round(22 * rh / rw)) : 22;
      ico = '<span class="ratio-ico"><i class="rbox" style="width:' + bw + 'px;height:' + bh + 'px"></i></span>';
    }
    return '<button type="button" class="ratio-item' + (active ? ' active' : '') + '" data-ratio="' + r.id + '">' + ico + '<span>' + r.label + '</span></button>';
  }).join('');
  ratioRow.querySelectorAll('.ratio-item').forEach(function (b) {
    b.addEventListener('click', function () {
      if (state.sizeMode.ratio === b.dataset.ratio) return;
      state.sizeMode.ratio = b.dataset.ratio;
      applySizeMode();
    });
  });
  // 分辨率胶囊：隐藏「与更低档位吸附到同一尺寸」的档位（如 msKrea2 上限 2048，3K/4K 会与 2K 相同，不显示）
  // 多选智能：按每个模型各自的档位表吸附，只有「所有选中模型」都与低档位相同时才隐藏（某一家到顶不连累其它家）
  const calcRatio = (state.sizeMode.ratio && state.sizeMode.ratio !== 'auto') ? state.sizeMode.ratio : '1:1';
  let sizeLists = selectedModels().filter(function (mk) { return MODEL_SIZES[mk]; }).map(function (mk) { return MODEL_SIZES[mk]; });
  if (selectedModels().length > 0 && !sizeLists.length) sizeLists = [[SIZE_FIXED_CF_FLUX]];   // 全是固定尺寸模型：各档都吸附到同一值
  let prevResSizes = sizeLists.length ? sizeLists.map(function () { return null; }) : null;
  const hiddenRes = {};
  SIZE_RES.forEach(function (r) {
    const t = rawTargetFor({ ratio: calcRatio, res: r.id });
    const sizes = sizeLists.map(function (list) { return nearestSize(list, t); });
    if (prevResSizes && sizes.every(function (s, i) { return s === prevResSizes[i]; })) hiddenRes[r.id] = true;
    prevResSizes = sizes;
  });
  // 当前选中的分辨率若被隐藏，回退到最高可见档并同步尺寸/摘要
  if (hiddenRes[state.sizeMode.res]) {
    for (let i = SIZE_RES.length - 1; i >= 0; i--) {
      if (!hiddenRes[SIZE_RES[i].id]) { state.sizeMode.res = SIZE_RES[i].id; break; }
    }
    updateSizeSummary();
    saveSizeMode();
  }
  resRow.innerHTML = SIZE_RES.filter(function (r) { return !hiddenRes[r.id]; }).map(function (r) {
    return '<button type="button" class="res-item' + (state.sizeMode.res === r.id ? ' active' : '') + '" data-res="' + r.id + '">' + r.label + '</button>';
  }).join('');
  resRow.querySelectorAll('.res-item').forEach(function (b) {
    b.addEventListener('click', function () {
      if (state.sizeMode.res === b.dataset.res) return;
      state.sizeMode.res = b.dataset.res;
      applySizeMode();
    });
  });
}
function applySizeMode() {
  saveSizeMode();
  renderSizeMode();
  updateSizeHint();
  updateSizeSummary();   // 工具条「生成设置 WxH · N」摘要同步刷新
}
function saveSizeMode() { _ssSetJson('size_mode', state.sizeMode); }

// 数量（1–8）：纯 JS 状态，胶囊按钮只作视图（数据与视图分离）

const countPillsEl = document.getElementById('countPills');
let countPillsSync = null;
if (countPillsEl) {
  countPillsSync = bindPills(countPillsEl, {
    get: function () { return String(state._countSel); },
    set: function (v) { state._countSel = Math.min(8, Math.max(1, parseInt(v, 10) || 1)); saveCount(); updateBtn(); },
    options: function () { return [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return { value: String(n), label: String(n) }; }); },
    onSync: function () { updateSizeSummary(); updateCountSummary(); }
  });
}

// 生成设置摘要按钮 + 弹窗（数量已拆到独立按钮，这里只显示尺寸）
function updateSizeSummary() {
  const el = document.getElementById('sizeSummary');
  if (!el) return;
  el.textContent = currentSize() || '—';
  // 多选且各家实际尺寸不一致时，摘要显示第一个模型的档位，悬停提示「各模型独立吸附」
  const sels = selectedModels();
  const sizes = sels.filter(function (mk) { return MODEL_SIZES[mk]; }).map(function (mk) { return sizeForModel(mk); });
  el.title = (sels.length > 1 && new Set(sizes).size > 1) ? '多选：各模型自动吸附自身最接近档位' : '';
}
function openSizeSettings() { getPicker('sizeSettings').open(); }
function closeSizeSettings() { getPicker('sizeSettings').close(); }

// 数量独立按钮 + 弹层（参考即梦：工具栏「N张」按钮，点开选 1–8）
function updateCountSummary() {
  const el = document.getElementById('countSummary');
  if (!el) return;
  el.textContent = state._countSel + '张';
}
function openCountPicker() { getPicker('countPicker').open(); }

// 创作类型（文生图 t2i / 图生图 i2i）：图生图 = 批量图生图能力，输入框左侧出现参考图列

function openModePicker() { getPicker('modePicker').open(); }
function closeModePicker() { getPicker('modePicker').close(); }
// 创作类型触发按钮图标：随选中模式切换为对应图标（与弹层内图标一致，尺寸匹配文字高度）
const MODE_ICON_SVGS = {
  t2i: '<svg id="modeIcon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="width:1.32em;height:1.32em"><path d="M15 21 H7 A4 4 0 0 1 3 17 V7 A4 4 0 0 1 7 3 H17 A4 4 0 0 1 21 7 V12 L18.5 12 V7 A1.5 1.5 0 0 0 17 5.5 H7 A1.5 1.5 0 0 0 5.5 7 V17 A1.5 1.5 0 0 0 7 18.5 H15 Z"/><path d="M9 9 H14 A1 1 0 0 1 14 11 H9 A1 1 0 0 1 9 9 Z"/><path d="M9 13 H11 A1 1 0 0 1 11 15 H9 A1 1 0 0 1 9 13 Z"/><path d="M18.96 14.577a.727.727 0 0 1 1.34 0 4.577 4.577 0 0 0 2.395 2.413.737.737 0 0 1 0 1.352 4.577 4.577 0 0 0-2.395 2.413.727.727 0 0 1-1.34 0 4.578 4.578 0 0 0-2.395-2.413.738.738 0 0 1 0-1.352 4.577 4.577 0 0 0 2.394-2.413Z"/></svg>',
  i2i: '<svg id="modeIcon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="width:1.28em;height:1.28em"><path d="M16.393 2.607a5 5 0 0 1 5 5v4.265A6 6 0 0 0 19.6 11.6c-.07 0-.139.002-.207.004V7.607a3 3 0 0 0-3-3H7.607a3 3 0 0 0-3 3v7.728l3.559-3.69a3.161 3.161 0 0 1 4.357-.184l2.536 2.219a5.992 5.992 0 0 0-1.05 1.74l-2.804-2.454a1.161 1.161 0 0 0-1.6.067l-4.628 4.8a2.998 2.998 0 0 0 2.63 1.56h6.265c.23.738.601 1.414 1.08 2H7.606l-.256-.007a5 5 0 0 1-4.634-3.956l-.068-.064.044-.047a5.01 5.01 0 0 1-.079-.67l-.007-.257V7.607a5 5 0 0 1 5-5h8.786Zm-.704 4.23a1.556 1.556 0 1 1 0 3.112 1.556 1.556 0 0 1 0-3.112Z"/><path d="M18.96 14.577a.727.727 0 0 1 1.34 0 4.577 4.577 0 0 0 2.395 2.413.737.737 0 0 1 0 1.352 4.577 4.577 0 0 0-2.395 2.413.727.727 0 0 1-1.34 0 4.578 4.578 0 0 0-2.395-2.413.738.738 0 0 1 0-1.352 4.577 4.577 0 0 0 2.394-2.413Z"/></svg>'
};
function setModeIcon() {
  const old = document.getElementById('modeIcon');
  if (!old) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = MODE_ICON_SVGS[state._genMode] || MODE_ICON_SVGS.t2i;
  old.replaceWith(tmp.firstElementChild);
}
function setMode(m) {
  state._genMode = (m === 'i2i') ? 'i2i' : 't2i';
  try { localStorage.setItem('genMode', state._genMode); } catch (e) {}
  document.getElementById('modeSummary').textContent = (state._genMode === 'i2i') ? '图生图' : '文生图';
  setModeIcon();
  document.querySelectorAll('#modePicker .mode-item').forEach(function (b) {
    b.classList.toggle('active', b.dataset.mode === state._genMode);
  });
  applyGenMode();
  closeModePicker();
}
function applyGenMode() {
  const i2i = state._genMode === 'i2i';
  // 相册列：图生图始终显示；文生图与图生图一致，模型支持参考图时就有卡片添加位（文生图最多一张）
  if (typeof syncRefColVisibility === 'function') syncRefColVisibility();
  else {
    const refCol = document.getElementById('refCol');
    if (refCol) refCol.hidden = !(i2i || refImageSupported());
  }
  if (typeof capRefImagesForMode === 'function') capRefImagesForMode();   // 文生图：按所选模型裁掉多余张数（Agnes 6 / 商汤 5 / 其它 1）
  if (typeof pruneRefForSelection === 'function') pruneRefForSelection();   // 相册已保留，切模式后重算文生图发送引用
  // 切换模式时重置参考图视图：收起「查看全部」网格，恢复 composerMain
  const main = document.getElementById('composerMain');
  if (main) main.hidden = false;
  const view = document.getElementById('refViewExpanded');
  if (view) view.hidden = true;
  const prompt = document.getElementById('prompt');
  if (prompt) prompt.placeholder = ' ';   // 提示语由打字机占位层展示，原生 placeholder 留空格（供 :placeholder-shown 判断）
  // 反推按钮：仅图生图显示
  const descBtn = document.getElementById('btnDescModel');
  if (descBtn) descBtn.hidden = !i2i;
  updateBtn();   // 模式切换后刷新生成键可用状态（i2i 按参考图、t2i 按提示词）
}
// 初始化：恢复模式按钮文案 + 应用模式
(function initGenMode() {
  const el = document.getElementById('modeSummary');
  if (el) el.textContent = (state._genMode === 'i2i') ? '图生图' : '文生图';
  setModeIcon();
  document.querySelectorAll('#modePicker .mode-item').forEach(function (b) {
    b.classList.toggle('active', b.dataset.mode === state._genMode);
  });
  applyGenMode();
})();

function updateSizeOptions() {
  const sels = selectedModels();
  const rigid = sels.filter(function (mk) { return MODEL_SIZES[mk]; });   // 会把尺寸发给上游的模型
  const fixedOnly = sels.length > 0 && rigid.length === 0;               // 全是固定输出尺寸的模型
  _sizeModelNote = '';
  if (sels.length === 1 && !MODEL_SIZES[sels[0]]) _sizeModelNote = '该模型输出尺寸固定，不随此处选择变化。';
  else if (fixedOnly) _sizeModelNote = '所选模型输出尺寸都固定，此处仅供占位。';
  else if (rigid.length > 1) {
    // 多选智能尺寸：各模型独立吸附自己的最近档；实际尺寸不一致时列出各家生效值（最多列 4 家）
    const distinct = Array.from(new Set(rigid.map(function (mk) { return sizeForModel(mk); })));
    if (distinct.length > 1) {
      const parts = rigid.slice(0, 4).map(function (mk) { return modelLabel(mk) + ' ' + sizeForModel(mk); });
      _sizeModelNote = '多选：各模型自动吸附自身最接近档位 — ' + parts.join(' / ') + (rigid.length > 4 ? ' / …' : '');
    }
  }
  // 尺寸由「比例+分辨率」推导，各模型经 sizeForModel 吸附到自身支持的最接近档位，无需隐藏下拉
  updateSizeHint();
  renderSizeMode();
  updateSizeSummary();
}

function getKey() {
  if (isAll()) {
    // 全部模式：至少有一个 Key 即可（缺 Key 的模型自动跳过）
    const have = [];
    if (keySense.value.trim()) have.push('商汤');
    if (keyAgnes.value.trim()) have.push('Agnes');
    if (keyCF.value.trim()) have.push('Cloudflare');
    if (keyMS.value.trim()) have.push('魔搭');
    if (!have.length) { showErr('「全部」模式请至少填写一个 API Key'); return null; }
    return true;
  }
  const sels = selectedModels();
  if (!sels.length) { showErr('请至少勾选一个模型'); return null; }
  const missing = sels.filter(mk => {
    const m = MODEL_LIST.find(x => x.key === mk);
    if (!m) return false;
    return !document.getElementById(m.keyEl).value.trim();
  });
  if (missing.length === sels.length) {
    showErr('勾选的模型都还没填 API Key：请在「API Key」页签填写对应 Key 再生成');
    return null;
  }
  return true;
}

// ---------- 全局提示 Toast（自动消失、悬停暂停、带进度条、可手动关闭） ----------
// Toast 图标：实心圆 + 白色符号（SVG，与视觉稿一致）；warning 用设计稿同款橙色 #F9A516
const _toastIconSvg = (color, glyph) =>
  '<svg viewBox="0 0 1024 1024" width="22" height="22" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="512" cy="512" r="469" fill="' + color + '"/>' + glyph + '</svg>';
const _toastGlyphExclaim = '<rect x="482" y="250" width="60" height="372" rx="30" fill="#fff"/><rect x="482" y="690" width="60" height="60" rx="30" fill="#fff"/>';
const _toastIcons = {
  success: _toastIconSvg('#067647', '<path d="M352 532 L472 652 L688 408" stroke="#fff" stroke-width="76" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'),
  error: _toastIconSvg('#b42318', _toastGlyphExclaim),
  warning: _toastIconSvg('#F9A516', _toastGlyphExclaim),
  info: _toastIconSvg('#4f46e5', '<circle cx="512" cy="320" r="44" fill="#fff"/><rect x="482" y="430" width="60" height="290" rx="30" fill="#fff"/>')
};

// 去重：相同（类型+标题+内容）的提示已在显示时不再叠新条，只重置旧条的倒计时
const _activeToasts = new Map();

function showToast(opts) {
  const o = opts || {};
  const type = o.type || 'info';
  const title = o.title || '';
  const message = o.message || '';
  let duration = (typeof o.duration === 'number') ? o.duration : 5000;
  const dismissible = o.dismissible !== false;
  const region = document.getElementById('toastRegion');
  if (!region) return;

  const key = type + '\u0000' + title + '\u0000' + message;
  const existing = _activeToasts.get(key);
  if (existing) { existing.refresh(duration); return; }

  const toast = document.createElement('div');
  toast.className = 'toast toast-' + type;

  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = _toastIcons[type] || _toastIcons.info;

  const body = document.createElement('div');
  body.className = 'toast-body';
  const titleEl = document.createElement('strong');
  titleEl.className = 'toast-title';
  titleEl.textContent = title;
  body.appendChild(titleEl);
  if (message) {
    const msgEl = document.createElement('p');
    msgEl.className = 'toast-message';
    msgEl.textContent = message;
    body.appendChild(msgEl);
  }

  toast.appendChild(icon);
  toast.appendChild(body);

  let closeBtn = null;
  if (dismissible) {
    closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', '关闭提示');
    closeBtn.textContent = '×';
    toast.appendChild(closeBtn);
  }

  region.appendChild(toast);

  let remaining = duration;
  let endTime = 0;
  let rafId = null;
  let paused = false;
  let closed = false;

  function tick(now) {
    if (endTime - now <= 0) { dismiss(); return; }
    rafId = requestAnimationFrame(tick);
  }
  function start() {
    endTime = performance.now() + remaining;
    rafId = requestAnimationFrame(tick);
  }
  function refresh(d) {
    if (closed) return;
    duration = d;
    remaining = d;
    if (d > 0 && !paused) {
      cancelAnimationFrame(rafId);   // 先撤掉在跑的帧，避免双循环
      start();
    }   // 暂停中（鼠标悬停）只更新剩余量，resume 时按新值计时
  }
  function pause() {
    if (closed || paused) return;
    paused = true;
    cancelAnimationFrame(rafId);
    remaining = Math.max(0, endTime - performance.now());
    toast.classList.add('is-paused');
  }
  function resume() {
    if (closed || !paused) return;
    paused = false;
    toast.classList.remove('is-paused');
    start();
  }
  function dismiss() {
    if (closed) return;
    closed = true;
    _activeToasts.delete(key);
    cancelAnimationFrame(rafId);
    toast.classList.add('is-leaving');
    toast.addEventListener('animationend', function () { toast.remove(); }, { once: true });
    setTimeout(function () { toast.remove(); }, 300);
  }

  if (closeBtn) closeBtn.addEventListener('click', dismiss);

  toast.addEventListener('pointerenter', pause);
  toast.addEventListener('pointerleave', resume);
  toast.addEventListener('focusin', pause);
  toast.addEventListener('focusout', function (e) { if (!toast.contains(e.relatedTarget)) resume(); });

  if (duration > 0) start();
  _activeToasts.set(key, { refresh });
}

function showErr(msg) {
  const warn = /^⚠/.test(msg);
  showToast({
    type: warn ? 'warning' : 'error',
    title: String(msg).replace(/^⚠️?\s*/, ''),
    duration: 6000
  });
}

// ---------- 图片生成中：8 种加载动效，页面加载时随机选一种，整页统一 ----------
const GEN_LOADERS = [
  '<div class="gl-wave"></div>',
  '<div class="gl-fdots"><span></span><span></span><span></span><span></span><span></span></div>',
  '<div class="gl-arcs"><span></span><span></span></div>',
  '<div class="gl-scatter"><span></span><span></span><span></span><span></span></div>',
  '<div class="gl-slide"><span></span><span></span><span></span></div>',
  '<div class="gl-gravity"><div class="ball"></div><div class="shadow"></div></div>',
  '<div class="gl-orbit"><span>L</span><span>O</span><span>A</span><span>D</span><span>.</span></div>',
  '<div class="gl-hdots"><span></span><span></span><span></span></div>'
];
let _loaderStyle = Math.floor(Math.random() * GEN_LOADERS.length);
function genLoaderHTML() { return GEN_LOADERS[_loaderStyle]; }
// 每次生成开始时重新随机一种，本次生成的所有格子统一用它
function rerollLoader() { _loaderStyle = Math.floor(Math.random() * GEN_LOADERS.length); }

function saveModels() { _ssSetJson('sel_models', selectedModels()); }
function restoreModels() {
  const arr = _ssGetJson('sel_models'); if (!Array.isArray(arr) || !arr.length) return;
  document.querySelectorAll('input.model-check').forEach(b => { b.checked = arr.indexOf(b.value) >= 0; });
  if (singleMode) applySingleKeepOne();   // 单选模式：收敛到第一个已勾选
  if (typeof pruneRefForSelection === 'function') pruneRefForSelection();   // 恢复勾选后若为多选，清空发送引用（相册保留）
}
function restoreSize() {
  // 优先恢复「比例+分辨率」模式；没有则用旧 size_sel 反查最接近的组合
  let mode = _ssGetJson('size_mode');
  const validMode = mode && SIZE_RATIOS.some(r => r.id === mode.ratio) && SIZE_RES.some(r => r.id === mode.res);
  if (!validMode) {
    const v = _ssGet('size_sel');
    if (v && /^\d{2,4}x\d{2,4}$/.test(v)) mode = bestPairFor(v);
  }
  if (validMode || mode) state.sizeMode = mode;
  saveSizeMode();
  renderSizeMode();
  updateSizeHint();
}
function saveCount() { _ssSet('count_sel', String(state._countSel)); }
function restoreCount() {
  const v = _ssGet('count_sel');
  if (v) { const n = parseInt(v, 10); if (n >= 1 && n <= 8) { state._countSel = n; updateBtn(); } }   // 胶囊只提供 1–8
  if (countPillsSync) countPillsSync();
}

function updateBtn() {
  const btn = document.getElementById('btnGen');
  if (state._genAbort) return;   // 生成中主键处于停止态，别把方块图标盖回箭头
  if (state._i2iRunning) return;   // 图生图批量生成中主键处于停止态
  const ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
  // 图生图：只要有参考图即可生成（提示词由反推自动生成，非必需）
  if (state._genMode === 'i2i') {
    const hasRef = (function () { try { return state.refImages.length > 0; } catch (e) { return false; } })();
    btn.disabled = !hasRef;
    if (!hasRef) { btn.setAttribute('data-tip', '请先添加参考图'); btn.setAttribute('aria-label', '请先添加参考图'); return; }
    btn.removeAttribute('data-tip');   // 可用态不显示提示
    btn.setAttribute('aria-label', '生成');
    btn.innerHTML = ARROW;
    return;
  }
  // 文生图：提示词为空：淡色不可点；有内容：粉色可点（即梦式圆形发送键：上箭头图标）
  const ta = document.getElementById('prompt');
  const hasText = !!(ta && ta.value.trim());
  btn.disabled = !hasText;
  if (!hasText) { btn.setAttribute('data-tip', '请输入提示词'); btn.setAttribute('aria-label', '请输入提示词'); return; }
  btn.removeAttribute('data-tip');   // 可用态不显示提示
  btn.setAttribute('aria-label', '生成');
  btn.innerHTML = ARROW;
}
updateBtn();
document.querySelectorAll('input.model-check').forEach(b => b.addEventListener('change', () => {
  if (singleMode) {
    if (b.checked) {
      // 单选模式：勾选当前项时，取消其它所有项（互斥）
      document.querySelectorAll('input.model-check').forEach(o => { if (o !== b) o.checked = false; });
    } else if (!document.querySelector('input.model-check:checked')) {
      // 单选模式下至少保留一个勾选，避免出现「一个模型都没选」
      b.checked = true;
    }
  }
  toggleKeyUI();
  updatePickSummary();
  saveModels();
  if (typeof pruneRefForSelection === 'function') pruneRefForSelection();   // 勾选变化后若为多选/非支持模型，清空发送引用（相册保留）
})); // change 不冒泡，直接绑到每个复选框

// 文生图模型选择为始终多选（单选切换 UI 已移除）；视频弹层另有独立单选逻辑
singleMode = false;   // 文生图：始终多选（不再从 localStorage 恢复单选）
// 单选模式：只保留第一个已勾选的模型（图/视频模型弹层共用；切换与恢复记忆时共用）
function applySingleKeepOne(selector) {
  const boxes = Array.from(document.querySelectorAll(selector || 'input.model-check'));
  const keep = boxes.filter(x => x.checked)[0] || boxes[0];
  boxes.forEach(x => { x.checked = (x === keep); });
}

const MODEL_LIST = [
  { key: 'sensenova', label: '商汤', keyEl: 'keySense' },
  { key: 'agnes21', label: 'Agnes 2.1', keyEl: 'keyAgnes' },
  { key: 'agnes25', label: 'Agnes 2.5', keyEl: 'keyAgnes' },
  { key: 'cfKlein4b', label: 'CF Klein 4B', keyEl: 'keyCF' },
  { key: 'cfKlein9b', label: 'CF Klein 9B', keyEl: 'keyCF' },
  { key: 'msZimg', label: '魔搭 Z-Image', keyEl: 'keyMS' },
  { key: 'msQwen21', label: 'Qwen-Image 2.1', keyEl: 'keyMS' },
  { key: 'msKrea2', label: 'Krea 2 Turbo', keyEl: 'keyMS' },
  { key: 'msMoss', label: 'MOSS-Image-SFT', keyEl: 'keyMS' },
  { key: 'msMmh3', label: 'MiniMax-H3-Image', keyEl: 'keyMS' },
  { key: 'msFibo', label: 'Fibo-2.0-edit', keyEl: 'keyMS' },
];

function modelLabel(key) {
  const m = MODEL_LIST.find(x => x.key === key);
  return m ? m.label : key;
}

// 下载文件名用两位缩写（小写）：st 商汤 / a1·a2 Agnes / ms 魔搭
const MODEL_ABBR = {
  sensenova: 'st',
  agnes21: 'a1',
  agnes25: 'a2',
  cfKlein4b: 'k4',
  cfKlein9b: 'k9',
  msZimg: 'ms',
  msQwen21: 'q2',
  msKrea2: 'kr',
  msMoss: 'mo',
  msMmh3: 'm3',
  msFibo: 'fb',
};
function modelAbbr(key) {
  return MODEL_ABBR[key] || 'img';
}

function keyForModel(key) {
  // 同时查图片模型列表与视频模型列表（视频模型 agnesVideo 等不在图片列表里，否则会回退导致用错 Key）
  const m = MODEL_LIST.find(x => x.key === key) || (typeof VIDEO_MODEL_LIST !== 'undefined' && VIDEO_MODEL_LIST.find(x => x.key === key));
  return m ? document.getElementById(m.keyEl).value.trim() : '';
}

// ---------- 提示词卡片展开：文字元素盒子零变化，卡片外观由独立背景层绘制 ----------
// pointerover/out 冒泡，事件委托；.expanded 驱动卡片（CSS），并承担「本次悬停会话」标记。
// 文字上浮根因：展开态若给文字元素加内边距/边框再用负偏移抵消，各浏览器行高取整会差 1~2px → 整行上移。
// 现在文字元素 top:0/left:0、无内边距无边框 → 位置逐像素不变；
// JS 只做两件事：① 实测滚动条宽度写入 --sb（保证换行点也不变）② 写入卡片层高度 --card-h。
document.addEventListener('pointerover', (e) => {
  const wrap = e.target && e.target.closest ? e.target.closest('.chat-prompt-wrap') : null;
  if (!wrap || wrap.classList.contains('expanded')) return;
  if (wrap.closest('.chat-msg.reving')) return;   // 反推中骨架屏不展开
  const p = wrap.querySelector('.chat-prompt');
  if (!p) { wrap.classList.add('expanded'); return; }
  wrap.style.height = p.getBoundingClientRect().height + 'px';   // 锁定占位高度：文字转绝对后网格不位移
  const baseW = p.clientWidth;   // 默认态文字排版宽度（无内边距，clientWidth 即文本宽度）
  wrap.classList.add('expanded');
  // ① 滚动条宽度补偿：实测滚动条宽写入 --sb；右边界外扩 sb+12 让滚动条贴边、文字排版宽度仍 = baseW（换行点不变）
  for (let i = 0; i < 4; i++) {
    const sb = Math.max(0, p.offsetWidth - p.clientWidth);
    wrap.style.setProperty('--sb', sb + 'px');
    const pright = parseFloat(getComputedStyle(p).paddingRight) || 0;
    if (Math.abs(p.clientWidth - pright - baseW) < 0.5) break;   // 文字实际排版宽度 == 默认态
  }
  // ② 卡片背景层高度 = 展开后文字高度 + 上下留白（上 7 + 下 10）
  wrap.style.setProperty('--card-h', (p.getBoundingClientRect().height + 17) + 'px');
  p.scrollTop = 0;   // 每次展开滚动条归零
});
document.addEventListener('pointerout', (e) => {
  const wrap = e.target && e.target.closest ? e.target.closest('.chat-prompt-wrap') : null;
  if (!wrap) return;
  if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;   // 仍在卡片/正文内（如移到卡片上滚动）
  wrap.classList.remove('expanded');
  wrap.style.height = '';
  wrap.style.removeProperty('--sb');
  wrap.style.removeProperty('--card-h');
});
// 窗口尺寸变化会让卡片层高度（--card-h）测量过期，直接收起所有已展开卡片，下次悬停重新测量
window.addEventListener('resize', () => {
  document.querySelectorAll('.chat-prompt-wrap.expanded').forEach((w) => {
    w.classList.remove('expanded');
    w.style.height = '';
    w.style.removeProperty('--sb');
    w.style.removeProperty('--card-h');
  });
});
