import { checkAllModels, closeModelPicker, closeSizeSettings, genLoaderHTML, getPicker, openCountPicker, openModelPicker, openModePicker, openSizeSettings, restoreCount, restoreModels, restoreSize, setMode, switchTab, TAB_KEYS, toggleKeyUI, updatePickSummary } from './common.js';
import { clearLib, clearRefImages, closePromptLib, composerMainBtn, fillText, openPromptLib, PREVIEW_ACT_BTN_HTML, REF_ACT_BTN_HTML, removeFromLib, removeRefImage, retrySlot, toggleRefView, triggerRefAdd, useAsRefImage, usePrompt } from './image.js';
import { addVideoScene, checkAllVideoModels, clearVideoRefImage, closeCharPicker, closeVideoPicker, closeVideoSettings, downloadAllVideos, downloadVideo, genCharSheet, genVideo, openCharPicker, openVideoPicker, openVideoSettings, pickRefFile, previewVideoRef, removeVideoScene, resetVideoPanel, stopVideo } from './video.js';
import { closeLightbox, downloadCurrentImage, lbZoomBy, lbZoomReset, nextImage, prevImage, showLightbox, toggleLbFullscreen } from './viewer.js';
import { closeDescModelPicker, openDescModelPicker } from './batch.js';

// 顶层启动：由 main.js 在其它模块初始化完成后最后调用
export function initApp() {

// 从 URL hash 恢复标签（刷新保持当前标签，不用 localStorage）
(function () {
  const fromHash = function () {
    const key = (location.hash || '').replace('#', '');
    if (TAB_KEYS.indexOf(key) >= 0) switchTab(key);
  };
  fromHash();
  window.addEventListener('hashchange', fromHash);
  // 标签恢复完成：显示标签区（解除 pre-js 隐藏）
  document.documentElement.classList.remove('pre-js');
})();

// 初始化必须放在 MODEL_LIST 之后：updateSizeOptions() 会用到 modelLabel()（const 有 TDZ，提前调用会抛错）
restoreModels();      // 先恢复模型勾选（单选模式顺手收敛），再据此建尺寸选项
toggleKeyUI();
restoreSize();        // 恢复「比例+分辨率」模式（尺寸由 currentSize() 推导）
restoreCount();
updatePickSummary();
try { localStorage.removeItem('prompt_state'); } catch (e) {}   // 提示词不再持久化：清掉旧版本残留

// ---------- 侧边栏折叠 / 展开（即梦最终无滚动条版）：整块头折叠、悬停气泡、快捷键 ----------
(function () {
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  const head = document.getElementById('sidebarHead');
  const KEY = 'sidebar_collapsed';
  const mql = window.matchMedia('(max-width:768px)');
  let userCollapsed = false;
  try { userCollapsed = localStorage.getItem(KEY) === '1'; } catch (e) {}

  function setCollapsed(c) {
    sb.classList.toggle('collapsed', c);
    sb.classList.remove('is-hovered');
    if (head) head.setAttribute('aria-expanded', c ? 'false' : 'true');
  }
  function apply() {
    if (mql.matches) { setCollapsed(true); return; }
    setCollapsed(userCollapsed);
  }
  apply();
  try { mql.addEventListener('change', apply); } catch (e) {}

  window.toggleSidebar = function () {
    const next = !sb.classList.contains('collapsed');
    if (!mql.matches) userCollapsed = next;
    setCollapsed(next);
    try { localStorage.setItem(KEY, userCollapsed ? '1' : '0'); } catch (e) {}
  };
  if (head) {
    head.addEventListener('click', function () { window.toggleSidebar(); });
    head.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.toggleSidebar(); }
    });
  }

  // 收起态悬停：头部显「展开」箭头
  sb.addEventListener('mouseenter', function () {
    if (sb.classList.contains('collapsed')) sb.classList.add('is-hovered');
  });
  sb.addEventListener('mouseleave', function () {
    sb.classList.remove('is-hovered');
    sb.querySelectorAll('.nav-item.tip-off').forEach(function (i) { i.classList.remove('tip-off'); });   // 移出后恢复气泡
  });
  // 收起态：点击导航项后隐藏气泡提示（直接绑到各项上，不受 stopPropagation 影响）
  sb.querySelectorAll('.nav-item').forEach(function (item) {
    item.addEventListener('click', function () { item.classList.add('tip-off'); });
  });

  // 快捷键：Ctrl/Cmd+B 折叠；I / V / K / D 切标签（输入框内不生效）
  const KEY_MAP = { I: 'image', V: 'video', K: 'keys', D: 'docs' };
  window.addEventListener('keydown', function (e) {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault(); window.toggleSidebar(); return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = KEY_MAP[e.key.toUpperCase()];
    if (key) switchTab(key);
  });
})();

// ---------- 无障碍补充：可点击元素 role/tabindex + 键盘触发；图标按钮 aria-label ----------
// 侧边栏导航项 .nav-item：加角色与 Tab 焦点（Enter/空格 由下方统一的 data-action 键盘委托触发 click）
document.querySelectorAll('.nav-item').forEach(function (item) {
  item.setAttribute('role', 'button');
  if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '0');
});
// 图标按钮：有 title 但缺 aria-label 的，从 title 派生（读屏可读、不重复维护文案）
document.querySelectorAll('button[title]:not([aria-label])').forEach(function (b) {
  b.setAttribute('aria-label', b.getAttribute('title'));
});

// ---------- 文生图：不漏底滚动模式 + 底部留白跟随输入框实际高度 ----------
// 滚动容器（#panel-image，全宽、视口钉定）底边与输入框底边平齐（均离视口底 16px）：
// 内容滚动范围物理上止于输入框底边，最多滚到输入框后面（白底不透明直接盖住），
// 底部 16px 缝隙永远只露页面背景——无需 clip-path / JS 裁剪（旧版页面级滚动 + JS clip 已移除）。
// 底部留白必须跟随输入框实际高度：输入框高度会随工具条换行变化（桌面约 188px、窄屏约 252px+），
// 固定 240px 留白在窄屏下会让最后一条图片被输入框盖住一半。
// 用 ResizeObserver 实测输入框高度写入 #result 的 padding-bottom（CSS 里的 240px 仅作无 JS 兜底）。
(function () {
  const result = document.getElementById('result');
  const composer = document.getElementById('composer');
  if (!result || !composer) return;
  function update() {
    const h = composer.getBoundingClientRect().height;
    if (h > 0) result.style.paddingBottom = Math.ceil(h + 40) + 'px';   // +40px 余量：最后一条消息停在输入框上方
  }
  update();
  try { new ResizeObserver(update).observe(composer); } catch (e) {}
  window.addEventListener('resize', update);
})();

// ---------- 回到底部（示例同款）：滚离底部 >10px 时显示，点击平滑回到底部 ----------
// 位置由 JS 计算：右缘 = 内容列右缘内侧 12px（内容列与输入框同宽同位），底部 = 输入框顶边上方 12px
(function () {
  const panel = document.getElementById('panel-image');
  const btn = document.getElementById('scrollBottomBtn');
  const composer = document.getElementById('composer');
  if (!panel || !btn || !composer) return;
  function position() {
    const vw = window.innerWidth;
    const W = Math.min(1000, vw - 48);
    btn.style.right = (vw - W) / 2 + 12 + 'px';
    const h = composer.getBoundingClientRect().height;
    if (h > 0) btn.style.bottom = 16 + h + 12 + 'px';
  }
  function update() {
    const d = panel.scrollHeight - panel.scrollTop - panel.clientHeight;
    btn.classList.toggle('show', d > 10);
  }
  const toBottom = () => panel.scrollTo({ top: panel.scrollHeight, behavior: 'smooth' });
  position();
  update();
  panel.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', () => { position(); update(); }, { passive: true });
  try { new ResizeObserver(position).observe(composer); } catch (e) {}
  try { new ResizeObserver(update).observe(document.getElementById('result')); } catch (e) {}   // 内容增减（未滚动）时也刷新显隐
  btn.addEventListener('click', toBottom);
  btn.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toBottom(); }
  });
})();

// ---------- 灵感画廊：从 assets/gallery.json 随机取 4 张（url = 图片地址，prompt = 对应提示词） ----------
// 卡片点击把对应提示词填入输入框（fillText 在 image.js，本文件最后加载，可用）；
// gallery.json 加载失败 → 保持渐变占位、无点击；单张图片加载失败 → 回退渐变占位（点击仍可填提示词）。
(function () {
  const items = Array.prototype.slice.call(document.querySelectorAll('#heroSection .gallery-item'));
  if (!items.length) return;
  fetch('assets/gallery.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (list) {
      if (!Array.isArray(list) || !list.length) return;
      const pool = list.slice();
      const n = Math.min(items.length, pool.length);
      for (let i = 0; i < n; i++) {   // Fisher-Yates：只打乱前 n 个位置
        const j = i + Math.floor(Math.random() * (pool.length - i));
        const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
      }
      pool.slice(0, n).forEach(function (it, i) {
        const el = items[i];
        const img = document.createElement('img');
        img.alt = '';
        img.src = it.url;
        // 加载效果与图片生成一致：.img-loading 覆盖层（genLoaderHTML 粉色动画），图就绪后加 .loaded 淡出
        const loading = document.createElement('div');
        loading.className = 'img-loading';
        loading.innerHTML = genLoaderHTML();
        // 图片 + 加载覆盖层放进圆角裁剪层（卡片本身无 overflow:hidden，悬停气泡才能超出卡片）
        const clip = document.createElement('div');
        clip.className = 'gallery-img-clip';
        clip.appendChild(img);
        clip.appendChild(loading);
        el.appendChild(clip);
        if (img.complete && img.naturalWidth > 0) {
          el.classList.add('loaded');   // 命中缓存：直接显示
        } else {
          img.addEventListener('load', function () { el.classList.add('loaded'); });
          img.addEventListener('error', function () { el.classList.add('failed'); });   // 失败：回退极光渐变占位
        }
        el.addEventListener('click', function () { if (it.prompt) fillText(it.prompt); });
        // 悬浮操作条（参考生成图片卡片）：图片加载后悬停显示「用作参考图」「预览大图」
        const acts = document.createElement('div');
        acts.className = 'slot-acts';
        acts.innerHTML = REF_ACT_BTN_HTML + PREVIEW_ACT_BTN_HTML;
        acts.addEventListener('click', function (e) {
          const btn = e.target.closest ? e.target.closest('.slot-act') : null;
          if (!btn) return;
          e.stopPropagation();   // 不触发灵感卡片的填提示词
          if (btn.dataset.act === 'ref') useAsRefImage(it.url);
          else if (btn.dataset.act === 'preview') showLightbox(it.url, true);
        });
        el.appendChild(acts);
      });
    })
    .catch(function (e) { console.warn('灵感画廊加载失败（保持渐变占位）：', e); });
})();

// ---------- 事件委托：data-action 中央分发（替代内联 onclick） ----------
// HTML / JS 模板里用 data-action="动作名" 声明，参数走 data-*（key/mode/index/idx/id/mk/i/on/url）。
// 单一 document 级 click 监听，按 closest('[data-action]') 找到最近的触发元素后分发，动态渲染的元素也自动生效。
// 处理器签名 fn(el, event)：el = 带 data-action 的元素；event = 原生事件（遮罩关闭比对该元素时用）。
const ACTIONS = {
  // 标签 / 导航
  'switch-tab':           function (el) { switchTab(el.dataset.key); },
  'open-github':          function () { window.open('https://github.com/1378207155/draw-deck', '_blank', 'noopener'); },
  // 参考图（图生图 / 文生图通用）
  'clear-ref-images':     function () { clearRefImages(); },
  'collapse-ref-view':    function () { toggleRefView(false); },
  'add-ref':              function () { triggerRefAdd(); },
  'remove-ref':           function (el) { removeRefImage(parseInt(el.dataset.index, 10)); },
  // 文生图工具栏
  'open-mode-picker':     function () { openModePicker(); },
  'open-model-picker':    function () { openModelPicker(); },
  'open-size-settings':   function () { openSizeSettings(); },
  'open-count-picker':    function () { openCountPicker(); },
  'open-desc-picker':     function () { openDescModelPicker(); },
  'open-prompt-lib':      function () { openPromptLib(); },
  'composer-submit':      function () { composerMainBtn(); },
  'set-mode':             function (el) { setMode(el.dataset.mode); },
  // 视频面板
  'open-video-picker':    function () { openVideoPicker(); },
  'open-char-picker':     function () { openCharPicker(); },
  'pick-ref-file':        function () { pickRefFile(); },
  'preview-video-ref':    function () { previewVideoRef(); },
  'clear-video-ref':      function () { clearVideoRefImage(); },
  'reset-video':          function () { resetVideoPanel(); },
  'add-video-scene':      function () { addVideoScene(); },
  'open-video-settings':  function () { openVideoSettings(); },
  'gen-video':            function () { genVideo(); },
  'download-all-videos':  function () { downloadAllVideos(); },
  'stop-video':           function () { stopVideo(); },
  'remove-video-scene':   function (el) { removeVideoScene(parseInt(el.dataset.id, 10)); },
  'download-video':       function (el) { if (el.dataset.url) downloadVideo(el.dataset.url); },
  'gen-char-sheet':       function () { genCharSheet(); },
  // 灯箱
  'lb-prev':              function () { prevImage(); },
  'lb-next':              function () { nextImage(); },
  'lb-download':          function () { downloadCurrentImage(); },
  'lb-zoom-out':          function () { lbZoomBy(-1); },
  'lb-zoom-reset':        function () { lbZoomReset(); },
  'lb-zoom-in':           function () { lbZoomBy(1); },
  'lb-fullscreen':        function () { toggleLbFullscreen(); },
  'lb-close':             function () { closeLightbox(); },
  // 各弹层关闭（入口：✕ / 「✅ 完成」）
  'close-model-picker':   function () { closeModelPicker(); },
  'close-video-picker':   function () { closeVideoPicker(); },
  'close-char-picker':    function () { closeCharPicker(); },
  'close-size-settings':  function () { closeSizeSettings(); },
  'close-desc-picker':    function () { closeDescModelPicker(); },
  'close-prompt-lib':     function () { closePromptLib(); },
  'close-video-settings': function () { closeVideoSettings(); },
  // 弹层遮罩：仅点在遮罩本身（target === 遮罩元素）时关闭；按弹层 id 找到对应关闭函数
  'close-on-backdrop':    function (el, e) {
    if (e.target !== el) return;
    const p = getPicker(el.id);
    if (p) p.close();
  },
  // 模型 / 提示词库勾选
  'check-all-models':       function (el) { checkAllModels(el.dataset.on === 'true'); },
  'check-all-video-models': function (el) { checkAllVideoModels(el.dataset.on === 'true'); },
  'clear-lib':              function () { clearLib(); },
  'use-prompt':             function (el) { usePrompt(parseInt(el.dataset.idx, 10)); },
  'remove-lib':             function (el) { removeFromLib(parseInt(el.dataset.idx, 10)); },
  // 动态生成内容（JS 模板渲染，走委托无需单独绑定）
  'show-lightbox':   function (el) { showLightbox(el.dataset.full); },
  'retry-slot':      function (el) { retrySlot(el.dataset.mk, parseInt(el.dataset.i, 10)); },
};

function runActionFromEvent(e) {
  const el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
  if (!el) return;
  const fn = ACTIONS[el.getAttribute('data-action')];
  if (typeof fn === 'function') fn(el, e);
}
document.addEventListener('click', runActionFromEvent);

// 灯箱大图：点图不关闭灯箱（原内联 event.stopPropagation；document 级委托太晚，故直接绑到大图元素上）
(function () {
  const img = document.getElementById('lightboxImg');
  if (img) img.addEventListener('click', function (e) { e.stopPropagation(); });
})();

// 键盘激活：非原生（role=button/tabindex）的 data-action 元素在 Enter/Space 时合成 click；
// 原生 button/a 会自行触发 click，故跳过，避免 double。侧边栏 nav-item、参考图「＋」等自定义控件都走这里。
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
  if (!el) return;
  if (el.tagName === 'BUTTON' || el.tagName === 'A') return;
  if (el.getAttribute('role') !== 'button') return;
  e.preventDefault();
  el.click();
});
}