(function (global) {
  'use strict';

  /* =========================================================
     纯函数区：搜索、匹配、高亮（浏览器与 Node 测试共用）
     ========================================================= */
  const MATH_TOKEN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$)/g;

  const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));

  function normalize(value) {
    return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function tokenize(query) {
    const q = normalize(query);
    return q ? q.split(' ').filter(Boolean) : [];
  }

  function questionHaystack(q) {
    const tags = Array.isArray(q.tags) ? q.tags.join(' ') : (q.tags || '');
    return normalize([
      q.title, q.category, q.difficulty, tags,
      q.question, q.introduction, q.solution
    ].join(' '));
  }

  function matchesQuery(q, terms) {
    if (!terms || !terms.length) return true;
    const hay = questionHaystack(q);
    return terms.every(term => hay.includes(term));
  }

  function whereMatched(q, terms) {
    const flags = { title: false, tags: false, question: false, introduction: false, solution: false };
    if (!terms || !terms.length) return flags;
    const fields = {
      title: q.title,
      tags: Array.isArray(q.tags) ? q.tags.join(' ') : (q.tags || ''),
      question: q.question,
      introduction: q.introduction,
      solution: q.solution
    };
    Object.keys(flags).forEach(key => {
      const text = normalize(fields[key]);
      flags[key] = terms.some(term => text.includes(term));
    });
    return flags;
  }

  function filterQuestions(list, options = {}) {
    const terms = Array.isArray(options.terms) ? options.terms : tokenize(options.query || '');
    const category = options.category || '全部';
    const result = [];
    (list || []).forEach((question, index) => {
      const cat = question.category || '未分类';
      if (category !== '全部' && cat !== category) return;
      if (!matchesQuery(question, terms)) return;
      result.push({ question, index, terms, match: whereMatched(question, terms) });
    });
    return result;
  }

  function highlightPlain(text, terms) {
    const str = String(text ?? '');
    const list = (terms || []).map(t => String(t).toLowerCase()).filter(Boolean);
    const newlines = s => escapeHTML(s).replace(/\n/g, '<br>');
    if (!list.length) return newlines(str);

    const lower = str.toLowerCase();
    const ranges = [];
    list.forEach(term => {
      let from = 0;
      let idx;
      while ((idx = lower.indexOf(term, from)) !== -1) {
        ranges.push([idx, idx + term.length]);
        from = idx + term.length;
      }
    });
    if (!ranges.length) return newlines(str);

    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    ranges.forEach(range => {
      const last = merged[merged.length - 1];
      if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
      else merged.push([range[0], range[1]]);
    });

    let out = '';
    let cursor = 0;
    merged.forEach(([start, end]) => {
      out += newlines(str.slice(cursor, start));
      out += '<mark>' + newlines(str.slice(start, end)) + '</mark>';
      cursor = end;
    });
    out += newlines(str.slice(cursor));
    return out;
  }

  function renderRichText(value, terms) {
    const source = String(value ?? '');
    const parts = source.split(MATH_TOKEN_RE);
    return parts.map((part, i) => {
      // split() 带捕获组：奇数位是公式片段，不参与高亮，避免破坏 LaTeX
      if (i % 2 === 1) return escapeHTML(part);
      return part.split('**').map((chunk, j) => {
        const html = highlightPlain(chunk, terms);
        return j % 2 === 1 ? `<strong>${html}</strong>` : html;
      }).join('');
    }).join('');
  }

  const core = {
    escapeHTML, normalize, tokenize, matchesQuery, whereMatched,
    filterQuestions, highlightPlain, renderRichText
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  global.MayMathCore = core;

  if (typeof document === 'undefined') return; // Node 测试环境不执行 DOM 逻辑

  /* =========================================================
     DOM 逻辑
     ========================================================= */
  const questions = Array.isArray(global.MATH_QUESTIONS) ? global.MATH_QUESTIONS : [];
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const list = $('#question-list');
  const filters = $('#category-filters');
  const searchInput = $('#search-input');
  const searchClear = $('#search-clear');
  const countLabel = $('#count-label');
  const visibleCount = $('#visible-count');
  const emptyState = $('#empty-state');
  const emptyTitle = $('.empty-title', emptyState);
  const emptyDesc = $('.empty-desc', emptyState);
  const emptyReset = $('#empty-reset');
  const toast = $('#toast');
  const topbar = $('#topbar');
  const progressBar = $('#reading-progress-bar');
  const starToggle = $('#star-toggle');
  const toTop = $('#to-top');
  const toTopProgress = $('#to-top-progress');

  const state = {
    category: '全部',
    query: '',
    terms: [],
    openSolutions: new Set(),
    stars: true
  };

  let toastTimer;
  let searchTimer;
  let composing = false;
  let lastShower = 0;

  const prefersReducedMotion = () =>
    !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ---------- 图标 ---------- */
  const STAR_PATH = 'M12 0C13.25 8.4 15.6 10.75 24 12C15.6 13.25 13.25 15.6 12 24C10.75 15.6 8.4 13.25 0 12C8.4 10.75 10.75 8.4 12 0Z';
  const ICONS = {
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="9" width="11" height="11" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    word: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M14 3.5V8h4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8.5 12.5h7M8.5 16h5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.4 4.4L19 7.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    star: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${STAR_PATH}" fill="currentColor"/></svg>`
  };

  /* ---------- 数学公式渲染（KaTeX） ---------- */
  function renderMathIn(root) {
    if (!global.katex || !root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('.katex, .katex-display, pre, code, script, style, textarea')) {
          return NodeFilter.FILTER_REJECT;
        }
        return /[$\\]/.test(node.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    nodes.forEach(node => {
      const text = node.nodeValue;
      MATH_TOKEN_RE.lastIndex = 0;
      const parts = text.split(MATH_TOKEN_RE);
      if (parts.length === 1) return;

      const fragment = document.createDocumentFragment();
      parts.forEach((part, i) => {
        if (!part) return;
        if (i % 2 === 0) {
          fragment.appendChild(document.createTextNode(part));
          return;
        }
        let tex = part;
        let display = false;
        if (part.startsWith('$$')) { tex = part.slice(2, -2); display = true; }
        else if (part.startsWith('\\[')) { tex = part.slice(2, -2); display = true; }
        else if (part.startsWith('\\(')) { tex = part.slice(2, -2); }
        else if (part.startsWith('$')) { tex = part.slice(1, -1); }

        try {
          const html = global.katex.renderToString(tex.trim(), {
            displayMode: display,
            throwOnError: false,
            strict: 'ignore',
            trust: false
          });
          const holder = document.createElement('span');
          holder.innerHTML = html;
          while (holder.firstChild) fragment.appendChild(holder.firstChild);
        } catch (error) {
          fragment.appendChild(document.createTextNode(part));
        }
      });
      if (node.parentNode) node.parentNode.replaceChild(fragment, node);
    });
  }

  function renderAllMath() {
    $$('.math-content').forEach(renderMathIn);
  }

  const KATEX_FALLBACKS = [
    { css: 'https://unpkg.com/katex@0.16.11/dist/katex.min.css', js: 'https://unpkg.com/katex@0.16.11/dist/katex.min.js' },
    { css: 'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.11/katex.min.css', js: 'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.11/katex.min.js' }
  ];

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('script-load-failed'));
      document.head.appendChild(script);
    });
  }

  async function ensureKatex() {
    if (global.katex) return true;
    for (const item of KATEX_FALLBACKS) {
      try {
        if (!document.querySelector(`link[data-katex-fallback="${item.js}"]`)) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = item.css;
          link.dataset.katexFallback = item.js;
          document.head.appendChild(link);
        }
        await loadScript(item.js);
        if (global.katex) {
          renderAllMath();
          return true;
        }
      } catch (error) { /* 尝试下一个备用源 */ }
    }
    return false;
  }

  /* ---------- 卡片模板 ---------- */
  function copyButtons(q, part) {
    const id = escapeHTML(q.id);
    const isQuestion = part === 'question';
    return `
      <div class="copy-actions" aria-label="${isQuestion ? '复制题目' : '复制解析'}">
        <button class="copy-button is-primary" type="button" data-copy="latex" data-part="${part}" data-id="${id}">${ICONS.copy}<span>复制 LaTeX</span></button>
        <button class="copy-button" type="button" data-copy="word" data-part="${part}" data-id="${id}">${ICONS.word}<span>复制到 Word</span></button>
      </div>`;
  }

  function questionCard(q, entry, position) {
    const terms = entry.terms || [];
    const match = entry.match || {};
    const id = escapeHTML(q.id);
    const panelId = `solution-${id}`;
    const tags = (Array.isArray(q.tags) ? q.tags : [])
      .map(tag => `<span class="topic-tag">${highlightPlain(tag, terms)}</span>`).join('');
    const autoOpen = terms.length > 0 && match.solution &&
      !match.title && !match.tags && !match.question && !match.introduction;
    const isOpen = state.openSolutions.has(q.id) || autoOpen;
    const matchHint = terms.length > 0 && match.solution
      ? '<span class="match-hint">解析中有匹配</span>' : '';
    const category = q.category || '未分类';
    const number = String((entry.index ?? position) + 1).padStart(2, '0');

    return `
      <article class="question-card" id="${id}" data-id="${id}" style="--card-index:${Math.min(position, 8)};--card-delay:${Math.min(position, 8) * 65}ms">
        <span class="card-corner card-corner-tl" aria-hidden="true"></span>
        <span class="card-corner card-corner-br" aria-hidden="true"></span>
        <div class="card-topline">
          <div class="card-label">
            <span class="card-number">${number}</span>
            <span class="label-divider" aria-hidden="true"></span>
            <span>${escapeHTML(category)}</span>
          </div>
          <span class="difficulty">${escapeHTML(q.difficulty || '未标注难度')}</span>
        </div>
        <h3 class="question-title">${highlightPlain(q.title || '未命名题目', terms)}</h3>
        <div class="topic-tags">${tags}</div>
        <div class="question-content math-content">${renderRichText(q.question || '', terms)}</div>
        ${copyButtons(q, 'question')}
        <section class="introduction">
          <h4 class="subsection-title">介绍</h4>
          <p class="introduction-text math-content">${renderRichText(q.introduction || '这道题的介绍还没有填写。', terms)}</p>
        </section>
        <div class="solution${isOpen ? ' is-open' : ''}">
          <button class="solution-toggle" type="button" data-solution-toggle aria-expanded="${isOpen}" aria-controls="${panelId}">
            <span class="summary-left">
              <span class="summary-icon" aria-hidden="true">${ICONS.star}</span>
              <span class="summary-text">解析</span>
              ${matchHint}
            </span>
            <span class="summary-toggle" aria-hidden="true">${ICONS.plus}</span>
          </button>
          <div class="solution-panel" id="${panelId}">
            <div class="solution-panel-inner">
              <div class="solution-content math-content">${renderRichText(q.solution || '这道题的解析还没有填写。', terms)}</div>
              ${copyButtons(q, 'solution')}
            </div>
          </div>
        </div>
      </article>`;
  }

  /* ---------- 筛选与渲染 ---------- */
  function getCategories() {
    return ['全部', ...new Set(questions.map(q => q.category || '未分类'))];
  }

  function renderFilters() {
    const counts = new Map();
    questions.forEach(q => {
      const cat = q.category || '未分类';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    });
    const categories = getCategories();
    filters.innerHTML = categories.map(category => {
      const active = category === state.category;
      const count = category === '全部' ? questions.length : (counts.get(category) || 0);
      return `<button type="button" class="filter-chip${active ? ' is-active' : ''}" data-category="${escapeHTML(category)}" aria-pressed="${active}">${escapeHTML(category)}<span class="chip-count">${count}</span></button>`;
    }).join('');
  }

  function renderQuestions() {
    const entries = core.filterQuestions(questions, {
      terms: state.terms,
      category: state.category
    });
    const hasQuery = state.terms.length > 0;

    list.innerHTML = entries.map((entry, position) => questionCard(entry.question, entry, position)).join('');
    visibleCount.textContent = String(entries.length);
    countLabel.textContent = hasQuery ? '找到' : '共';

    if (!questions.length) {
      emptyState.hidden = false;
      list.hidden = true;
      emptyTitle.textContent = '题库里还没有题目';
      emptyDesc.textContent = '第一道题正在路上，敬请期待。';
      emptyReset.hidden = true;
    } else {
      emptyState.hidden = entries.length !== 0;
      list.hidden = entries.length === 0;
      emptyTitle.textContent = '暂时没有找到这道题';
      emptyDesc.textContent = '换一个关键词，或者清空搜索再看看。';
      emptyReset.hidden = false;
    }

    if (entries.length) {
      $$('.math-content', list).forEach(renderMathIn);
      observeCards();
    }
    updateSearchClear();
  }

  function updateSearchClear() {
    searchClear.hidden = !(searchInput.value && searchInput.value.length);
  }

  /* ---------- 搜索 ---------- */
  function applySearch(value) {
    state.query = value;
    state.terms = core.tokenize(value);
    renderQuestions();
    syncUrl();
  }

  function scheduleSearch(delay) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => applySearch(searchInput.value), delay);
  }

  function clearSearch() {
    searchInput.value = '';
    applySearch('');
    try { searchInput.focus({ preventScroll: true }); } catch (error) { searchInput.focus(); }
  }

  function syncUrl() {
    try {
      const url = new URL(global.location.href);
      const q = state.query.trim();
      if (q) url.searchParams.set('q', q); else url.searchParams.delete('q');
      global.history.replaceState(null, '', url.toString());
    } catch (error) { /* file:// 下部分浏览器会限制，忽略即可 */ }
  }

  searchInput.addEventListener('compositionstart', () => { composing = true; });
  searchInput.addEventListener('compositionend', () => {
    composing = false;
    scheduleSearch(0);
  });
  searchInput.addEventListener('input', () => {
    updateSearchClear();
    if (composing) return;
    scheduleSearch(100);
  });
  searchInput.addEventListener('search', () => scheduleSearch(0));
  searchClear.addEventListener('click', event => {
    event.preventDefault();
    clearSearch();
  });
  emptyReset.addEventListener('click', clearSearch);

  /* ---------- 点击事件委托 ---------- */
  document.addEventListener('click', async event => {
    const solutionToggle = event.target.closest('[data-solution-toggle]');
    if (solutionToggle) {
      const card = solutionToggle.closest('.question-card');
      const solution = solutionToggle.closest('.solution');
      if (!card || !solution) return;
      const isOpen = !solution.classList.contains('is-open');
      solution.classList.toggle('is-open', isOpen);
      solutionToggle.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) state.openSolutions.add(card.dataset.id);
      else state.openSolutions.delete(card.dataset.id);
      return;
    }

    const filterButton = event.target.closest('[data-category]');
    if (filterButton) {
      state.category = filterButton.dataset.category;
      renderFilters();
      renderQuestions();
      return;
    }

    const copyButton = event.target.closest('[data-copy]');
    if (!copyButton) return;
    const question = questions.find(item => item.id === copyButton.dataset.id);
    if (!question) return;
    const part = copyButton.dataset.part;
    const source = question[part] || '';
    const originalLabel = copyButton.innerHTML;
    copyButton.disabled = true;
    try {
      if (copyButton.dataset.copy === 'latex') {
        await copyText(source);
        showToast(part === 'question' ? '题目 LaTeX 已复制' : '解析 LaTeX 已复制');
      } else {
        await writeClipboard({ html: toWordHTML(source), plain: source });
        showToast('已复制为可编辑公式，可粘贴到 Word');
      }
      copyButton.classList.add('copied');
      copyButton.innerHTML = `${ICONS.check}<span>已复制</span>`;
      setTimeout(() => {
        copyButton.innerHTML = originalLabel;
        copyButton.classList.remove('copied');
        copyButton.disabled = false;
      }, 1500);
    } catch (error) {
      copyButton.disabled = false;
      showToast(copyButton.dataset.copy === 'word'
        ? '复制失败：请使用 HTTPS 或 localhost 打开网页'
        : '复制失败：请检查浏览器剪贴板权限');
    }
  });

  /* ---------- 复制功能 ---------- */
  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2300);
  }

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('copy-failed');
  }

  async function writeClipboard(items) {
    if (navigator.clipboard && global.ClipboardItem) {
      const clipboardItem = new ClipboardItem({
        'text/html': new Blob([items.html], { type: 'text/html' }),
        'text/plain': new Blob([items.plain], { type: 'text/plain' })
      });
      await navigator.clipboard.write([clipboardItem]);
      return;
    }
    throw new Error('clipboard-unavailable');
  }

  function mathMLFor(tex, displayMode) {
    if (!global.katex) {
      return `<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>${escapeHTML(tex)}</mtext></math>`;
    }
    const rendered = global.katex.renderToString(tex, {
      output: 'mathml', displayMode, throwOnError: false, strict: 'ignore'
    });
    const doc = new DOMParser().parseFromString(rendered, 'text/html');
    const math = doc.querySelector('math');
    return math ? math.outerHTML : `<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>${escapeHTML(tex)}</mtext></math>`;
  }

  function toWordHTML(source) {
    const tokenPattern = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^\n$]+?)\$/g;
    let cursor = 0;
    let body = '';
    let match;
    while ((match = tokenPattern.exec(source)) !== null) {
      body += escapeHTML(source.slice(cursor, match.index)).replace(/\n/g, '<br>');
      const display = match[1] !== undefined || match[2] !== undefined;
      const tex = match[1] ?? match[2] ?? match[3] ?? match[4];
      body += display
        ? `<p class="math-block">${mathMLFor(tex.trim(), true)}</p>`
        : mathMLFor(tex.trim(), false);
      cursor = tokenPattern.lastIndex;
    }
    body += escapeHTML(source.slice(cursor)).replace(/\n/g, '<br>');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`;
  }

  /* ---------- 键盘快捷键 ---------- */
  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    const active = document.activeElement;
    const typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);

    if ((event.metaKey || event.ctrlKey) && key === 'k') {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    if (key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    if (event.key === 'Escape' && active === searchInput) {
      if (searchInput.value) clearSearch();
      else searchInput.blur();
    }
  });

  /* ---------- 金色四角星飘落 ---------- */
  const STAR_KEY = 'may-math-stars-enabled';

  function readStarPreference() {
    try {
      const saved = global.localStorage.getItem(STAR_KEY);
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch (error) { /* 无痕模式等场景忽略 */ }
    return !prefersReducedMotion();
  }

  function starMarkup() {
    return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${STAR_PATH}" fill="#f5c22e"/><path d="${STAR_PATH}" fill="#fff3b0" opacity=".85" transform="translate(12 12) scale(.46) translate(-12 -12)"/></svg>`;
  }

  function spawnStarShower(count) {
    if (!state.stars) return;
    const small = global.innerWidth < 600;
    const total = count || (small ? 9 : 16);
    const now = Date.now();
    for (let i = 0; i < total; i++) {
      const star = document.createElement('span');
      star.className = 'falling-star';
      const size = small ? 16 + Math.random() * 18 : 18 + Math.random() * 24;
      star.style.left = (3 + Math.random() * 94).toFixed(2) + 'vw';
      star.style.width = size.toFixed(1) + 'px';
      star.style.height = size.toFixed(1) + 'px';
      star.style.setProperty('--fall-duration', (2.8 + Math.random() * 2.4).toFixed(2) + 's');
      star.style.setProperty('--fall-delay', (Math.random() * 0.55).toFixed(2) + 's');
      star.style.setProperty('--fall-drift', (Math.random() * 160 - 80).toFixed(0) + 'px');
      star.style.setProperty('--fall-spin', ((Math.random() > 0.5 ? 1 : -1) * (180 + Math.random() * 300)).toFixed(0) + 'deg');
      star.style.setProperty('--fall-scale', (0.85 + Math.random() * 0.45).toFixed(2));
      star.style.setProperty('--twinkle-delay', (Math.random() * 0.8).toFixed(2) + 's');
      star.dataset.born = String(now);
      star.innerHTML = starMarkup();
      document.body.appendChild(star);
      const cleanup = () => star.remove();
      star.addEventListener('animationend', event => {
        if (event.target === star) cleanup();
      });
      setTimeout(cleanup, 7000);
    }
  }

  function syncStarToggle() {
    starToggle.setAttribute('aria-pressed', String(state.stars));
    starToggle.title = state.stars ? '点击关闭飘星效果' : '点击开启飘星效果';
  }

  function setStars(on, persist) {
    state.stars = on;
    syncStarToggle();
    if (persist) {
      try { global.localStorage.setItem(STAR_KEY, on ? '1' : '0'); } catch (error) { /* 忽略 */ }
    }
    if (!on) {
      $$('.falling-star').forEach(star => star.remove());
    }
  }

  starToggle.addEventListener('click', () => {
    setStars(!state.stars, true);
    if (state.stars) {
      spawnStarShower(global.innerWidth < 600 ? 8 : 14);
      showToast('星光效果已开启');
    } else {
      showToast('星光效果已关闭');
    }
  });

  document.addEventListener('pointerdown', event => {
    if (!state.stars || event.button > 0) return;
    if (event.target.closest('button, a, input, textarea, select, label, summary, [data-no-stars]')) return;
    const now = Date.now();
    if (now - lastShower < 360) return;
    lastShower = now;
    spawnStarShower();
  }, { passive: true });

  /* ---------- 滚动效果：进度条 / 顶栏 / 回到顶部 ---------- */
  const CIRCUMFERENCE = 2 * Math.PI * 21;
  let scrollTicking = false;

  function updateScrollUI() {
    const doc = document.documentElement;
    const max = doc.scrollHeight - global.innerHeight;
    const y = global.scrollY || doc.scrollTop || 0;
    const progress = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
    progressBar.style.transform = `scaleX(${progress.toFixed(4)})`;
    topbar.classList.toggle('is-scrolled', y > 8);
    toTop.classList.toggle('is-visible', y > 480);
    toTopProgress.style.strokeDashoffset = String((CIRCUMFERENCE * (1 - progress)).toFixed(2));
  }

  function requestScrollUpdate() {
    if (scrollTicking) return;
    scrollTicking = true;
    global.requestAnimationFrame(() => {
      scrollTicking = false;
      updateScrollUI();
    });
  }

  global.addEventListener('scroll', requestScrollUpdate, { passive: true });
  global.addEventListener('resize', requestScrollUpdate);
  toTop.addEventListener('click', () => {
    global.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  });

  /* ---------- 滚动显现 ---------- */
  let cardObserver = null;

  function observeCards() {
    if (!('IntersectionObserver' in global) || prefersReducedMotion()) return;
    if (cardObserver) cardObserver.disconnect();
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.06, rootMargin: '0px 0px -4% 0px' });
    cardObserver = observer;

    $$('.question-card', list).forEach(card => {
      const rect = card.getBoundingClientRect();
      if (rect.top > global.innerHeight * 0.98) {
        card.classList.add('card-pending');
        observer.observe(card);
      }
    });
  }

  function initReveal() {
    if (!('IntersectionObserver' in global) || prefersReducedMotion()) return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.05, rootMargin: '0px 0px -6% 0px' });

    $$('.reveal').forEach(element => {
      const rect = element.getBoundingClientRect();
      if (rect.top > global.innerHeight * 0.94) {
        element.classList.add('will-reveal');
        observer.observe(element);
      }
    });
  }

  /* ---------- 初始化 ---------- */
  function init() {
    try {
      const params = new URLSearchParams(global.location.search);
      const initialQuery = params.get('q');
      if (initialQuery) {
        state.query = initialQuery;
        searchInput.value = initialQuery;
      }
    } catch (error) { /* 忽略 */ }
    state.terms = core.tokenize(state.query);

    state.stars = readStarPreference();
    syncStarToggle();

    renderFilters();
    renderQuestions();
    initReveal();
    updateScrollUI();

    if (!global.katex) ensureKatex();

    if (state.stars && !prefersReducedMotion()) {
      setTimeout(() => spawnStarShower(global.innerWidth < 600 ? 7 : 12), 900);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
