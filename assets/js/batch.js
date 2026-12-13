import { state, _ssGet, _ssSet } from './state.js';
import { bindPills, compressImage, genLoaderHTML, getPicker, keyAgnes, keyForModel, keyMS, keySense, modelLabel, rerollLoader, scrollImagePanelToBottom, selectedModels, showErr, sizeForModel, updateBtn } from './common.js';
import { attachUsePromptBtn, fetchImageBlob, genOne, imgFailed, imgLoaded, imgUrl, reservedRatio } from './image.js';
import { clearBatchImages, registerBatchImage, reversePrompt, showBatchLightbox, showLightbox } from './viewer.js';

// 批量面板初始化：依赖弹层 DOM（在 common 建好弹层后调用）
export function initBatch() { bindDescPills(); }

export { closeDescModelPicker, i2iGenerate, openDescModelPicker, stopBatch };

// ============ 批量图生图：多图 → 反推提示词 → 生成图片（串行，独立于文生图页签） ============
// 复制文本到剪贴板（优先 Clipboard API，失败退回 execCommand）
function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
  }
  return legacyCopy(text);
}
function legacyCopy(text) {
  return new Promise(function (resolve, reject) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); resolve(); } catch (e) { reject(e); }
    document.body.removeChild(ta);
  });
}

const BATCH_DESC_DEFAULTS = {
  sensenova: 'sensenova-6.8-flash-lite',
  agnes: 'agnes-2.5-flash',
  ms: 'Qwen/Qwen3.8-27B',
};

// 反推模型对应的 Key（DOM 元素在 common.js 里已绑定为全局）
function batchDescKey(provider) {
  if (provider === 'sensenova') return keySense.value.trim();
  if (provider === 'agnes') return keyAgnes.value.trim();
  if (provider === 'ms') return keyMS.value.trim();
  return '';
}

// 反推模型简称（胶囊按钮显示）；完整名称通过胶囊的悬浮提示（title）查看
const DESC_SHORT = {
  sensenova: '商汤',
  agnes: 'Agnes',
  ms: '魔搭',
};
// 反推模型选项（纯 JS 常量：value + 完整名称 title + 简称 label）
const DESC_MODELS = [
  { value: 'sensenova', title: '商汤 sensenova-6.8-flash-lite' },
  { value: 'agnes', title: 'Agnes 2.5 Flash' },
  { value: 'ms', title: '魔搭 Qwen3.8-27B' },
];
let _descModel = 'sensenova';
function getDescModel() { return _descModel; }
function descModelLabel(v) { return DESC_SHORT[v] || v; }

// 反推模型选择（仅图生图显示）：平铺胶囊，样式与「数量」弹层一致（复用 common.js 的 bindPills）
function openDescModelPicker() { getPicker('descModelPicker').open(); }
function closeDescModelPicker() { getPicker('descModelPicker').close(); }
// 图生图反推模型选择（纯 JS 状态；独立 key desc_model_i2i 存储）
function bindDescPills() {
  const descPills = document.getElementById('descPills');
  if (!descPills) return;
  // 恢复上次保存：必须在 bindPills 初始 sync 之前
  const saved = _ssGet('desc_model_i2i');
  if (saved && DESC_MODELS.some(function (o) { return o.value === saved; })) _descModel = saved;
  bindPills(descPills, {
    get: function () { return _descModel; },
    set: function (v) { _descModel = v; },
    options: function () { return DESC_MODELS.map(function (o) {
      return { value: o.value, label: descModelLabel(o.value), title: o.title };
    }); },
    onSync: function () {
      const el = document.getElementById('descSummary');
      if (el) el.textContent = descModelLabel(_descModel);
      _ssSet('desc_model_i2i', _descModel);
    }
  });
}

let _batchAbort = null;
let _batchStopped = false;

function batchLog(msg) { showErr(msg); }

async function batchRun(opts) {
  opts = opts || {};
  const fileInput = document.getElementById('batchFile');
  const prog = opts.prog;
  const files = Array.from(fileInput.files || []);
  if (!files.length) { fileInput.value = ''; batchLog(opts.prog ? '请先添加参考图（图生图模式）' : '请先选择要批处理的图片'); return; }

  const provider = getDescModel();
  const modelName = BATCH_DESC_DEFAULTS[provider];
  const descKey = batchDescKey(provider);
  const models = selectedModels().filter(function (mk) { return keyForModel(mk); });
  const count = Math.max(1, state._countSel || 1);
  // 多选智能尺寸：每个模型独立吸附「自己档位表」里最接近所选比例/分辨率的档位
  const sizeMap = {};
  models.forEach(function (mk) { sizeMap[mk] = sizeForModel(mk) || '1024x1024'; });

  if (!descKey) { batchLog('请先在「API Key」页签填写反推模型所需的 Key'); return; }
  if (!models.length) { batchLog('请先勾选至少一个已填 Key 的生成模型'); return; }

  // 批量独立停止标志；顺带清掉上次手动停止留下的 state._stopGen，避免魔搭轮询被误停
  _batchStopped = false;
  _batchAbort = new AbortController();
  state._stopGen = false;
  // 清空参考图，避免把文生图页签的参考图误塞进批量的 Agnes 图生图请求
  const refPrev = state._refImage;
  state._refImage = null;
  clearBatchImages();   // 新一轮批量，清空大图注册表

  // 聊天式：与文生图同结构（整段提示词 + 图片网格），追加到消息流，不清空历史
  const items = files.map(function (f, i) {
    const it = document.createElement('div');
    it.className = 'chat-msg reving';   // reving：反推中，显示骨架屏 + 底部流光进度条
    const promptWrap = document.createElement('div');
    promptWrap.className = 'chat-prompt-wrap';
    const promptEl = document.createElement('div');
    promptEl.className = 'chat-prompt';
    promptEl.innerHTML = '<span class="sk-line"><span class="sk-bar w-long"></span><span class="sk-bar w-medium"></span></span>';   // 反推中占位：段落骨架屏（两行灰条）
    promptWrap.appendChild(promptEl);
    it.appendChild(promptWrap);
    prog.appendChild(it);
    return { promptEl: promptEl, item: it, file: f };
  });
  scrollImagePanelToBottom();   // 消息区滚到底部，显示最新消息

  const modelTasks = {};
  models.forEach(function (mm) { modelTasks[mm] = []; });
  const genTotalPerItem = models.length * count;

  // 聊天式无状态徽章/进度条，保留函数占位（setOk/setFail/反推失败处仍会调用）
  function updateRowStatus(row) { /* no-op */ }

  try {
    rerollLoader(); // 每次生成随机一种加载动效，本次所有格子统一
    // ① 先反推所有源图的提示词并建网格占位（反推模型只有一个，串行）
    for (let i = 0; i < items.length; i++) {
      if (_batchStopped) break;
      const row = items[i];
      row.genOk = 0; row.genFail = 0; row.revFail = false;

      let prompt, dataUrl;
      try {
        dataUrl = await compressImage(row.file);
        prompt = await reversePrompt(dataUrl, provider, modelName, descKey, _batchAbort.signal);
      } catch (e) {
        if (_batchStopped || (e && e.name === 'AbortError')) break;
        row.revFail = true;
        updateRowStatus(row);
        const msg = e && e.message ? e.message : String(e);
        row.item.classList.remove('reving');   // 反推结束：移除骨架屏 + 流光进度条
        row.promptEl.textContent = '反推失败：' + msg;   // 失败原因显示在提示词位置
        continue;
      }

      row.item.classList.remove('reving');   // 反推结束：移除骨架屏 + 流光进度条
      row.promptEl.textContent = prompt;   // 反推完成：显示完整提示词（与文生图一致）
      attachUsePromptBtn(row.promptEl, prompt);   // 卡片末尾「使用提示词」：点击填回输入框

      const grid = document.createElement('div');
      grid.className = 'gen-grid';
      row.item.appendChild(grid);

      // 本行格子宽高比跟随所选尺寸（源图与生成图一致，避免源图被裁成 1:1）
      const rowRatio = reservedRatio(models[0] || '', sizeMap[models[0]] || '1024x1024');
      // 源图：复用 gen-slot 样式 + 左上角「源图」白色角标；不给 data-label、并隐藏底部悬停渐变，去掉悬停标签
      const srcCell = document.createElement('div');
      srcCell.className = 'gen-slot bi-src-cell';
      srcCell.style.aspectRatio = rowRatio;
      const srcBadge = document.createElement('span');
      srcBadge.className = 'bi-cell-badge';
      srcBadge.textContent = '源图';
      srcCell.appendChild(srcBadge);
      const srcWrap = document.createElement('div');
      srcWrap.className = 'img-wrap';
      const srcImg = document.createElement('img');
      srcImg.onclick = function () { showLightbox(dataUrl, true); };
      srcImg.onload = function () { imgLoaded(srcImg); };
      srcImg.onerror = function () { imgFailed(srcImg); };
      srcImg.src = dataUrl;
      if (srcImg.complete) imgLoaded(srcImg);
      srcWrap.appendChild(srcImg);
      srcCell.appendChild(srcWrap);
      grid.appendChild(srcCell);

      // 占位格：按模型分到各自串行队列
      for (let mi = 0; mi < models.length; mi++) {
        const mk = models[mi];
        for (let c = 0; c < count; c++) {
          const cell = document.createElement('div');
          cell.className = 'gen-slot';
          cell.style.aspectRatio = reservedRatio(mk, sizeMap[mk]);   // 格子宽高比跟随该模型实际生效尺寸
          cell.dataset.model = mk;
          cell.dataset.label = modelLabel(mk);   // 悬停标签：只显示模型名称
          const wrap = document.createElement('div');
          wrap.className = 'img-wrap';
          const loading = document.createElement('div');
          loading.className = 'img-loading';
          loading.innerHTML = genLoaderHTML();
          wrap.appendChild(loading);
          cell.appendChild(wrap);
          grid.appendChild(cell);
          modelTasks[mk].push({ row: row, itemId: i, cell: cell, wrap: wrap, prompt: prompt, _state: 'pending', order: mi * count + c });
        }
      }
    }

    // ② 生成：不同模型并行，同一模型内部串行
    await Promise.all(models.map(async function (mk) {
      const tasks = modelTasks[mk];
      for (let t = 0; t < tasks.length; t++) {
        if (_batchStopped) break;
        const task = tasks[t];
        const row = task.row;

        const setOk = function (url) {
          const img = document.createElement('img');
          img.src = imgUrl(url, 'grid');
          img.loading = 'lazy';
          img.dataset.full = url;
          img.onload = function () { imgLoaded(img); };
          img.onerror = function () { imgFailed(img); };
          img.onclick = function () { showBatchLightbox(url); };
          task.wrap.appendChild(img);
          registerBatchImage(url, mk, modelLabel(mk), task.itemId, task.order);
          if (task._state === 'fail') row.genFail--;
          if (task._state !== 'ok') { row.genOk++; task._state = 'ok'; }
          updateRowStatus(row);
        };
        const setFail = function () {
          task.wrap.innerHTML = '';
          task.cell.classList.add('error');
          const err = document.createElement('div');
          err.className = 'slot-loading err';
          const act = document.createElement('div');
          act.className = 'slot-actions fail-actions';
          const rb = document.createElement('button');
          rb.type = 'button';
          rb.className = 'ghost';
          rb.innerHTML = '<svg class="retry-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>重试';
          rb.onclick = function (ev) {
            ev.stopPropagation();
            task.cell.classList.remove('error');
            task.wrap.innerHTML = '<div class="img-loading">' + genLoaderHTML() + '</div>';
            genOne(mk, task.prompt, sizeMap[mk], keyForModel(mk), _batchAbort ? _batchAbort.signal : undefined)
              .then(setOk)
              .catch(setFail);
          };
          act.appendChild(rb);
          err.appendChild(act);
          task.wrap.appendChild(err);
          if (task._state === 'ok') row.genOk--;
          if (task._state !== 'fail') { row.genFail++; task._state = 'fail'; }
          updateRowStatus(row);
        };

        try {
          const url = await genOne(mk, task.prompt, sizeMap[mk], keyForModel(mk), _batchAbort.signal);
          setOk(url);
        } catch (e) {
          if (_batchStopped || (e && e.name === 'AbortError')) { task.cell.remove(); continue; }
          setFail();
        }
      }
    }));
  } finally {
    state._refImage = refPrev;
    _batchAbort = null;
  }
}

// 图生图模式：把输入框里的参考图（dataURL）转成 File 喂给批量，进度显示在主结果区
state._i2iRunning = false;
function setMainBtnStop(stop) {
  const btn = document.getElementById('btnGen');
  if (!btn) return;
  if (stop) {
    btn.disabled = false;
    btn.setAttribute('data-tip', '停止');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  } else if (typeof updateBtn === 'function') {
    updateBtn();
  }
}
async function i2iGenerate() {
  if (!state.refImages.length) { showErr('请先添加参考图（图生图模式）'); return; }
  const dt = new DataTransfer();
  for (let i = 0; i < state.refImages.length; i++) {
    try {
      const it = state.refImages[i];
      const src = (it && typeof it === 'object') ? it.url : it;
      const blob = await fetchImageBlob(src);   // 外部图经同源 /img 代理（跨域直连会被 CORS 拦）
      dt.items.add(new File([blob], 'ref-' + (i + 1) + '.png', { type: blob.type || 'image/png' }));
    } catch (e) { console.warn('参考图加载失败（跳过）：', e); }
  }
  if (!dt.files.length) { showErr('参考图加载失败：外部图片需经本地 /img 代理下载，请确认本地服务器（start.bat）在运行、网络可达图片地址'); return; }
  const input = document.getElementById('batchFile');
  input.files = dt.files;
  const result = document.getElementById('result');
  state._i2iRunning = true;
  setMainBtnStop(true);
  try {
    await batchRun({ prog: result });
  } finally {
    state._i2iRunning = false;
    setMainBtnStop(false);
  }
}

function stopBatch() {
  _batchStopped = true;
  if (_batchAbort) { try { _batchAbort.abort(); } catch (e) {} }
}
