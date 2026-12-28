/* Local semantic search for the ChemDraw manual (lazy-loaded, no API calls). */
(() => {
  'use strict';

  const API = window.CD_AI_SEARCH = window.CD_AI_SEARCH || {};
  const UI = {
    zh: {
      introTitle: '用一句话描述你的需求',
      introDesc: 'AI 会在本机理解你的问题，并从全书中推荐最相关的章节。',
      sizeNote: '首次启用需下载约 45 MB（小模型 + 推理运行库），之后打开会直接读取本地缓存。',
      privacyNote: '模型只在当前浏览器本地运行，搜索内容不会上传。',
      enable: '启用 AI 推荐（约 45 MB）',
      checkingTitle: '正在检查本地缓存…',
      loadingTitle: '正在加载中文模型',
      loadingTip: '仅首次需要下载，完成后会自动开始推荐。',
      loadingCachedTitle: '正在从本地缓存加载模型',
      loadingCachedTip: '模型已保存在当前浏览器中，无需重新下载。',
      cachedNote: '模型已缓存，下次打开无需重新下载。',
      finalizing: '模型已下载，正在初始化…',
      initializing: '正在连接模型资源…',
      preparing: '模型已就绪，正在读取索引…',
      readyLabel: '本地 AI 已就绪',
      examplesTitle: '试试这样问：',
      emptyTitle: '没有找到足够相关的内容',
      emptyDesc: '换一种说法试试，例如：',
      errorTitle: '增强检索暂时不可用',
      errorDesc: '已切回关键词搜索；稍后可以在 AI 推荐里重试。',
      retry: '重试',
      countAI: n => `增强检索 ${n} 个章节`,
      countReady: '本地 AI · 输入你的需求',
      countEmpty: '增强检索',
      countLoading: '正在加载本地模型',
      examples: ['把双键改成虚线', '怎么给原子编号', '整理结构', '画椅式环己烷']
    },
    en: {
      introTitle: 'Describe what you need',
      introDesc: 'AI understands your question on this device and recommends the most relevant sections.',
      sizeNote: 'First use downloads about 43 MB (small model + inference runtime); later visits load from the browser cache without downloading again.',
      privacyNote: 'The model runs only in this browser. Your search text is never uploaded.',
      enable: 'Enable AI suggestions (about 43 MB)',
      checkingTitle: 'Checking the local cache…',
      loadingTitle: 'Loading the English model',
      loadingTip: 'This download is needed only once. Suggestions start automatically when ready.',
      loadingCachedTitle: 'Loading the model from local cache',
      loadingCachedTip: 'The model is already saved in this browser. No download needed.',
      cachedNote: 'Model cached — future visits will not download it again.',
      finalizing: 'Model downloaded, initializing…',
      initializing: 'Connecting to model resources…',
      preparing: 'Model ready, loading the search index…',
      readyLabel: 'Local AI ready',
      examplesTitle: 'Try asking:',
      emptyTitle: 'No closely related sections found',
      emptyDesc: 'Try rephrasing, for example:',
      errorTitle: 'Enhanced search is unavailable',
      errorDesc: 'Switched back to keyword search. You can retry from the AI tab later.',
      retry: 'Retry',
      countAI: n => `Enhanced search · ${n} sections`,
      countReady: 'Local AI · describe your task',
      countEmpty: 'Enhanced search',
      countLoading: 'Loading local model',
      examples: ['change a double bond to dashed', 'number the atoms', 'clean up a structure', 'draw a cyclohexane chair']
    }
  };

  let cfg = null;
  let ui = null;
  let hooks = null;
  let state = 'idle'; // idle | loading | ready | error
  let extractor = null;
  let index = null;
  let lastQuery = '';
  let reqSeq = 0;
  let progress = { loaded: 0, total: 0, byFile: {}, percent: 0 };
  let loadStarted = false;
  let modelCached = false;
  let cacheChecked = false;

  function esc(value) {
    if (hooks && hooks.escapeHtml) return hooks.escapeHtml(value);
    return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function setCount(text) {
    if (hooks && hooks.setCount) hooks.setCount(text);
  }

  function resetProgress() {
    progress = { loaded: 0, total: 0, byFile: {}, percent: 0 };
  }

  function handleProgress(p) {
    if (!p) return;
    const file = p.file || '__model__';
    if (p.status === 'initiate') {
      if (!progress.byFile[file]) progress.byFile[file] = { loaded: 0, total: 0 };
    } else if (p.status === 'progress') {
      const f = progress.byFile[file] || (progress.byFile[file] = { loaded: 0, total: 0 });
      if (typeof p.total === 'number' && p.total > 0) f.total = p.total;
      if (typeof p.loaded === 'number') f.loaded = Math.min(p.loaded, f.total || p.loaded);
    } else if (p.status === 'done') {
      const f = progress.byFile[file];
      if (f) f.loaded = f.total || f.loaded;
    }
    let loaded = 0;
    let total = 0;
    Object.values(progress.byFile).forEach(f => {
      loaded += f.loaded || 0;
      total += f.total || 0;
    });
    progress.loaded = loaded;
    progress.total = total;
    progress.percent = total > 0 ? Math.max(0, Math.min(100, Math.round(loaded / total * 100))) : 0;
    if (state === 'loading' && !modelCached) updateLoadingUI();
  }

  function progressText() {
    if (progress.total > 0 && progress.percent >= 100) return ui.finalizing;
    if (progress.total > 0) {
      const loadedMb = (progress.loaded / 1048576).toFixed(1);
      const totalMb = (progress.total / 1048576).toFixed(1);
      return `${ui.initializing.replace('…', '')} ${loadedMb} / ${totalMb} MB`;
    }
    return ui.initializing;
  }

  function updateLoadingUI() {
    if (!hooks) return;
    const textEl = hooks.results.querySelector('#aiProgressText');
    const barEl = hooks.results.querySelector('#aiProgressBar');
    if (textEl) textEl.textContent = progressText();
    if (barEl) barEl.style.width = `${progress.percent}%`;
    const pctEl = hooks.results.querySelector('#aiProgressPct');
    if (pctEl) pctEl.textContent = progress.total > 0 ? `${progress.percent}%` : '';
  }

  function showIntro() {
    setCount(ui.countEmpty);
    const examples = ui.examples.map((e, i) => `<button type="button" class="ai-chip" data-example="${i}">${esc(e)}</button>`).join('');
    hooks.results.innerHTML = `<div class="ai-card ai-intro">
      <div class="ai-card-icon" aria-hidden="true">✦</div>
      <h3>${esc(ui.introTitle)}</h3>
      <p>${esc(ui.introDesc)}</p>
      <ul class="ai-notes">
        <li>${esc(ui.sizeNote)}</li>
        <li>${esc(ui.privacyNote)}</li>
      </ul>
      <button type="button" class="ai-enable-btn" id="aiEnableBtn">${esc(ui.enable)}</button>
      <div class="ai-example-wrap">
        <span>${esc(ui.examplesTitle)}</span>
        <div class="ai-chips">${examples}</div>
      </div>
    </div>`;
    wireExamples();
    const btn = hooks.results.querySelector('#aiEnableBtn');
    if (btn) btn.addEventListener('click', () => startLoad());
  }

  function showLoading() {
    setCount(ui.countLoading);
    if (modelCached) {
      hooks.results.innerHTML = `<div class="ai-card ai-loading">
        <div class="ai-spinner" aria-hidden="true"></div>
        <h3>${esc(ui.loadingCachedTitle)}</h3>
        <p>${esc(ui.loadingCachedTip)}</p>
      </div>`;
      return;
    }
    hooks.results.innerHTML = `<div class="ai-card ai-loading">
      <div class="ai-spinner" aria-hidden="true"></div>
      <h3>${esc(ui.loadingTitle)}</h3>
      <p id="aiProgressText">${esc(progressText())}</p>
      <div class="ai-progress"><span id="aiProgressBar" style="width:${progress.percent}%"></span></div>
      <div class="ai-progress-meta"><span id="aiProgressPct">${progress.total > 0 ? progress.percent + '%' : ''}</span></div>
      <p class="ai-hint">${esc(ui.loadingTip)}</p>
    </div>`;
    updateLoadingUI();
  }

  function showError() {
    setCount(ui.countEmpty);
    hooks.results.innerHTML = `<div class="ai-card ai-error">
      <div class="ai-card-icon" aria-hidden="true">!</div>
      <h3>${esc(ui.errorTitle)}</h3>
      <p>${esc(ui.errorDesc)}</p>
      <button type="button" class="ai-enable-btn" id="aiRetryBtn">${esc(ui.retry)}</button>
    </div>`;
    const btn = hooks.results.querySelector('#aiRetryBtn');
    if (btn) btn.addEventListener('click', () => startLoad());
  }

  function chipHtml() {
    return ui.examples.map((e, i) => `<button type="button" class="ai-chip" data-example="${i}">${esc(e)}</button>`).join('');
  }

  function showExamples() {
    setCount(ui.countReady);
    hooks.results.innerHTML = `<div class="ai-card ai-ready">
      <div class="ai-ready-line"><span class="ai-dot" aria-hidden="true"></span>${esc(ui.readyLabel)}</div>
      <p class="ai-example-title">${esc(ui.examplesTitle)}</p>
      <div class="ai-chips">${chipHtml()}</div>
      ${modelCached ? `<p class="ai-cache-note">${esc(ui.cachedNote)}</p>` : ''}
    </div>`;
    wireExamples();
  }

  function showEmpty(query) {
    setCount(ui.countAI(0));
    hooks.results.innerHTML = `<div class="ai-card ai-ready">
      <h3>${esc(ui.emptyTitle)}</h3>
      <p>${esc(ui.emptyDesc)}</p>
      <div class="ai-chips">${chipHtml()}</div>
    </div>`;
    wireExamples();
  }

  function wireExamples() {
    hooks.results.querySelectorAll('.ai-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const text = ui.examples[Number(btn.dataset.example)] || '';
        if (hooks.input) hooks.input.value = text;
        if (state === 'idle' || state === 'error') {
          lastQuery = text;
          startLoad();
        } else if (state === 'ready') {
          API.render(text);
        }
      });
    });
  }

  function prepareIndex(raw) {
    if (!raw || !Array.isArray(raw.docs) || !Array.isArray(raw.chunks)) {
      throw new Error('Invalid search index');
    }
    const chunks = raw.chunks.map(c => {
      const bin = atob(c.v);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { d: c.d, s: c.s, q: new Int8Array(bytes.buffer) };
    });
    return { docs: raw.docs, chunks, dim: raw.dim || cfg.dim };
  }

  async function isModelCached() {
    try {
      if (typeof caches === 'undefined') return false;
      const cache = await caches.open('transformers-cache');
      const base = cfg.remoteHost + cfg.remotePathTemplate.replaceAll('{model}', cfg.model);
      for (const file of ['onnx/model_quantized.onnx', 'onnx/model_q8.onnx']) {
        if (await cache.match(base + file)) return true;
      }
    } catch (e) {}
    return false;
  }

  async function loadResources() {
    const modPromise = import(cfg.loaderUrl);
    const indexPromise = fetch(cfg.indexUrl, { cache: 'force-cache' }).then(res => {
      if (!res.ok) throw new Error(`Index HTTP ${res.status}`);
      return res.json();
    });
    const [mod, rawIndex] = await Promise.all([modPromise, indexPromise]);

    mod.env.allowRemoteModels = true;
    mod.env.allowLocalModels = false;
    mod.env.remoteHost = cfg.remoteHost;
    mod.env.remotePathTemplate = cfg.remotePathTemplate;
    mod.env.useBrowserCache = true;
    try {
      if (cfg.wasmPaths && mod.env.backends && mod.env.backends.onnx && mod.env.backends.onnx.wasm) {
        mod.env.backends.onnx.wasm.wasmPaths = cfg.wasmPaths;
      }
    } catch (e) {}

    const pipe = await mod.pipeline('feature-extraction', cfg.model, {
      dtype: 'q8',
      progress_callback: handleProgress
    });
    return { pipe, index: prepareIndex(rawIndex) };
  }

  async function startLoad(knownCached) {
    if (state === 'loading') return;
    state = 'loading';
    resetProgress();
    modelCached = knownCached === true;
    cacheChecked = true;
    showLoading();
    try {
      if (knownCached !== true) {
        const cached = await isModelCached();
        if (cached !== modelCached) {
          modelCached = cached;
          if (!hooks.isActive || hooks.isActive()) showLoading();
        }
      }
      const { pipe, index: idx } = await loadResources();
      extractor = pipe;
      index = idx;
      state = 'ready';
      modelCached = true;
      if (!hooks.isActive || hooks.isActive()) API.render(lastQuery);
    } catch (err) {
      console.warn('[CD AI search] failed:', err);
      state = 'error';
      if (hooks && hooks.isActive && !hooks.isActive()) return;
      if (hooks && hooks.fallback) {
        hooks.fallback(lastQuery);
      } else {
        showError();
      }
    }
  }

  async function runSearch(query) {
    if (!query || state !== 'ready' || !extractor || !index) return;
    const seq = ++reqSeq;
    let out;
    try {
      out = await extractor([(cfg.queryPrefix || '') + query], {
        pooling: cfg.pooling,
        normalize: true
      });
    } catch (err) {
      console.warn('[CD AI search] query failed:', err);
      state = 'error';
      if (hooks.fallback) hooks.fallback(query);
      return;
    }
    if (seq !== reqSeq || (hooks.isActive && !hooks.isActive())) return;

    const qv = out.data;
    const best = new Map();
    const dim = index.dim;
    for (let ci = 0; ci < index.chunks.length; ci++) {
      const c = index.chunks[ci];
      const q = c.q;
      let dot = 0;
      for (let k = 0; k < dim; k++) dot += q[k] * qv[k];
      const score = dot * c.s;
      if (!best.has(c.d) || score > best.get(c.d)) best.set(c.d, score);
    }
    const minScore = cfg.minScore || 0.32;
    const ranked = [...best.entries()]
      .map(([d, score]) => ({ d, score }))
      .filter(x => x.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
    if (!ranked.length) {
      showEmpty(query);
      return;
    }

    setCount(ui.countAI(ranked.length));
    hooks.results.innerHTML = ranked.map((r, i) => {
      const doc = index.docs[r.d];
      return `<button class="search-result${i === 0 ? ' selected' : ''}" type="button" data-ai-idx="${i}">
        <div class="sr-top"><span class="sr-title">${esc(doc.h)}</span><span class="sr-page">${esc(doc.pt)}</span></div>
        <div class="sr-snippet">${esc(doc.x)}</div>
      </button>`;
    }).join('');
    hooks.results.querySelectorAll('.search-result').forEach(btn => {
      btn.addEventListener('click', () => {
        const doc = index.docs[ranked[Number(btn.dataset.aiIdx)].d];
        if (hooks.go) hooks.go(doc.p, doc.a || '');
      });
    });
  }

  API.configure = function (opts) { hooks = opts; };
  API.render = function (query) {
    if (!hooks) return;
    lastQuery = (query || '').trim();
    if (!cfg) {
      cfg = window.CD_AI_CONFIG || null;
      if (!cfg) return;
      ui = UI[cfg.lang] || UI.zh;
    }
    if (state === 'idle') {
      if (cacheChecked) {
        showIntro();
        return;
      }
      cacheChecked = true;
      setCount(ui.countEmpty);
      hooks.results.innerHTML = `<div class="ai-card ai-loading">
        <div class="ai-spinner" aria-hidden="true"></div>
        <h3>${esc(ui.checkingTitle)}</h3>
      </div>`;
      isModelCached().then(cached => {
        if (state !== 'idle') return;
        modelCached = cached;
        if (cached) {
          startLoad(true);
        } else if (!hooks.isActive || hooks.isActive()) {
          showIntro();
        }
      });
    }
    else if (state === 'loading') showLoading();
    else if (state === 'error') showError();
    else if (state === 'ready') {
      if (!lastQuery) showExamples();
      else runSearch(lastQuery);
    }
  };
})();