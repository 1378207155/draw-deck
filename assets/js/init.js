// 从 URL hash 恢复标签（刷新保持当前标签，不用 localStorage）
(function () {
  const fromHash = function () {
    const i = TAB_HASHES.indexOf((location.hash || '').replace('#', ''));
    if (i >= 0) switchTab(i);
  };
  fromHash();
  window.addEventListener('hashchange', fromHash);
  // 标签恢复完成：显示标签区（解除 pre-js 隐藏）
  document.documentElement.classList.remove('pre-js');
})();

// 初始化必须放在 MODEL_LIST 之后：updateSizeOptions() 会用到 modelLabel()（const 有 TDZ，提前调用会抛错）
restoreModels();      // 先恢复模型勾选（单选模式顺手收敛），再据此建尺寸选项
toggleKeyUI();
restoreSize();        // 选项建好后恢复尺寸（标记 _sizeUserPicked，后续重建保留）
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

  // 快捷键：Ctrl/Cmd+B 折叠；I / V / K 切标签（输入框内不生效）
  const KEY_MAP = { I: 0, V: 1, K: 2 };
  window.addEventListener('keydown', function (e) {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault(); window.toggleSidebar(); return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const idx = KEY_MAP[e.key.toUpperCase()];
    if (typeof idx === 'number') switchTab(idx);
  });
})();

// ---------- 无障碍补充：可点击元素 role/tabindex + 键盘触发；图标按钮 aria-label ----------
// 侧边栏导航项 .nav-item：加角色与 Tab 焦点，Enter / 空格触发点击
document.querySelectorAll('.nav-item').forEach(function (item) {
  item.setAttribute('role', 'button');
  if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '0');
  item.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); item.click(); }
  });
});
// 图标按钮：有 title 但缺 aria-label 的，从 title 派生（读屏可读、不重复维护文案）
document.querySelectorAll('button[title]:not([aria-label])').forEach(function (b) {
  b.setAttribute('aria-label', b.getAttribute('title'));
});

// ---------- 文生图：消息不能滚出输入框底部 ----------
// 输入框 position:fixed 钉在视口底部（bottom:16px），页面正常滚动；滚动/内容变化时用 clip-path
// 把 #result 在输入框底边以下的部分裁掉——缝隙处只露卡片玻璃/页面背景，看不到消息，也没有任何遮挡物
(function () {
  const panel = document.getElementById('panel0');
  const result = document.getElementById('result');
  const composer = document.getElementById('composer');
  if (!panel || !result || !composer) return;
  let ticking = false;
  function update() {
    ticking = false;
    if (!panel.classList.contains('show')) {
      if (result.style.clipPath) result.style.clipPath = '';
      return;
    }
    const r = result.getBoundingClientRect();
    const limit = composer.getBoundingClientRect().bottom;   // 输入框底边（视口坐标，固定不动）
    const clip = Math.max(0, r.bottom - limit);
    result.style.clipPath = clip > 0 ? 'inset(0 0 ' + Math.ceil(clip) + 'px 0)' : '';
  }
  function request() { if (!ticking) { ticking = true; requestAnimationFrame(update); } }
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request, { passive: true });
  try { new ResizeObserver(request).observe(result); } catch (e) {}   // 新消息加入、内容变高时也要更新
  update();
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
        el.appendChild(img);
        el.appendChild(loading);
        if (img.complete && img.naturalWidth > 0) {
          el.classList.add('loaded');   // 命中缓存：直接显示
        } else {
          img.addEventListener('load', function () { el.classList.add('loaded'); });
          img.addEventListener('error', function () { el.classList.add('failed'); });   // 失败：回退极光渐变占位
        }
        el.addEventListener('click', function () { if (it.prompt) fillText(it.prompt); });
      });
    })
    .catch(function (e) { console.warn('灵感画廊加载失败（保持渐变占位）：', e); });
})();