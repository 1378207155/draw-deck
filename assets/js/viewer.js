import { API_AGNES, loadScript, modelAbbr, modelLabel } from './common.js';
import { imgUrl } from './image.js';

export { clearBatchImages, closeLightbox, downloadCurrentImage, downloadImage, lbZoomBy, lbZoomReset, nextImage, prevImage, registerBatchImage, showBatchLightbox, showLightbox, showRefLightbox, toggleLbFullscreen };

let _lbUrls = [];
let _lbIdx = 0;

let _lbGroup = ''; // '' = 全部组；否则为模型 key，只看该组
let _lbPlain = false;   // true = 反推预览 / 参考图：不显示底部模型栏与下载按钮
let _lbBatch = false;   // true = 批量结果大图：导航/模型名/下载命名走 _batchImgs 注册表
let _batchImgs = [];    // 批量结果注册表：[{url, key, label}]（batch.js 每生成一张 push 一条）
function registerBatchImage(url, key, label, itemId, order) {
  _batchImgs.push({ url: url, key: key, label: label, itemId: itemId, order: order });
}
function clearBatchImages() { _batchImgs.length = 0; }

function collectLightboxUrls() {
  if (_lbBatch) {
    _lbUrls = _batchImgs
      .filter(x => !_lbGroup || x.key === _lbGroup)
      .slice()
      .sort((a, b) => (a.itemId - b.itemId) || ((a.order || 0) - (b.order || 0)))
      .map(x => x.url);
    return;
  }
  // 平铺网格：从 .gen-slot 的 data-model 筛选（失败 slot 没有 img，天然跳过）
  _lbUrls = [];
  document.querySelectorAll('#result .gen-slot').forEach(slot => {
    if (_lbGroup && slot.dataset.model !== _lbGroup) return;
    slot.querySelectorAll('img').forEach(img => {
      if (img.dataset.full) _lbUrls.push(img.dataset.full);
    });
  });
}

function groupNameOf(url) {
  if (_lbBatch) {
    const hit = _batchImgs.find(x => x.url === url);
    return hit ? hit.label : '';
  }
  // 平铺网格：从 .gen-slot 的 data-model 反查模型名
  let name = '';
  document.querySelectorAll('#result .gen-slot').forEach(slot => {
    if (name) return;
    slot.querySelectorAll('img').forEach(img => {
      if (img.dataset.full === url) {
        name = modelLabel(slot.dataset.model) || slot.dataset.model || '';
      }
    });
  });
  return name;
}

// 由图片 URL 反查所属模型 key（下载命名用），找不到返回空串
function modelKeyOf(url) {
  if (_lbBatch) {
    const hit = _batchImgs.find(x => x.url === url);
    return hit ? hit.key : '';
  }
  let key = '';
  document.querySelectorAll('#result .gen-slot').forEach(slot => {
    if (key) return;
    slot.querySelectorAll('img').forEach(img => {
      if (img.dataset.full === url) key = slot.dataset.model || '';
    });
  });
  return key;
}

function buildLbGroups() {
  const rail = document.getElementById('lbRail');
  const wrap = document.getElementById('lbGroups');
  const lb = document.getElementById('lightbox');
  if (!wrap || !rail) return;
  let groups;
  if (_lbBatch) {
    // 按生成顺序去重，保留首次出现的模型顺序
    const seen = {};
    groups = [];
    _batchImgs.forEach(x => { if (!seen[x.key]) { seen[x.key] = 1; groups.push({ key: x.key, label: x.label }); } });
  } else {
    // 平铺网格：从 .gen-slot 的 data-model 去重，保留首次出现的模型顺序
    const seen = {};
    groups = [];
    document.querySelectorAll('#result .gen-slot').forEach(slot => {
      const mk = slot.dataset.model;
      if (mk && !seen[mk]) {
        seen[mk] = 1;
        groups.push({ key: mk, label: modelLabel(mk) || mk });
      }
    });
  }
  const many = !_lbPlain && !_lbBatch && groups.length > 1;
  rail.style.display = many ? '' : 'none';             // 只有一个模型（或反推/参考图预览）时不显示底部模型栏
  if (lb) lb.classList.toggle('has-models', many);     // 画面同步留出底栏高度
  if (!many) return;
  wrap.innerHTML = '';
  const addBtn = (g, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lb-group-btn' + (g === _lbGroup ? ' active' : '');
    b.textContent = label;
    b.onclick = (ev) => { ev.stopPropagation(); _lbGroup = g; collectLightboxUrls(); _lbIdx = 0; buildLbGroups(); lightboxShow(); };
    wrap.appendChild(b);
  };
  addBtn('', '全部');
  groups.forEach(g => addBtn(g.key, g.label));
}

function showLightbox(url, plain) {
  _lbPlain = !!plain;
  _lbBatch = false;   // 普通（文生图）大图走 #result 扫描
  _lbGroup = ''; // 从大图进入默认「全部」
  if (_lbPlain) {
    _lbUrls = [url]; _lbIdx = 0;   // 反推预览 / 参考图：单张，不参与模型分组
  } else {
    collectLightboxUrls();
    _lbIdx = _lbUrls.indexOf(url);
    if (_lbIdx === -1) { _lbUrls = [url]; _lbIdx = 0; }
  }
  buildLbGroups();
  lightboxShow();
}

// 参考图大图：传入全部参考图 URL，多张可左右切换（仍为 plain 模式：无模型分组栏/下载按钮）
function showRefLightbox(urls, url) {
  _lbPlain = true;
  _lbBatch = false;
  _lbGroup = '';
  _lbUrls = urls.slice();
  _lbIdx = Math.max(0, _lbUrls.indexOf(url));
  buildLbGroups();
  lightboxShow();
}

// 批量结果大图：同一序号（源图）内可切换，不同序号间不切换
function showBatchLightbox(url) {
  _lbPlain = false;
  _lbBatch = true;
  _lbGroup = '';
  const hit = _batchImgs.find(x => x.url === url);
  const itemId = hit ? hit.itemId : null;
  _lbUrls = itemId !== null
    ? _batchImgs.filter(x => x.itemId === itemId).slice().sort((a, b) => (a.order || 0) - (b.order || 0)).map(x => x.url)
    : _batchImgs.slice().sort((a, b) => (a.itemId - b.itemId) || ((a.order || 0) - (b.order || 0))).map(x => x.url);
  _lbIdx = Math.max(0, _lbUrls.indexOf(url));
  buildLbGroups();
  lightboxShow();
}

function lightboxShow() {
  const img = document.getElementById('lightboxImg');
  const raw = _lbUrls[_lbIdx];                 // 上游原图地址
  const src = imgUrl(raw, 'view');             // 观看档（当前=直连原图，与大图缓存同源）
  const tip = document.getElementById('lbTip');
  document.getElementById('lbName').textContent = groupNameOf(raw) || '大图';
  document.getElementById('lbCounter').textContent = (_lbIdx + 1) + ' / ' + _lbUrls.length;
  document.getElementById('lbDims').textContent = '';
  const _dlBtn = document.getElementById('lbDlBtn');
  if (_dlBtn) _dlBtn.style.display = _lbPlain ? 'none' : '';   // 反推预览 / 参考图：不显示下载
  lbSetZoom(1, false);                         // 换图回到「适应窗口」
  img.classList.add('lb-loading');             // 立即隐藏旧图，避免新图未加载时仍显示上一张
  if (tip) tip.classList.add('show');
  img.onload = () => {
    img.classList.remove('lb-loading');
    if (tip) tip.classList.remove('show');
    const d = document.getElementById('lbDims');
    if (d) d.textContent = img.naturalWidth + '×' + img.naturalHeight;   // 实际像素，便于判断清晰度
  };
  img.onerror = () => {
    img.classList.remove('lb-loading');
    if (tip) tip.classList.remove('show');
    if (img.getAttribute('src') !== raw) img.setAttribute('src', raw);   // 代理失败：退回直连原图
  };
  img.src = src;
  document.getElementById('lightbox').classList.add('show');
  document.body.style.overflow = 'hidden';     // 大图打开期间锁住页面滚动
  lbWake();                                    // 重新计时，控件先显示出来
  const atStart = _lbIdx <= 0, atEnd = _lbIdx >= _lbUrls.length - 1;
  const ps = document.getElementById('lbPrevSide'), ns = document.getElementById('lbNextSide');
  if (ps) ps.disabled = atStart;
  if (ns) ns.disabled = atEnd;
}

function nextImage() {
  if (_lbIdx < _lbUrls.length - 1) { _lbIdx++; lightboxShow(); }
}

function prevImage() {
  if (_lbIdx > 0) { _lbIdx--; lightboxShow(); }
}

function downloadImage(url) {
  if (!url) return;
  const isData = url.indexOf('data:') === 0;
  const target = imgUrl(url, 'download');   // 同源 /img 代理（原图，不带 w），可 fetch 成 blob
  const ext = isData ? 'png' : 'jpg';
  const _ts = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '-').slice(0, 19);
  const name = modelAbbr(modelKeyOf(url)) + '_' + _ts + '.' + ext;
  fetch(target)
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
    .then(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    })
    .catch(() => {
      // 跨域/代理失败：新标签打开原图
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
}

function downloadCurrentImage() { downloadImage(_lbUrls[_lbIdx]); }

function closeLightbox() {
  const lb = document.getElementById('lightbox');
  lb.classList.remove('show', 'idle');
  clearTimeout(_lbIdleTimer);
  document.body.style.overflow = '';
  _lbDrag = null; _lbDragMoved = false;
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
  lbSetZoom(1, false);
}

// ---------- 大图交互：缩放 / 拖动 / 全屏 / 控件自动隐藏（参考 Spotlight.js 的交互方式） ----------
let _lbZoom = 1, _lbPanX = 0, _lbPanY = 0, _lbDrag = null, _lbDragMoved = false, _lbIdleTimer = null;

function lbApplyTransform() {
  const img = document.getElementById('lightboxImg');
  if (!img) return;
  img.style.transform = (_lbZoom === 1 && !_lbPanX && !_lbPanY)
    ? '' : 'translate(' + _lbPanX + 'px,' + _lbPanY + 'px) scale(' + _lbZoom + ')';
  const v = document.getElementById('lbZoomVal');
  if (v) v.textContent = Math.round(_lbZoom * 100) + '%';
  const stage = document.getElementById('lbStage');
  if (stage) stage.classList.toggle('zoomed', _lbZoom > 1.001);
}
function lbSetZoom(z, animate) {
  const img = document.getElementById('lightboxImg');
  _lbZoom = Math.min(8, Math.max(1, z));
  if (_lbZoom <= 1.001) { _lbZoom = 1; _lbPanX = 0; _lbPanY = 0; }   // 回到适应窗口就顺手归位
  if (animate && img) {
    img.style.transition = 'transform .18s ease';                     // 只有按钮缩放做过渡，滚轮/拖动要跟手
    setTimeout(function () { img.style.transition = ''; }, 200);
  }
  lbApplyTransform();
}
function lbZoomBy(dir) { lbSetZoom(_lbZoom * (dir > 0 ? 1.25 : 1 / 1.25), true); }
function lbZoomReset() { lbSetZoom(1, true); }
function lbZoomActual() {                        // 双击：适应窗口 ↔ 原始像素（绝不放大超过原图）
  if (_lbZoom > 1.001) { lbSetZoom(1, true); return; }
  const img = document.getElementById('lightboxImg');
  const s = (img && img.clientWidth) ? img.naturalWidth / img.clientWidth : 1;
  lbSetZoom(s > 1 ? s : 1, true);
}
function lbClampPan() {                          // 拖动时不许把图拖出视野
  const img = document.getElementById('lightboxImg');
  if (!img) return;
  const mx = img.clientWidth * (_lbZoom - 1) / 2, my = img.clientHeight * (_lbZoom - 1) / 2;
  _lbPanX = Math.max(-mx, Math.min(mx, _lbPanX));
  _lbPanY = Math.max(-my, Math.min(my, _lbPanY));
}
function toggleLbFullscreen() {
  const el = document.getElementById('lightbox');
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  if (el && el.requestFullscreen) el.requestFullscreen().catch(function () {});
}
document.addEventListener('fullscreenchange', function () {
  const b = document.getElementById('lbFsBtn');
  if (b) b.textContent = document.fullscreenElement ? '⤡' : '⛶';
  lbSetZoom(1, false);                           // 视口尺寸变了，回到适应窗口
});
function lbWake() {                              // 鼠标一动就唤醒控件，空闲 4 秒再隐藏
  const lb = document.getElementById('lightbox');
  if (!lb || !lb.classList.contains('show')) return;
  lb.classList.remove('idle');
  clearTimeout(_lbIdleTimer);
  _lbIdleTimer = setTimeout(function () { if (lb.classList.contains('show')) lb.classList.add('idle'); }, 4000);
}

(function lbBindStage() {
  const stage = document.getElementById('lbStage');
  if (!stage) return;
  // 底部模型栏：滚轮直接横向滑动，方便够到后面的模型
  const groups = document.getElementById('lbGroups');
  if (groups) groups.addEventListener('wheel', function (e) {
    if (!e.deltaY) return;
    groups.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  // 点空白处关闭：拖动结束的那次 click 不算
  stage.addEventListener('click', function (e) {
    if (_lbDragMoved) { _lbDragMoved = false; return; }
    if (e.target && e.target.closest && e.target.closest('button')) return;
    closeLightbox();
  });
  stage.addEventListener('mousedown', function (e) {
    if (_lbZoom <= 1.001) return;
    e.preventDefault();
    _lbDrag = { x: e.clientX, y: e.clientY, px: _lbPanX, py: _lbPanY };
    _lbDragMoved = false;
    stage.classList.add('dragging');
  });
  window.addEventListener('mousemove', function (e) {
    if (_lbDrag) {
      const dx = e.clientX - _lbDrag.x, dy = e.clientY - _lbDrag.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) _lbDragMoved = true;
      _lbPanX = _lbDrag.px + dx;
      _lbPanY = _lbDrag.py + dy;
      lbClampPan();
      lbApplyTransform();
    }
    lbWake();
  });
  window.addEventListener('mouseup', function () {
    if (_lbDrag) { _lbDrag = null; stage.classList.remove('dragging'); }
  });
  stage.addEventListener('wheel', function (e) {          // 滚轮缩放
    const lb = document.getElementById('lightbox');
    if (!lb || !lb.classList.contains('show')) return;
    e.preventDefault();
    lbSetZoom(_lbZoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), false);
  }, { passive: false });
  // 双击图片：适应窗口 ↔ 原始像素；但双击落在按钮上（上一张/下一张等）不触发缩放，否则切图时误放大
  stage.addEventListener('dblclick', function (e) {
    if (e.target && e.target.closest && e.target.closest('button')) return;
    lbZoomActual();
  });
  let sx = 0, sy = 0;                                     // 触屏左右滑动切换
  stage.addEventListener('touchstart', function (e) { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
  stage.addEventListener('touchend', function (e) {
    if (_lbZoom > 1.001) return;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 40) (dx < 0 ? nextImage() : prevImage());
  }, { passive: true });
})();

// ESC 关大图；←/→ 切换；+/-/0 缩放（仅大图打开时生效）
document.addEventListener('keydown', e => {
  const lbOpen = document.getElementById('lightbox').classList.contains('show');
  if (lbOpen) lbWake();
  if (e.key === 'Escape' || e.keyCode === 27) {
    // 统一关闭所有弹层：模型/视频模型选择、角色设定图、两个设置弹窗
    const overlays = [
      ['modelPicker', 'closeModelPicker'],
      ['videoPicker', 'closeVideoPicker'],
      ['charPicker', 'closeCharPicker'],
      ['sizeSettings', 'closeSizeSettings'],
      ['videoSettings', 'closeVideoSettings'],
      ['descModelPicker', 'closeDescModelPicker']
    ];
    for (let i = 0; i < overlays.length; i++) {
      const el = document.getElementById(overlays[i][0]);
      if (el && el.classList.contains('show')) {
        const closer = window[overlays[i][1]];
        if (closer) closer();
        return;
      }
    }
    closeLightbox();
  }
  else if (e.key === 'ArrowLeft' || e.keyCode === 37) { if (lbOpen) prevImage(); }
  else if (e.key === 'ArrowRight' || e.keyCode === 39) { if (lbOpen) nextImage(); }
  else if (lbOpen && (e.key === '+' || e.key === '=')) lbZoomBy(1);
  else if (lbOpen && (e.key === '-' || e.key === '_')) lbZoomBy(-1);
  else if (lbOpen && e.key === '0') lbZoomReset();
});

// 图 → 提示词核心逻辑（单张反推与批量共用）：传入压缩后的 dataURL 与反推模型配置，返回英文 prompt 字符串
async function reversePrompt(dataUrl, provider, modelName, k, signal) {
  const sense = provider === 'sensenova';
  const agnes = provider === 'agnes';
  const ms = provider === 'ms';
  let endpoint;
  if (sense) {
    endpoint = '/v1/chat/completions';  // http(s) 同源转发（本地 server.py / Functions）
  } else if (agnes) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(location.hostname);
    // Agnes 线上直连上游（走用户 IP，避开 CF 出口被 Agnes 限流）；本地走同源转发
    endpoint = isLocal ? '/agnes/v1/chat/completions' : (API_AGNES + '/v1/chat/completions');
  } else {   // ms
    endpoint = '/ms/v1/chat/completions';  // http(s) 同源转发（本地 server.py / Functions）
  }
  const model = modelName;

  const body = {
    model: model,
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: dataUrl } },
      { type: 'text', text: '请详细描述这张图的画面、风格、色彩、光线，然后给一段直接可用于文生图的英文 prompt（含风格与画质词），保持竖版 2:3 构图。只输出 prompt，不要多余说明。' }
    ]}]
  };

  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + k, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: signal
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error ? data.error.message || data.error.code : ('HTTP ' + resp.status));
      return (data.choices[0].message.content || '').trim();
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      lastErr = e;
    }
  }
  throw new Error('识别失败（已重试3次）：' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)));
}

// ---------- 背景模式切换（Vanta 效果组，选择存 localStorage） ----------
// 唯一数据源：一项 = 一个背景模式（label 供下拉显示，file/fn 供按需加载，cfg 是该效果的参数）。
// 对象的键顺序即下拉里的显示顺序；BG_MODES 由它派生，不再单独维护数组，避免两处不同步。
// cfg 在官网（vantajs.com）演示 defaultOptions 基础上，仅把 backgroundColor 改为浅色（让画布回归浅色主题）
const VANTA_EFFECTS = {
  vanta:      { label: '飞鸟', thumb: 'assets/img/birds.webp', file: 'lib/vanta.birds.min.js', fn: 'BIRDS', cfg: { backgroundColor: 0xd8e0f0, color1: 0xff0000, color2: 0x00d1ff, colorMode: 'varianceGradient', birdSize: 1, wingSpan: 30, speedLimit: 5, separation: 20, alignment: 20, cohesion: 20, quantity: 5 } },
  vantaRings: { label: '光环', thumb: 'assets/img/rings.webp', file: 'lib/vanta.rings.min.js', fn: 'RINGS', cfg: { backgroundColor: 0xd2e8cc, color: 0x88ff00 } },
  vantaDots:  { label: '圆点', thumb: 'assets/img/dots.webp', file: 'lib/vanta.dots.min.js',  fn: 'DOTS',  cfg: { backgroundColor: 0xf4e0c8, color: 0xff8820, color2: 0xff8820, size: 3, spacing: 35, showLines: true } },
  vantaGlobe: { label: '地球', thumb: 'assets/img/globe.webp', file: 'lib/vanta.globe.min.js', fn: 'GLOBE', cfg: { backgroundColor: 0xf0d3e0, color: 0xff3f81, color2: 0xffffff, size: 1, points: 10, maxDistance: 20, spacing: 15, showDots: true } }
};
// 静态图片背景（非 Vanta 动画）：url 作为 body 背景图，thumb 是网格缩略图（本地图片，离线可用）
const BG_IMAGES = {
  naruto: { label: '鸣人', thumb: 'assets/img/nt.webp', url: 'assets/img/nt.webp' }
};
const BG_NONE = 'none';
const BG_MODES = [BG_NONE].concat(Object.keys(BG_IMAGES), Object.keys(VANTA_EFFECTS));   // "默认"放最前，再是图片背景 + Vanta 效果
const BG_DEFAULT = BG_NONE;
let _vanta = null;        // Vanta 实例：切走时 destroy 停掉 WebGL 循环，切回时重建
let _vantaMode = null;    // 当前实例对应哪个效果

// 任意模式的显示名（默认 / Vanta label / 图片 label）
function bgLabel(m) {
  if (m === BG_NONE) return '默认';
  if (VANTA_EFFECTS[m] && VANTA_EFFECTS[m].label) return VANTA_EFFECTS[m].label;
  if (BG_IMAGES[m] && BG_IMAGES[m].label) return BG_IMAGES[m].label;
  return m;
}

async function ensureVanta(m) {
  const def = VANTA_EFFECTS[m];
  if (!def) {   // "默认"或未知模式：销毁旧动画，什么都不建
    if (_vanta) { _vanta.destroy(); _vanta = null; _vantaMode = null; }
    return;
  }
  if (_vanta && _vantaMode === m) return;
  if (!document.body.classList.contains('bg-' + m)) return;   // 切换到别的模式了，不建
  if (_vanta) { _vanta.destroy(); _vanta = null; _vantaMode = null; }   // 换效果，先销毁旧的
  const el = document.getElementById('vantaBg');
  if (!el) return;
  try {
    if (typeof window.THREE === 'undefined') await loadScript('lib/three.min.js');
    if (typeof window.VANTA === 'undefined' || typeof window.VANTA[def.fn] === 'undefined') await loadScript(def.file);
    if (!document.body.classList.contains('bg-' + m)) return;   // 等待加载期间被切走了，不建
    _vanta = window.VANTA[def.fn](Object.assign({
      el: el,
      mouseControls: false,   // 背景层在内容后面收不到鼠标事件，动画自己跑
      touchControls: false,
      gyroControls: false,
      minHeight: 200,
      minWidth: 200,
      scale: 1,
      scaleMobile: 1
    }, def.cfg));
    _vantaMode = m;
  } catch (e) {
    console.warn('Vanta ' + m + ' 加载失败，已停用背景效果：', e);
    if (document.body.classList.contains('bg-' + m)) {
      BG_MODES.forEach(function (k) { document.body.classList.remove('bg-' + k); });
      try { localStorage.removeItem('bg_mode'); } catch (e2) {}
      bgGridRefresh(BG_NONE);
    }
  }
}
// 背景网格面板：侧边栏光圈按钮切换显隐，卡片缩略图由 BG_MODES 自动生成，选中卡片高亮
let _bgMode = BG_NONE;
function bgThumb(m) {
  if (m === BG_NONE) return null;
  if (VANTA_EFFECTS[m] && VANTA_EFFECTS[m].thumb) return VANTA_EFFECTS[m].thumb;
  if (BG_IMAGES[m] && BG_IMAGES[m].thumb) return BG_IMAGES[m].thumb;
  return null;
}
function bgGridRender() {
  const grid = document.getElementById('bgGrid');
  if (!grid) return;
  grid.innerHTML = BG_MODES.map(function (m) {
    const thumb = bgThumb(m);
    const cls = 'g-card' + (thumb ? '' : ' g-card-default');   // 无缩略图（默认）：显示实际默认渐变的预览
    const style = thumb ? 'background-image:url(\'' + thumb + '\')' : '';
    return '<div class="' + cls + (m === _bgMode ? ' active' : '') + '" data-id="' + m + '" role="button" tabindex="0" aria-label="' + bgLabel(m) + ' 背景"' + (style ? ' style="' + style + '"' : '') + '><div class="g-label">' + bgLabel(m) + '</div></div>';
  }).join('');
}
function bgGridRefresh(m) {
  _bgMode = m;
  const grid = document.getElementById('bgGrid');
  if (grid) grid.querySelectorAll('.g-card').forEach(function (c) { c.classList.toggle('active', c.dataset.id === m); });
}
function toggleBgPanel() {
  const panel = document.getElementById('bgPanel');
  const btn = document.getElementById('bgApertureBtn');
  if (!panel) return;
  const open = panel.classList.toggle('show');
  if (btn) btn.classList.toggle('panel-open', open);
}
function closeBgPanel() {
  const panel = document.getElementById('bgPanel');
  const btn = document.getElementById('bgApertureBtn');
  if (panel) panel.classList.remove('show');
  if (btn) btn.classList.remove('panel-open');
}
function bgPanelInit() {
  const btn = document.getElementById('bgApertureBtn');
  const panel = document.getElementById('bgPanel');
  if (!btn || !panel) return;
  bgGridRender();
  // 面板紧贴侧边栏（留 12px 缝隙）：侧边栏宽度变化（折叠/展开）时同步 --sidebar-w
  const sidebar = document.getElementById('sidebar');
  if (sidebar && typeof ResizeObserver !== 'undefined') {
    const sync = function () { document.documentElement.style.setProperty('--sidebar-w', sidebar.offsetWidth + 'px'); };
    sync();
    new ResizeObserver(sync).observe(sidebar);
  }
  btn.addEventListener('click', function (e) { e.stopPropagation(); toggleBgPanel(); });
  panel.addEventListener('click', function (e) {
    const card = e.target.closest('.g-card');
    if (card) setBgMode(card.dataset.id);
  });
  panel.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.g-card');
    if (card) { e.preventDefault(); setBgMode(card.dataset.id); }
  });
  document.addEventListener('click', function (e) {
    if (!panel.contains(e.target) && !btn.contains(e.target)) closeBgPanel();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeBgPanel(); });
}
function setBgMode(m) {
  const body = document.body;
  BG_MODES.forEach(function (k) { body.classList.remove('bg-' + k); });
  if (m && m !== BG_NONE) body.classList.add('bg-' + m);
  // 图片背景：设内联背景图；其它模式清空内联（回落到 CSS 渐变底色）
  const img = BG_IMAGES[m];
  if (img && img.url) {
    body.style.backgroundImage = 'url("' + img.url + '")';
    body.style.backgroundSize = 'contain';
    body.style.backgroundPosition = 'right center';
    body.style.backgroundRepeat = 'no-repeat';
    body.style.backgroundAttachment = 'fixed';
    // 让图片的白色背景融入 body 底色：白×底色=底色（图底变底色），黑线保持，整图像画在页面上
    body.style.backgroundBlendMode = 'multiply';
    body.style.backgroundColor = '#FFF1F2';   // 鸣人背景底色（左侧无图区域 + 图底白 都统一为此色）
  } else {
    body.style.backgroundImage = '';
    body.style.backgroundSize = '';
    body.style.backgroundPosition = '';
    body.style.backgroundRepeat = '';
    body.style.backgroundAttachment = '';
    body.style.backgroundBlendMode = '';
    body.style.backgroundColor = '';   // 回落到 CSS 默认 var(--bg)
  }
  try { localStorage.setItem('bg_mode', m); } catch (e) {}
  bgGridRefresh(m);
  ensureVanta(m);
}
(function () {
  let m = localStorage.getItem('bg_mode');
  if (!m || BG_MODES.indexOf(m) < 0) m = BG_NONE;   // 无记忆：保持"默认"
  _bgMode = m;
  bgPanelInit();
  if (m !== BG_NONE) setBgMode(m);   // 有记忆才恢复（含动画/图片背景）
  else bgGridRefresh(BG_NONE);
})();
