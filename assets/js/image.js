import { state } from './state.js';
import { API_AGNES, API_CF, API_MS, API_SENSE, compressImage, genLoaderHTML, getKey, getPicker, isCFKey, isMSKey, keyCFAccount, keyForModel, MODEL_AGNES_21, MODEL_AGNES_25, MODEL_CF_KLEIN_4B, MODEL_CF_KLEIN_9B, MODEL_SENSE, modelLabel, msModelId, PROMPT_MAX_AGNES, PROMPT_MAX_CF_FLUX, PROMPT_MAX_MS, promptLimitFor, refImageSupported, rerollLoader, saveKeysNow, scrollImagePanelToBottom, selectedModels, showErr, showToast, sleepStoppable, sizeForModel, truncatePrompt, updateBtn } from './common.js';
import { downloadImage, showRefLightbox } from './viewer.js';
import { i2iGenerate, stopBatch } from './batch.js';

// 图像面板初始化：依赖弹层 DOM（在 main.js 里于 common 建好弹层后调用）
export function initImage() {
  renderRefThumbs();
  updateLibCount();
}

export { attachUsePromptBtn, capRefImagesForMode, clearLib, clearRefImages, closePromptLib, composerMainBtn, DL_ICON, fetchImageBlob, fillText, genOne, imgFailed, imgLoaded, imgUrl, openPromptLib, PREVIEW_ACT_BTN_HTML, REF_ACT_BTN_HTML, removeFromLib, removeRefImage, renderLib, reservedRatio, retrySlot, syncRefColVisibility, toggleRefView, triggerRefAdd, updatePromptCount, useAsRefImage, usePrompt, pruneRefForSelection };

// ---------- 提示词输入（即梦式单输入框，无双栏翻译） ----------
// 含中日韩表意字 / 假名 / 谚文即视为「非英文」（提示词库按内容判断语言用）
function isZhText(t) {
  return /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/.test(t);
}
// 灵感卡片：填入提示词并聚焦
function fillText(text) {
  const ta = document.getElementById('prompt');
  if (ta) { ta.value = text; ta.focus(); }
  updatePromptCount();
  updateBtn();
}
// 提示词卡片末尾「使用提示词」小按钮：点击把卡片里的提示词填回输入框（与提示词库同行为）
// 按钮作为 .chat-prompt 的最后一个内联子元素，跟随文字流排布在末尾（收起两行截断时可能被裁，展开卡片后完整可见）
function attachUsePromptBtn(promptEl, text) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'chat-prompt-use';
  b.setAttribute('aria-label', '使用提示词');
  b.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>使用提示词';
  b.addEventListener('click', function (e) {
    e.stopPropagation();
    fillText(text);
  });
  promptEl.appendChild(b);
}
// ---------- 输入框打字机占位：空且未聚焦时循环演示提示语（聚焦/有内容由 CSS 隐藏） ----------
(function () {
  const ta = document.getElementById('prompt');
  const tw = document.getElementById('typeText');
  if (!ta || !tw) return;
  const phrases = ['一只在赛博朋克街道散步的赛博猫…', '新海诚风格的天空，云层中透出阳光…', '3D 粘土风格的小房子，微距摄影…', '水墨画风格的中国龙，腾云驾雾…'];
  let pi = 0, ci = 0, deleting = false, speed = 110;
  function tick() {
    const cur = phrases[pi];
    if (deleting) { ci--; tw.textContent = cur.slice(0, ci); speed = 35; }
    else { ci++; tw.textContent = cur.slice(0, ci); speed = 110; }
    if (!deleting && ci === cur.length) { deleting = true; speed = 2200; }
    else if (deleting && ci === 0) { deleting = false; pi = (pi + 1) % phrases.length; speed = 500; }
    setTimeout(tick, speed);
  }
  setTimeout(tick, 700);
})();
function onPromptInput(lang) {
  updatePromptCount();
  updateBtn();   // 有/无内容实时切换发送键 可点/淡色禁用
}
// 输入框右下角主键：空闲=生成（上箭头），生成中=停止（方块）——同一个按钮两种状态
const STOP_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>';
function composerMainBtn() {
  if (state._genAbort) { stopGen(); return; }   // 生成中：点它 = 停止
  if (state._i2iRunning) { stopBatch(); return; }  // 图生图批量生成中：点它 = 停止
  if (typeof state._genMode !== 'undefined' && state._genMode === 'i2i') { i2iGenerate(); return; }  // 图生图：走批量能力
  generate();
}
// Enter 发送（Shift+Enter 换行）；中文输入法选词期间的 Enter 不触发（isComposing 保护）；生成中/空提示词 Enter 不操作
(function () {
  const ta = document.getElementById('prompt');
  if (!ta) return;
  ta.addEventListener('input', function () { onPromptInput('zh'); });   // 替代内联 oninput：字数/发送键实时刷新
  ta.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (state._genAbort) return;
      if (state._i2iRunning) return;
      if (typeof state._genMode !== 'undefined' && state._genMode === 'i2i') { i2iGenerate(); return; }
      if (!ta.value.trim()) return;   // 空提示词：与禁用态的发送键一致，不弹错误
      generate();
    }
  });
})();
// 生图实际使用的提示词（单输入框）
function promptForGeneration() {
  const ta = document.getElementById('prompt');
  return ta ? ta.value.trim() : '';
}

function updatePromptCount() {
  const el = document.getElementById('prompt');
  const c = document.getElementById('promptCountZh');
  if (!c) return;
  const n = el ? el.value.length : 0;
  // 多选时按「最严的那个模型」显示（每个模型各自截断）
  let limit = null;
  selectedModels().forEach(function (mk) {
    const L = promptLimitFor(mk);
    if (L && (limit === null || L < limit)) limit = L;
  });
  const over = !!(limit && n > limit);
  // 正常不显示字数，只有超出上限才显示（无限制的模型永远不会超出，始终隐藏）
  // 样式：当前字数橙色，「/上限 字符数」灰色，如 9012/9000 字符数
  c.hidden = !over;
  if (over) {
    c.innerHTML = '<span class="pc-n">' + n + '</span><span class="pc-l">/' + limit + ' 字符数</span>';
    c.title = '超过上限时只截断对应模型的请求，其他模型不受影响';
  } else {
    c.innerHTML = '';
    c.title = '';
  }
}
updatePromptCount();

// Agnes：档位式 size（1K/2K/3K/4K）+ ratio 请求；精确 WxH 写法有 4096 边长上限，3K/4K 会超限被拒
function agnesSizeFor(wxh) {
  try {
    if (typeof state.sizeMode !== 'undefined' && state.sizeMode && state.sizeMode.res && state.sizeMode.ratio && state.sizeMode.ratio !== 'auto') {
      return { size: state.sizeMode.res, ratio: state.sizeMode.ratio };
    }
  } catch (e) {}
  return { size: wxh, ratio: '' };
}

// 图片取 Blob 统一出口：data: 直接 fetch；外部 http(s) 走同源 /img 代理
// （浏览器跨域直连会被 CORS 拦，代理端带浏览器 UA 还能绕防盗链）；其余（blob:/相对路径）直接 fetch
async function fetchImageBlob(url) {
  if (/^data:/i.test(url)) return await (await fetch(url)).blob();
  if (/^https?:\/\//i.test(url)) {
    const r = await fetch('/img?url=' + encodeURIComponent(url));
    if (!r.ok) throw new Error('图片加载失败（代理 ' + r.status + '）');
    return await r.blob();
  }
  return await (await fetch(url)).blob();
}

// 商汤参考图只支持 png/jpeg（webp 等会 400）：已是 png/jpeg 直接用，否则 canvas 转成 PNG dataURL
// 外部 http(s) 图先经 /img 代理取成同源 blob 再画 canvas（跨域图直接画会污染 canvas，toDataURL 抛错）
async function toPngDataUrl(dataUrl) {
  if (!dataUrl) return dataUrl;
  if (/^data:image\/(png|jpe?g);/i.test(dataUrl)) return dataUrl;
  let objUrl = null;
  try {
    if (/^https?:\/\//i.test(dataUrl)) {
      objUrl = URL.createObjectURL(await fetchImageBlob(dataUrl));
      dataUrl = objUrl;
    }
    return await new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () {
        try {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
          c.getContext('2d').drawImage(img, 0, 0);
          resolve(c.toDataURL('image/png'));
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error('参考图加载失败，无法转换格式')); };
      img.src = dataUrl;
    });
  } finally {
    if (objUrl) URL.revokeObjectURL(objUrl);
  }
}

// Cloudflare 参考图：官方要求二进制且小于 512x512
// dataURL 直接取；外部 http(s) 图经同源 /img 代理取（避免跨域污染 canvas）；
// 最后最长边缩到 ≤512，返回 PNG Blob
async function refImageToBlob(url, maxSize) {
  const max = maxSize || 512;
  const blob = await fetchImageBlob(url);
  const bmp = await createImageBitmap(blob);
  let w = bmp.width, h = bmp.height;
  if (w > max || h > max) {
    const s = max / Math.max(w, h);
    w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return await new Promise(function (res, rej) {
    c.toBlob(function (b) { b ? res(b) : rej(new Error('参考图转换失败')); }, 'image/png');
  });
}

// 图片尺寸（dataURL/URL）：返回 [w, h]，失败返回 [0, 0]
function imgDims(src) {
  return new Promise(function (res) {
    const img = new Image();
    img.onload = function () { res([img.naturalWidth || img.width, img.naturalHeight || img.height]); };
    img.onerror = function () { res([0, 0]); };
    img.src = src;
  });
}

// 参考图 → dataURL（供魔搭 image_url 字段）：外部 http(s) 图经同源 /img 代理取，
// 最长边超过 maxSize 时先缩小（Qwen-Image-2.1 / MiniMax-H3 / Fibo 输入图上限 2048x2048，
// 直接发原始大图会被上游拒：input size exceed limit）；已是限内 dataURL 直接返回不重编码
async function refImageToDataUrl(url, maxSize) {
  const max = maxSize || 2048;
  if (/^data:image\//i.test(url)) {
    const d = await imgDims(url);
    if (d[0] && d[0] <= max && d[1] <= max) return url;   // 已在上限内，直接用
  }
  const blob = await fetchImageBlob(url);
  const bmp = await createImageBitmap(blob);
  let w = bmp.width, h = bmp.height;
  if (w > max || h > max) {
    const s = max / Math.max(w, h);
    w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return await new Promise(function (res, rej) {
    c.toBlob(function (b) {
      if (!b) return rej(new Error('参考图转换失败'));
      const fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(new Error('读取参考图数据失败')); };
      fr.readAsDataURL(b);
    }, 'image/jpeg', 0.9);
  });
}

async function genOne(modelKey, prompt, size, k, signal) {
  const sense = modelKey === 'sensenova';
  const agnes = modelKey === 'agnes21' || modelKey === 'agnes25';
  const cf = isCFKey(modelKey);
  const ms = isMSKey(modelKey);
  let baseUrl;
  if (sense) baseUrl = API_SENSE;
  else if (agnes) baseUrl = API_AGNES;
  else if (cf) baseUrl = API_CF;
  else baseUrl = API_MS;   // 魔搭系（cf/ms 各自提前 return，此处为兜底）
  if (sense || agnes || cf || ms) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(location.hostname);
    // Agnes 线上直连上游：不经 Functions 转发，出口从 CF 数据中心 IP 改为用户本机 IP，避开 Agnes 对 CF IP 的限流
    // 本地（localhost）仍走同源转发（server.py）；其余模型一律同源转发
    if (agnes && !isLocal) {
      // baseUrl 保持 API_AGNES，下面 endpoint 拼不带 /agnes 前缀
    } else {
      baseUrl = '';  // http(s) 同源转发（本地 server.py / 部署的 Functions），无需 CORS
    }
  }
  // Cloudflare 系：FLUX.2 Klein 走 multipart/form-data（width/height 256-1920，steps 固定 4）
  if (cf) {
    prompt = truncatePrompt(prompt, PROMPT_MAX_CF_FLUX);   // Flux 系列上限 2048
    const modelId = modelKey === 'cfKlein4b' ? MODEL_CF_KLEIN_4B : MODEL_CF_KLEIN_9B;
    const endpoint = baseUrl + '/cf/run/' + modelId;
    const acid = keyCFAccount ? keyCFAccount.value.trim() : '';
    const p = String(size).split('x');
    const w = parseInt(p[0], 10) || 1024, h = parseInt(p[1], 10) || 1024;
    let r;
    // FLUX.2 Klein：即使只有提示词也必须用 multipart/form-data，Content-Type 交给浏览器自动带 boundary
    const fd = new FormData();
    fd.append('prompt', prompt);
    fd.append('width', String(w));
    fd.append('height', String(h));
    // 参考图（图生图/多参考图编辑）：相册多张按 input_image_0、input_image_1… 依次发送，
    // 每张缩到 512x512 以内（官方限制），并行转换；CF 官方上限 4 张，超出取前 4 张
    // 多选时只要本模型（CF）支持参考图就发送，不支持的模型各自不发
    if (state._refImage) {
      const blobs = await Promise.all(state.refImages.slice(0, 4).map(function (r) { return refImageToBlob(r.url, 512); }));
      blobs.forEach(function (b, i) { fd.append('input_image_' + i, b, 'ref-' + i + '.png'); });
    }
    r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + k, 'X-CF-Account-Id': acid },
      body: fd,
      signal: signal
    });
    const ct = r.headers.get('Content-Type') || '';
    if (!r.ok) {
      let m2 = 'HTTP ' + r.status;
      try { const d = await r.json(); m2 = (d.errors && d.errors[0] && d.errors[0].message) || m2; } catch (_) {}
      if (m2.length > 200) m2 = m2.slice(0, 200) + '…';
      throw new Error(m2);
    }
    if (ct.indexOf('json') >= 0) {
      const d = await r.json();
      const b64 = d && d.result && d.result.image;
      if (!b64) throw new Error('Cloudflare 返回异常：' + JSON.stringify(d).slice(0, 180));
      return 'data:image/png;base64,' + b64;
    }
    const blob = await r.blob();
    return await new Promise(function (res, rej) {
      const fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(new Error('读取图片数据失败')); };
      fr.readAsDataURL(blob);
    });
  }
  // 魔搭系模型：异步任务（提交 → 轮询 → output_images[0]）
  if (ms) {
    prompt = truncatePrompt(prompt, PROMPT_MAX_MS);   // 魔搭上限 4000
    const p = String(size).split('x');
    const endpoint = baseUrl + '/ms/v1/images/generations';
    const reqBody = {
      model: msModelId(modelKey),
      prompt: prompt,
      size: size,
      width: +p[0] || 1024,
      height: +p[1] || 1024,
      // MiniMax-H3-Image 蒸馏为 6 步，其它值会被拒（HTTP 400）；其余魔搭模型用 9
      num_inference_steps: modelKey === 'msMmh3' ? 6 : 9
    };
    // Fibo 是图像编辑模型，必须带参考图（image_url 接受 dataURL）；无参考图直接报错，不浪费一次请求
    // 参考图缩到 ≤2048 再发（上游输入图上限），避免大图被拒
    if (modelKey === 'msFibo') {
      if (!state._refImage) throw new Error('Fibo 是图像编辑模型，需要参考图：请先在输入框左下角「＋」添加一张图片');
      reqBody.image_url = await refImageToDataUrl(state._refImage, 2048);
    }
    // Qwen-Image-2.1 / MiniMax-H3-Image 支持参考图（图生图）：顶层 image_url 字段，值直接是 URL/Base64 字符串（单图）或字符串数组（多图）
    // 参考图缩到 ≤2048 再发（Qwen-Image-2.1 输入图上限 2048x2048，原始大图会被拒）
    if ((modelKey === 'msQwen21' || modelKey === 'msMmh3') && state._refImage) {
      reqBody.image_url = await refImageToDataUrl(state._refImage, 2048);
    }
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + k, 'Content-Type': 'application/json', 'X-ModelScope-Async-Mode': 'true' },
      // 魔搭文档里 Z-Image-Turbo 的尺寸字段是 size 字符串；这里同时带上 width/height，两者任一被网关认下都不会跑偏
      body: JSON.stringify(reqBody),
      signal: signal
    });
    const d = await r.json();
    if (!r.ok) throw new Error('魔搭提交失败: ' + ((d.errors && d.errors.message) || ('HTTP ' + r.status)));
    const tid = d.task_id;
    if (!tid) throw new Error('魔搭未返回任务ID：' + JSON.stringify(d).slice(0, 180));
    const t0 = Date.now();
    let netErr = 0;
    while (Date.now() - t0 < 180000) {
      await sleepStoppable(2500, signal);
      if (state._stopGen) throw new Error('已停止');
      let pd = null;
      try {
        const pr = await fetch(baseUrl + '/ms/v1/tasks/' + tid, { headers: { 'Authorization': 'Bearer ' + k, 'X-ModelScope-Task-Type': 'image_generation' }, signal: signal });
        pd = await pr.json();
        netErr = 0;
      } catch (e) {
        if (state._stopGen || (e && e.name === 'AbortError')) throw new Error('已停止');
        if (++netErr >= 4) throw new Error('魔搭轮询网络失败：' + e.message);
        continue;
      }
      const st = pd.task_status;
      if (st === 'SUCCEED') {
        const urls = pd.output_images || (pd.task_output && pd.task_output.output_images) || [];
        if (urls.length) return urls[0];
        throw new Error('魔搭任务完成但没有图片输出');
      }
      if (st === 'FAILED' || st === 'CANCELED') {
        const nf = pd.errors && /task not found/i.test((pd.errors.message || '') + (pd.errors.code || ''));
        if (nf) throw new Error('魔搭任务结果丢失（task not found，结果只可读取一次）——请重新生成；连续失败请检查魔搭账号状态');
        throw new Error('魔搭任务失败：' + ((pd.errors && (pd.errors.message || pd.errors.code)) || st));
      }
    }
    throw new Error('魔搭任务超时（3分钟）');
  }
  let modelName, endpoint, body;
  if (sense) {
    modelName = MODEL_SENSE;
    const hasRef = !!state._refImage;
    // 参考图（图生图）走独立的 /images/edits 端点；纯文生图走 /images/generations
    endpoint = baseUrl + '/v1/images/' + (hasRef ? 'edits' : 'generations');
    body = { model: modelName, prompt, size, watermark: false, prompt_extend: true, response_format: 'url' };
    // 参考图：images 对象数组，每项含 image_url，第 1 张为主编辑图；商汤只认 png/jpeg，先转 PNG
    // 商汤参考图最多 5 张（官方上限）：发相册参考图，超出取前 5 张
    if (hasRef) {
      body.images = await Promise.all(state.refImages.slice(0, 5).map(async function (r) {
        return { image_url: await toPngDataUrl(r.url) };
      }));
    }
  } else {   // agnes
    modelName = modelKey === 'agnes25' ? MODEL_AGNES_25 : MODEL_AGNES_21;
    // 直连上游走 /v1/，走同源转发走 /agnes/v1/（Functions 去掉 /agnes 前缀）
    endpoint = baseUrl + (baseUrl ? '/v1/images/generations' : '/agnes/v1/images/generations');
    // Agnes 文档要求 response_format 放在 extra_body 内部
    // 超长时只在 Agnes 请求内截断（不影响其他模型）
    prompt = truncatePrompt(prompt, PROMPT_MAX_AGNES);   // Agnes 上限 9000
    const ag = agnesSizeFor(size);
    body = { model: modelName, prompt, size: ag.size, extra_body: { response_format: 'url' } };
    if (ag.ratio) body.ratio = ag.ratio;
    // 参考图（图生图/多图合成，Agnes 2.0 支持）——多选时只要 Agnes 被选中就发送
    // Agnes 文档：image 是顶层字段（与 model/prompt/extra_body 同级），string[] 支持公共 URL 或 Data URI Base64，
    // 多图合成时传多张（Agnes 上限 6 张，前端 refImageLimit 已裁）；放 extra_body 里会被上游忽略
    if (state._refImage) body.image = state.refImages.map(r => r.url);
  }
  const hdrs = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + k };
  let resp = await fetch(endpoint, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify(body),
    signal: signal
  });
  let data = null;
  try {
    data = await resp.json();
  } catch (_) {
    // 上游返回非 JSON（HTML 错误页 / 网关限流页等）
    if (resp.status === 429) throw new Error('⏳ 上游限流（HTTP 429）：该模型 API 有速率限制，请稍后再试或将「数量」调小');
    throw new Error('🚫 上游返回非 JSON（HTTP ' + resp.status + '）：上游返回了非 JSON 内容（可能是网关错误页），请稍后重试；若持续失败请检查该模型 Key 与额度');
  }
  if (!resp.ok) {
    // 兼容多种错误格式：OpenAI 风格 {error:{message|code}}、原生 {code,message}、以及 {error:"not found"} 字符串
    let msg = (data.error && (typeof data.error === 'string' ? data.error : (data.error.message || data.error.code))) || data.message || ('HTTP ' + resp.status);
    const bodyStr = JSON.stringify(data).slice(0, 400);
    const isRL = resp.status === 429 || /rate limiting|too many requests|IPM|RPM|TPM|limit reached/i.test(bodyStr);
    const isQuota = /quota|RESOURCE_EXHAUSTED|free_tier|exceeded/i.test(bodyStr);
    // 404：路由未生效（本地 server.py 未重启 / 部署的 Functions 缺失或版本过旧）
    if (resp.status === 404) {
      msg = '🚫 服务返回 404（路由未生效）：部署版可能是 Functions 未部署或版本过旧，请确认已 push 最新代码（含 functions/ 目录）后重试；本地版请重启 server.py 后 Ctrl+F5。';
    } else if (/rejected by the safety system|moderation_blocked|safety_violations|content_filter/i.test(JSON.stringify(data.error || {}))) {
      msg = '⛔ 被该模型的安全审查拦截（未通过内容审核）。GPT-Image-2 审查最严格；可换 Flux / Z-Image，或调整提示词后重试';
    } else if (isRL) {
      msg = '⏳ 上游限流（HTTP 429）：页面会等待约 1 分钟后自动重试；也可将「数量」调小或稍后再试。';
    } else if (/balance|insufficient|30001/i.test(bodyStr)) {
      msg = '💰 上游账户余额不足（code 30001）：该模型为付费模型，请先给对应平台账户充值后再试。';
    } else if (typeof msg === 'string' && msg.length > 200) {
      msg = msg.slice(0, 200) + '…';
    }
    const err = new Error(msg);
    if (isRL && !isQuota) err._rateLimit = true;   // 配额耗尽不是瞬时限流，不浪费时间重试
    throw err;
  }
  // 兼容两种响应格式：OpenAI 风格 {data:[{url|b64_json}]} 与其他平台原生 {images:[{url}]}
  const items = (data.data && data.data.length) ? data.data : (Array.isArray(data.images) ? data.images : []);
  const item = items[0];
  if (item && item.url) return item.url;
  if (item && item.b64_json) return 'data:image/png;base64,' + item.b64_json;
  throw new Error('上游未返回图片地址：' + JSON.stringify(data).slice(0, 200));
}

// ---- 生成结果渲染 / 重试 / 小并发 ----
let _lastCtx = null; // 最近一次生成上下文：{prompt, size, models:{mk:{key, slots}}}

// ---- 图片 URL 统一出口 ----------------------------------------------------
// 当前策略：显示一律直连上游 —— 浏览器对每家 CDN 各开 6 条连接，几家并行，快得多。
// 本地代理会把并发压成「localhost 一个 origin 共 6 条」，而且必须先下完整张原图才能缩，
// 首屏反而更慢（实测：1.2MB 的图回源 8s，39 张被串成 7 波）。
// 只有「下载」走本地 /img：需要同源才能 fetch 成 blob。
// 服务端仍保留 /img?url=…&w=640 的缩略图实现（＝将来 Cloudflare Worker 的同一契约）；
// 上 CF 后把 grid 分支改成 p + '&w=640' 即可启用 —— 那时缩放发生在边缘，才真正省时间。
function imgUrl(url, purpose) {
  if (!/^https?:\/\//i.test(url)) return url;             // data:/blob:/其它：内联内容，没有 URL 可拼
  const p = location.origin + '/img?url=' + encodeURIComponent(url);
  return purpose === 'download' ? p : url;
}

// 预留显示比例：按本次请求的尺寸先占好位，出图前后盒子尺寸一致（消除网格抖动）
function reservedRatio(mk, size) {
  const src = String(size || '1024x1024');
  const p = src.split('x');
  const w = parseInt(p[0], 10) || 1024;
  const h = parseInt(p[1], 10) || 1024;
  return w + ' / ' + h;
}
function imgBoxOpen(ratio) {
  return '<div class="img-wrap">';
}
// 占位骨架：与最终图片同一个盒子，避免「生成中 → 出图」时高度跳变
function slotSkeleton(i, ratio, text) {
  return imgBoxOpen(ratio) +
    '<div class="img-loading">' + genLoaderHTML() + '</div>' +
  '</div>';
}

// 下载按钮图标：b.html 第一种用的描边托盘箭头（stroke:currentColor，自动跟着白字变色）
const DL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';

function renderSlot(i, url, ratio) {
  return imgBoxOpen(ratio) +
    '<div class="img-loading">' + genLoaderHTML() + '</div>' +
    '<img src="' + imgUrl(url, 'grid') + '" alt="生成结果 ' + (i+1) + '" decoding="async" data-action="show-lightbox" data-full="' + url + '">' +
  '</div>';
}

function renderFail(mk, i, e) {
  return '<div class="slot-loading err">' +
    '<div class="slot-actions fail-actions">' +
      '<button class="ghost" data-action="retry-slot" data-mk="' + mk + '" data-i="' + i + '">' +
        '<svg class="retry-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>' +
        '重试' +
      '</button>' +
    '</div></div>';
}

async function retrySlot(mk, idx) {
  const ctx = _lastCtx;
  if (!ctx || !ctx.models[mk]) return;
  const m = ctx.models[mk];
  const slot = m.slots[idx];
  if (!slot || state._stopGen) return;
  slot.classList.remove('error', 'loaded');   // 清除之前的状态，让转圈显示出来
  const ratio = reservedRatio(mk, ctx.size[mk]);   // ctx.size 是按模型快照的尺寸表
  slot.innerHTML = slotSkeleton(idx, ratio, '图片 ' + (idx+1) + ' 重试中…');
  try {
    const url = await genOne(mk, ctx.prompt, ctx.size[mk], m.key);
    slot.innerHTML = renderSlot(idx, url, ratio);
  } catch (e) {
    slot.innerHTML = renderFail(mk, idx, e);
    slot.classList.add('error');
  }
}

// 小并发池：limit 个 worker 并发消费 items（每个 worker 顺序处理自己的任务）
async function poolRun(items, limit, worker) {
  let next = 0;
  const n = Math.min(limit, items.length);
  async function loop() {
    while (true) {
      if (state._stopGen) return;
      const i = next++;
      if (i >= items.length) return;
      await worker(i);
    }
  }
  await Promise.all(Array.from({ length: n }, () => loop()));
}

async function generate() {
  saveKeysNow(); // 点生成即保存当前已填 Key（不依赖失焦/回车）
  const k = getKey(); if (!k) return;
  let prompt = promptForGeneration();
  if (!prompt) { showErr('请填写提示词'); return; }

  // 生成即记录到提示词库
  addToLib(prompt);

  // 参考图仅在「单选 Agnes」时生效；其余情形（多选/非 Agnes）已在勾选切换时静默清除，这里再兜底清一次（不弹提示）
  if (typeof pruneRefForSelection === 'function') pruneRefForSelection();

  const btn = document.getElementById('btnGen');
  const err = document.getElementById('err');
  const result = document.getElementById('result');

  // 只生成勾选且已填 Key 的模型（缺 Key 的跳过，并明确提示）
  // 必须在切换停止键之前检查：否则此处提前 return 会遗留 state._genAbort，主键卡在停止态
  const allSel = selectedModels();
  const models = allSel.filter(mk => keyForModel(mk));
  const skipped = allSel.filter(mk => !keyForModel(mk));
  if (!models.length) { showErr('勾选的模型都没有可用的 API Key：' + skipped.map(modelLabel).join('、') + '（请到「API Key」页签填写）'); return; }
  if (skipped.length) showErr('⚠️ 已跳过未填 Key 的模型：' + skipped.map(modelLabel).join('、'));

  // 多选智能尺寸：每个模型独立吸附「自己档位表」里最接近所选比例/分辨率的档位（本次生成开始时快照，生成中改设置不影响）
  const sizeMap = {};
  models.forEach(mk => { sizeMap[mk] = sizeForModel(mk); });

  err.innerText = '';
  // 圆形主键切换为停止键（方块图标，不再禁用——要点它能停）
  btn.innerHTML = STOP_ICON;
  btn.setAttribute('data-tip', '停止生成');
  btn.setAttribute('aria-label', '停止生成');
  state._stopGen = false;
  state._genAbort = new AbortController();

  // 一次性生成多张，串行避免速率限制，先生成先展示
  const TOTAL = Math.max(1, state._countSel || 1);
  const secs = {};
  // 聊天式：每次生成追加一条消息（提示词 + 图片网格），保留历史不清空
  const msg = document.createElement('div');
  msg.className = 'chat-msg';
  const promptWrap = document.createElement('div');
  promptWrap.className = 'chat-prompt-wrap';
  const promptEl = document.createElement('div');
  promptEl.className = 'chat-prompt';
  promptEl.textContent = prompt;   // 单一文字：默认两行截断，悬停时自身变为可滚动卡片
  attachUsePromptBtn(promptEl, prompt);   // 卡片末尾「使用提示词」：点击填回输入框
  promptWrap.appendChild(promptEl);
  msg.appendChild(promptWrap);
  const grid = document.createElement('div');
  grid.className = 'gen-grid';
  msg.appendChild(grid);
  result.appendChild(msg);
  rerollLoader(); // 每次生成随机一种加载动效，本次所有格子统一
  models.forEach(mk => {
    const ratio = reservedRatio(mk, sizeMap[mk]);
    const slots = [];
    for (let i = 0; i < TOTAL; i++) {
      const slot = document.createElement('div');
      slot.className = 'gen-slot';
      slot.style.aspectRatio = ratio;   // 格子宽高比跟随所选尺寸（如 9:16 竖版），占位与出图同比例不跳变
      slot.dataset.model = mk;   // lightbox 反查模型名用
      slot.dataset.label = modelLabel(mk);   // 悬停遮罩文本（用 ::after 显示，不被 innerHTML 替换清掉）：只显示模型名称
      slot.innerHTML = slotSkeleton(i, ratio, '图片 ' + (i+1) + ' 生成中…'); // 先按目标尺寸占位
      grid.appendChild(slot);
      slots.push(slot);
    }
    secs[mk] = { slots };
  });
  scrollImagePanelToBottom();   // 必须在格子全部加入后再滚：平滑滚动的目标值取调用时的 scrollHeight，
                                // 若在空 grid 时调用，目标会差一行图片的高度，最后一行被输入框盖住

  // 记录本次上下文（供失败单张重试）；size 为按模型快照的尺寸表
  _lastCtx = { prompt, size: sizeMap, models: {} };
  models.forEach(mk => { _lastCtx.models[mk] = { key: keyForModel(mk), slots: secs[mk].slots }; });

  // 计时开始
  const t0 = performance.now();
  let okCount = 0;
  let failCount = 0;

  // 模型之间并行（各自独立进度）；模型内部小并发——仅 Agnes 支持并发，商汤串行避免上游限流
  function modelConcurrency(mk) {
    return (mk === 'agnes21' || mk === 'agnes25') ? 2 : 1;
  }
  await Promise.all(models.map(async (mk) => {
    if (state._stopGen) return;
    const m = _lastCtx.models[mk];
    const slots = m.slots;
    const ratio = reservedRatio(mk, sizeMap[mk]);
    await poolRun(slots, modelConcurrency(mk), async (i) => {
      if (state._stopGen) {
        slots[i].remove();
        return;
      }
      slots[i].innerHTML = slotSkeleton(i, ratio, '图片 ' + (i+1) + ' 生成中…');
      let url = null;
      try {
        url = await genOne(mk, prompt, sizeMap[mk], m.key, state._genAbort.signal);
      } catch (e1) {
        if (state._stopGen || (e1 && e1.name === 'AbortError')) { slots[i].remove(); return; }
        if (e1 && e1._rateLimit) {
          // 限流（如上游 IPM/RPM 配额）：等满一分钟窗口再重试，最多 2 次（65s / 再 45s）
          let done = false;
          for (let attempt = 1; attempt <= 2 && !done; attempt++) {
            const waitSec = attempt === 1 ? 65 : 45;
            slots[i].innerHTML = slotSkeleton(i, ratio, '图片 ' + (i+1) + ' 上游限流，等待 ' + waitSec + ' 秒后自动重试…');
            await sleepStoppable(waitSec * 1000, state._genAbort.signal);
            if (state._stopGen) { slots[i].remove(); return; }
            try {
              url = await genOne(mk, prompt, sizeMap[mk], m.key, state._genAbort.signal);
              done = true;
            } catch (e2) {
              if (!(e2 && e2._rateLimit)) {
                slots[i].innerHTML = renderFail(mk, i, e2);
                slots[i].classList.add('error');
                failCount++;
                return;
              }
            }
          }
          if (!done) {
            slots[i].innerHTML = renderFail(mk, i, e1);
            slots[i].classList.add('error');
            failCount++;
            return;
          }
        } else {
          // 非限流：保持原有「立即重试一次」逻辑（网络抖动/上游偶发 5xx 常见）
          try {
            url = await genOne(mk, prompt, sizeMap[mk], m.key, state._genAbort.signal);
          } catch (e2) {
            slots[i].innerHTML = renderFail(mk, i, e2);
            slots[i].classList.add('error');
            failCount++;
            return;
          }
        }
      }
      slots[i].innerHTML = renderSlot(i, url, ratio);
      okCount++;
    });
    if (state._stopGen) {
      slots.forEach(s => { if (!s.querySelector('img')) s.remove(); });
    }
  }));

  // 停止且没生成任何图片时，移除空的消息
  if (state._stopGen && okCount === 0 && failCount === 0) {
    msg.remove();
  }

  // 完成提示条已移除（即梦式界面，保持结果区干净）

  state._genAbort = null;
  btn.disabled = false; updateBtn();   // 主键恢复为发送箭头
}

function stopGen() {
  state._stopGen = true;
  if (state._genAbort) { try { state._genAbort.abort(); } catch (e) {} }
  const sb = document.getElementById('btnGen');
  sb.disabled = true; sb.title = '正在停止…'; sb.setAttribute('aria-label', '正在停止…');   // 停止中：禁用防重复点击，generate() 收尾时恢复
}

// ---------- 参考图（Agnes 图生图，文生图/图生图通用；文生图张数按所选模型限） ----------
// 即梦式：点输入框左下角「＋」选择，或直接把图片拖进大输入框；选中后在左侧相册列以拍立得卡片显示

const refFileInput = document.getElementById('refFile');
if (refFileInput) {
  refFileInput.addEventListener('change', () => {
    if (refFileInput.files.length) addRefImages(refFileInput.files, refImageLimit());
    refFileInput.value = '';
  });
}
const composerEl = document.getElementById('composer');
if (composerEl) {
  ['dragover','dragenter'].forEach(ev => composerEl.addEventListener(ev, e => { e.preventDefault(); composerEl.classList.add('dragover'); }));
  ['dragleave','drop'].forEach(ev => composerEl.addEventListener(ev, e => { e.preventDefault(); composerEl.classList.remove('dragover'); }));
  composerEl.addEventListener('drop', e => {
    const files = e.dataTransfer.files;
    if (!files.length) return;
    addRefImages(files, refImageLimit());   // 图生图不限；文生图按所选模型（Agnes 6 / 商汤 5 / CF Klein 4 / 其它 1 张）
  });
  // Ctrl+V 粘贴图片：剪贴板里的图片直接加入参考图相册（与选文件/拖拽同规则：图生图不限，文生图按所选模型限张数）
  composerEl.addEventListener('paste', e => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    const files = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (!files.length) return;   // 剪贴板没有图片：保持普通文本粘贴
    e.preventDefault();          // 有图片：不落入输入框，直接作为参考图添加
    addRefImages(files, refImageLimit());
  });
}
// 单个模型的参考图上限（null = 不支持参考图）
function refLimitForModel(mk) {
  if (mk === 'agnes21' || mk === 'agnes25') return 6;
  if (mk === 'sensenova') return 5;
  if (mk === 'cfKlein4b' || mk === 'cfKlein9b') return 4;
  if (mk === 'msFibo' || mk === 'msQwen21' || mk === 'msMmh3') return 1;
  return null;
}
// 文生图参考图张数上限：图生图不限；文生图取所有「支持参考」的选中模型上限的最小值
// （保证每个支持模型都能收到相册全部图）；没选支持模型时维持 1 张（图留在相册但不发送）
function refImageLimit() {
  if (typeof state._genMode !== 'undefined' && state._genMode === 'i2i') return undefined;
  const limits = selectedModels().map(refLimitForModel).filter(function (l) { return l !== null; });
  if (!limits.length) return 1;
  return Math.min.apply(null, limits);
}
// 发送引用 _refImage 的唯一推导入口：按「模式 + 选中模型 + 相册」整体重算，
// 避免"切走再切回"后残留 null（或旧值）导致相册有图却不发送。
// 图生图不占用 _refImage（批量流程直接用相册）；文生图只要「任一选中模型支持参考图」就取相册第 1 张
// （作为"发送参考"标志）——生成时各模型按自身支持情况决定是否发送（不支持的模型不发送）
// 相册 state.refImages 本身不动（切模型/切模式都不删图，图生图仍可用）
function syncRefImageFromAlbum() {
  if (typeof state._genMode !== 'undefined' && state._genMode === 'i2i') { state._refImage = null; return; }
  const anyRef = selectedModels().some(function (m) { return refLimitForModel(m) !== null; });
  state._refImage = (anyRef && state.refImages.length) ? state.refImages[0].url : null;
}
// 兼容旧调用名：模型勾选变化后重算发送引用（相册保留）
function pruneRefForSelection() { syncRefImageFromAlbum(); }

// ---------- 图生图：参考图相册堆叠（即梦式：拍立得卡片随机微斜、悬浮展开、查看全部） ----------

let refExpandTimer = null;

// 相册列显示：图生图始终显示；文生图与图生图一致——模型支持参考图时就有卡片添加位（张数按所选模型限）
function syncRefColVisibility() {
  const refCol = document.getElementById('refCol');
  if (!refCol) return;
  const i2i = typeof state._genMode !== 'undefined' && state._genMode === 'i2i';
  const ok = i2i || state.refImages.length > 0 || (typeof refImageSupported === 'function' && refImageSupported());
  refCol.hidden = !ok;
}

// 文生图参考图张数上限：从图生图切回文生图时，多余的裁掉（Agnes 6 / 商汤 5 / CF Klein 4 / 其它 1 张）
function capRefImagesForMode() {
  if (typeof state._genMode === 'undefined' || state._genMode === 'i2i') return;
  const max = refImageLimit();
  if (max && state.refImages.length > max) {
    state.refImages.length = max;
    syncRefImageFromAlbum();
    renderRefThumbs();
  }
}
function triggerRefAdd() {
  // 文生图/图生图统一走图生图式卡片添加（同一个多选框）；文生图的张数上限在 addRefImages 里按所选模型裁掉
  if (refFileInput) refFileInput.click();
}
async function addRefImages(files, max) {
  let list = Array.from(files).filter(f => f.type.startsWith('image/'));
  if (!list.length) return;
  if (max) {   // 文生图：按所选模型限张数
    if (state.refImages.length >= max) {
      if (max === 1) state.refImages.length = 0;   // 单张模式：新图替换旧图
      else { showToast({ type: 'warning', title: '最多添加 ' + max + ' 个图片' }); return; }   // 多张模式：不覆盖已有图
    } else {
      list = list.slice(0, max - state.refImages.length);
    }
  }
  for (const f of list) {
    try {
      const url = await compressImage(f, 1024, 0.9);
      state.refImages.push({ url: url, rotate: (Math.random() * 6 - 3).toFixed(1) + 'deg' });
    } catch (e) { /* 跳过 */ }
  }
  syncRefImageFromAlbum();
  if (typeof pruneRefForSelection === 'function') pruneRefForSelection();   // 非「单选支持模型」时清空发送引用（相册保留，图生图可用）
  renderRefThumbs();
  if (typeof updateBtn === 'function') updateBtn();   // 加图后刷新生成键可用状态
}
function removeRefImage(i) {
  state.refImages.splice(i, 1);
  syncRefImageFromAlbum();
  renderRefThumbs();
  if (typeof updateBtn === 'function') updateBtn();
}
function clearRefImages() {
  state.refImages.length = 0;
  syncRefImageFromAlbum();
  toggleRefView(false);
  renderRefThumbs();
  if (typeof updateBtn === 'function') updateBtn();
}
function toggleRefView(show) {
  const main = document.getElementById('composerMain');
  const view = document.getElementById('refViewExpanded');
  if (main) main.hidden = show;      // 展开时隐藏 composerMain（堆叠+输入框）
  if (view) view.hidden = !show;     // 展开时显示网格视图
}
function renderRefGrid() {
  const body = document.getElementById('refGridBody');
  if (!body) return;
  let html = state.refImages.map(function (item, index) {
    return '<div class="ref-view-item"><img src="' + item.url + '" alt="参考图 ' + (index + 1) + '"><button type="button" class="delete-btn" aria-label="移除" data-action="remove-ref" data-index="' + index + '">✕</button></div>';
  }).join('');
  html += '<div class="ref-view-add" role="button" tabindex="0" aria-label="添加参考图" data-tip="上传参考内容" data-action="add-ref"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg></div>';
  body.innerHTML = html;
  // 点击图片预览大图（多张参考图可左右切换）；✕ 删除按钮独立，不受影响
  body.querySelectorAll('.ref-view-item img').forEach(function (img, i) {
    img.onclick = function () { if (state.refImages[i]) showRefLightbox(state.refImages.map(r => r.url), state.refImages[i].url); };
  });
}
function renderRefThumbs() {
  clearTimeout(refExpandTimer);
  refExpandTimer = null;
  syncRefColVisibility();   // 文生图加参考图后也要显示相册列
  const box = document.getElementById('refThumbs');
  if (!box) return;
  box.innerHTML = '';
  renderRefGrid();

  const count = state.refImages.length;
  if (count === 0) {
    const ph = document.createElement('div');
    ph.className = 'ref-empty';
    ph.setAttribute('role', 'button');
    ph.setAttribute('tabindex', '0');
    ph.setAttribute('aria-label', '添加参考图');
    ph.setAttribute('data-tip', '上传参考内容');
    ph.onclick = triggerRefAdd;
    ph.onkeydown = function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); triggerRefAdd(); }
    };
    ph.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
    box.appendChild(ph);
    return;
  }

  const MAX_STACK_DEPTH = 3;
  const stack = document.createElement('div');
  stack.className = 'album-stack' + (count > 2 ? ' has-overflow' : '');
  stack.id = 'albumStack';
  stack.style.setProperty('--count', count);

  state.refImages.forEach(function (item, index) {
    const shift = Math.min(count - 1 - index, MAX_STACK_DEPTH);
    const isReplaced = (count > 2 && index === 1);

    const d = document.createElement('div');
    d.className = 'photo-item' + (isReplaced ? ' is-replaced' : '');
    d.style.setProperty('--shift', shift);
    d.style.setProperty('--i', index);
    d.style.setProperty('--r', item.rotate);

    const img = document.createElement('img');
    img.src = item.url;
    img.alt = '参考图 ' + (index + 1);
    img.decoding = 'async';
    d.appendChild(img);
    // 点击拍立得卡片预览大图（多张参考图可左右切换；✕ / 查看全部 有独立 stopPropagation，不受影响）
    d.onclick = function () { showRefLightbox(state.refImages.map(r => r.url), item.url); };

    if (isReplaced) {
      const ec = document.createElement('div');
      ec.className = 'expand-card';
      ec.setAttribute('role', 'button');
      ec.setAttribute('tabindex', '0');
      ec.setAttribute('aria-label', '查看全部参考图');
      ec.onclick = function (ev) { ev.stopPropagation(); toggleRefView(true); };
      ec.onkeydown = function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); toggleRefView(true); }
      };
      const tp = document.createElement('div');
      tp.className = 'tooltip';
      tp.textContent = '查看全部';
      ec.appendChild(tp);
      ec.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>');
      d.appendChild(ec);
    } else {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'delete-btn';
      del.setAttribute('aria-label', '移除参考图');
      del.textContent = '✕';
      del.onclick = function (ev) { ev.stopPropagation(); removeRefImage(index); };
      d.appendChild(del);
    }

    stack.appendChild(d);
  });

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'add-btn';
  addBtn.setAttribute('aria-label', '继续添加参考图');
  addBtn.onclick = function (ev) { ev.stopPropagation(); triggerRefAdd(); };
  addBtn.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>');
  stack.appendChild(addBtn);

  box.appendChild(stack);

  // 防误触：渲染后短暂禁用交互，避免布局抖动时误触发悬浮展开
  stack.style.pointerEvents = 'none';
  refExpandTimer = setTimeout(function () {
    const el = document.getElementById('albumStack');
    if (!el || el !== stack) return;
    el.style.pointerEvents = 'auto';
    el.onmouseenter = function () { el.classList.add('is-expanded'); };
    el.onmouseleave = function () { el.classList.remove('is-expanded'); };
    refExpandTimer = null;
  }, 350);
}

// ---------- 悬停操作条（右下角：用作参考图 / 下载原图） ----------
// 按钮拆成常量：灵感画廊卡片（init.js）复用「用作参考图」「预览大图」按钮
const REF_ACT_BTN_HTML = '<button type="button" class="slot-act" data-act="ref" data-tip="用作参考图" aria-label="用作参考图"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.393 2.607a5 5 0 0 1 5 5v4.265A6 6 0 0 0 19.6 11.6c-.07 0-.139.002-.207.004V7.607a3 3 0 0 0-3-3H7.607a3 3 0 0 0-3 3v7.728l3.559-3.69a3.161 3.161 0 0 1 4.357-.184l2.536 2.219a5.992 5.992 0 0 0-1.05 1.74l-2.804-2.454a1.161 1.161 0 0 0-1.6.067l-4.628 4.8a2.998 2.998 0 0 0 2.63 1.56h6.265c.23.738.601 1.414 1.08 2H7.606l-.256-.007a5 5 0 0 1-4.634-3.956l-.068-.064.044-.047a5.01 5.01 0 0 1-.079-.67l-.007-.257V7.607a5 5 0 0 1 5-5h8.786Zm-.704 4.23a1.556 1.556 0 1 1 0 3.112 1.556 1.556 0 0 1 0-3.112Z"></path><path d="M15.6 16.5h4.4v1.8h-4.4zM19.4 14.2l3.8 3.2-3.8 3.2z"></path></svg></button>';
const DL_ACT_BTN_HTML = '<button type="button" class="slot-act" data-act="dl" data-tip="下载原图" aria-label="下载原图"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><polyline points="6 10 12 16 18 10"/><path d="M5 20h14"/></svg></button>';
const PREVIEW_ACT_BTN_HTML = '<button type="button" class="slot-act" data-act="preview" data-tip="预览大图" aria-label="预览大图"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg></button>';
const SLOT_ACTS_HTML = '<div class="slot-acts">' + REF_ACT_BTN_HTML + DL_ACT_BTN_HTML + '</div>';

// 用作参考图：把生成图 URL 直接加入参考图相册（与文件上传同规则：文生图张数按所选模型，
// 单张模式达上限替换、多张模式达上限提示；模型不支持时由 pruneRefForSelection 静默移除并提示；成功不提示）
function useAsRefImage(url) {
  if (!url) return;
  const max = refImageLimit();
  if (max && state.refImages.length >= max) {
    if (max === 1) state.refImages.length = 0;   // 单张模式：新图替换旧图
    else { showToast({ type: 'warning', title: '最多添加 ' + max + ' 个图片' }); return; }   // 多张模式：不覆盖已有图
  }
  state.refImages.push({ url: url, rotate: (Math.random() * 6 - 3).toFixed(1) + 'deg' });
  syncRefImageFromAlbum();
  if (typeof pruneRefForSelection === 'function') pruneRefForSelection();
  renderRefThumbs();
  if (typeof updateBtn === 'function') updateBtn();
  // 文生图：当前模型不支持参考图时 _refImage 已被清空但相册保留，提示切到图生图仍可用
  if (typeof state._genMode !== 'undefined' && state._genMode !== 'i2i' && state.refImages.length && !state._refImage) {
    showToast({ type: 'warning', title: '当前模型不支持文生图参考，已保留（图生图仍可用）' });
  }
}

function imgLoaded(img) {
  const wrap = img.parentElement;
  if (wrap && wrap.classList.contains('img-wrap')) {
    const slot = wrap.parentElement;
    if (slot && slot.classList.contains('gen-slot')) {
      slot.classList.add('loaded');
      // 操作条在图片就绪时注入一次（文生图 / 批量图生图 / 重试通用）；源图格子不显示
      if (!slot.classList.contains('bi-src-cell') && !slot.querySelector('.slot-acts')) {
        slot.insertAdjacentHTML('beforeend', SLOT_ACTS_HTML);
      }
    }
  }
}

// 操作条点击（事件委托：格子是动态创建的）；stopPropagation 避免误触灯箱
document.addEventListener('click', function (e) {
  const btn = e.target.closest ? e.target.closest('.slot-act') : null;
  if (!btn) return;
  e.stopPropagation();
  const slot = btn.closest('.gen-slot');
  if (!slot) return;
  const img = slot.querySelector('.img-wrap img');
  const url = img ? (img.dataset.full || img.src) : '';
  if (btn.dataset.act === 'ref') {
    useAsRefImage(url);
  } else if (btn.dataset.act === 'dl') {
    if (url) downloadImage(url);
  }
});

function imgFailed(img) {
  const wrap = img.parentElement;
  // 缩略图失败（代理没起 / 上游拒绝 / 没装 Pillow 也失败）：退回原图再试一次，别让网格变碎图
  if (img.dataset.full && img.getAttribute('src') !== img.dataset.full) {
    img.setAttribute('src', img.dataset.full);
    return;
  }
  if (wrap && wrap.classList.contains('img-wrap')) {
    const slot = wrap.parentElement;
    if (slot && slot.classList.contains('gen-slot')) slot.classList.add('error');
  }
}

// 结果图就绪/失败：load/error 不冒泡，用 capture 委托（只处理带 data-action="show-lightbox" 的生成结果图）
document.addEventListener('load', function (e) {
  const img = e.target;
  if (img && img.tagName === 'IMG' && img.getAttribute('data-action') === 'show-lightbox') imgLoaded(img);
}, true);
document.addEventListener('error', function (e) {
  const img = e.target;
  if (img && img.tagName === 'IMG' && img.getAttribute('data-action') === 'show-lightbox') imgFailed(img);
}, true);

// ---------- 提示词库（历史记录） ----------
const LIB_KEY = 'prompt_lib';
function loadLib() {
  try { return JSON.parse(localStorage.getItem(LIB_KEY) || '[]'); } catch (e) { return []; }
}
function saveLib(arr) {
  // 最多保留 10 条（最新的在前）
  const result = arr.slice(0, 10);
  try { localStorage.setItem(LIB_KEY, JSON.stringify(result)); } catch (e) {}
}
function addToLib(text) {
  const t = (text || '').trim();
  if (!t) return;
  // 记录：原始提示词 + 原始语言 + 中文版（中文原文即中文版；英文原文保持英文显示）
  const srcLang = isZhText(t) ? 'zh' : 'en';
  const zh = srcLang === 'zh' ? t : '';
  let arr = loadLib().filter(x => x.text !== t);
  arr.unshift({ text: t, lang: srcLang, zh: zh });
  saveLib(arr);
  updateLibCount();
}
// 提示词库弹窗（输入框左下角「提示词库」按钮打开，与模型/生成设置弹层同款下拉）
function openPromptLib() { getPicker('promptLib').open(); }
function closePromptLib() { getPicker('promptLib').close(); }
function renderLib() {
  const list = document.getElementById('libList');
  const arr = loadLib();
  list.innerHTML = '';
  if (!arr.length) { list.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:4px">暂无记录，生成过的提示词会自动保存</div>'; return; }
  arr.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'lib-item';
    row.innerHTML =
      '<span class="lib-text" title="' + (item.zh || item.text).replace(/"/g,'&quot;').replace(/</g,'&lt;') + '（点击填入提示词）" data-action="use-prompt" data-idx="' + idx + '">' + (item.zh || item.text).replace(/</g,'&lt;') + '</span>' +
      '<span class="lib-del" data-action="remove-lib" data-idx="' + idx + '">✕</span>';
    list.appendChild(row);
  });
  // 缺中文版（或中文版不是真中文，如历史记录把英文原文误存进 zh）的记录：补中文，完成后原地更新并写回
  arr.forEach(function (item, idx) { if (!(item.zh && isZhText(item.zh))) libEnsureZh(idx, item); });
}
function updateLibCount() {
  const n = loadLib().length;
  const p = document.getElementById('libPickCount');
  if (p) p.textContent = n ? '共 ' + n + ' 条' : '';
}
function usePrompt(idx) {
  const arr = loadLib();
  const t = arr[idx].text;          // 原始提示词
  const ta = document.getElementById('prompt');
  if (ta) { ta.value = t; ta.focus(); }
  updatePromptCount();
  updateBtn();
  closePromptLib();                 // 选择后收起提示词库弹窗
}
function removeFromLib(idx) {
  const arr = loadLib();
  arr.splice(idx, 1);
  saveLib(arr);
  renderLib();
}
function clearLib() {
  if (!confirm('清空全部提示词记录？')) return;
  saveLib([]);
  renderLib();
}
// 补/修中文版：仅中文记录把原文补为中文版（英文记录保持英文显示，不再本地翻译）
function libEnsureZh(idx, item) {
  if (item.zh && isZhText(item.zh)) return;   // 已有有效中文版
  const t = (item.text || '').trim();
  if (!t || !isZhText(t)) return;
  const cur = loadLib();
  const hit = cur.find(x => x.text === t && !(x.zh && isZhText(x.zh)));
  if (hit) { hit.zh = t; saveLib(cur); }
  const rows = document.getElementById('libList').querySelectorAll('.lib-text');
  if (rows[idx] && rows[idx].textContent === t) rows[idx].textContent = t;
}
