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
    openSections: new Set(),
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
          if (!display) {
            // 中文标点随行内公式换行，避免句号单独落在行首。
            const tail = parts[i+1]?.match(/^[，。；、：？！）]+/)?.[0] || '';
            if (tail) {
              parts[i+1] = parts[i+1].slice(tail.length);
              holder.append(tail);
            }
            holder.className = 'inline-math';
            fragment.appendChild(holder);
          } else {
            fragment.appendChild(holder.firstChild);
          }
        } catch (error) {
          fragment.appendChild(document.createTextNode(part));
        }
      });
      if (node.parentNode) node.parentNode.replaceChild(fragment, node);
    });
  }

  /* ---------- 题目、可折叠内容和复制按钮 ---------- */
  function copyButtons(q, part) {
    const label = part === 'question' ? '题目' : '解析';
    const data = `data-part="${part}" data-id="${escapeHTML(q.id)}"`;
    const file = q.word?.[part];
    return `<div class="copy-actions" role="group" aria-label="${label}工具">
      <button class="copy-button is-primary" type="button" data-copy="word" ${data}>${ICONS.word}<span>复制到 Word</span></button>
      <button class="copy-button" type="button" data-copy="latex" ${data}>${ICONS.copy}<span>复制 LaTeX</span></button>
      ${file ? `<a class="download" href="./assets/word/${encodeURIComponent(file)}" download="${escapeHTML(q.title)}-${label}.docx" title="下载含可编辑公式的 Word ${label}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>下载 Word</a>` : ''}
    </div>`;
  }

  function paragraphs(source, terms) {
    return source.trim().split(/\r?\n\s*\r?\n/).map(block => {
      const heading = /^\*\*[^*]+\*\*$/.test(block);
      const item = block.match(/^(（[0-9ⅰⅱ]+）|①|②)\s*/);
      const html = renderRichText(item ? block.slice(item[0].length) : block, terms);
      if (heading) return `<h4>${html}</h4>`;
      if (!item) return `<p>${html}</p>`;
      const sub = /[ⅰⅱ①②]/.test(item[1]);
      return `<p class="item${sub ? ' sub' : ''}"><span class="item-no">${item[1]}</span>${html}</p>`;
    }).join('');
  }

  function disclosure(q, part, entry) {
    if (!q[part]?.trim()) return '';
    const key = `${part}-${q.id}`;
    const solution = part === 'solution';
    return `<details data-section="${escapeHTML(key)}" ${state.openSections.has(key) ? 'open' : ''}>
      <summary>${ICONS.star}${solution ? '解析' : '介绍'}${entry.match[part] ? '<small>含搜索词</small>' : ''}${ICONS.plus}</summary>
      <div class="math-content ${part}-content">${paragraphs(q[part], entry.terms)}</div>
      ${solution ? copyButtons(q, part) : ''}
    </details>`;
  }

  function questionCard(q, entry) {
    const rating = Math.max(1, Math.min(5, Math.round(Number(q.difficulty) || 3)));
    const stars = Array.from({ length: 5 }, (_, i) =>
      `<svg viewBox="0 0 24 24" aria-hidden="true" class="${i < rating ? 'gold' : ''}"><path d="M12 1.6l3.18 6.45 7.12 1.03-5.15 5.03 1.22 7.1L12 17.86l-6.37 3.35 1.22-7.1L1.7 9.08l7.12-1.03Z"/></svg>`
    ).join('');
    return `<article class="question-card" id="${escapeHTML(q.id)}">
      <header class="card-heading">
        <h3>${highlightPlain(q.title, entry.terms)}</h3>
        <span class="rating" role="img" aria-label="难度 ${rating} 星，满分 5 星" title="难度 ${rating}/5">${stars}</span>
      </header>
      <div class="question-content math-content">${paragraphs(q.question, entry.terms)}</div>
      ${copyButtons(q, 'question')}
      ${disclosure(q, 'introduction', entry)}
      ${disclosure(q, 'solution', entry)}
    </article>`;
  }

  list.addEventListener('toggle', event => {
    const el = event.target;
    if (!el.matches('details[data-section]') || !el.isConnected) return;
    if (el.open) state.openSections.add(el.dataset.section);
    else state.openSections.delete(el.dataset.section);
    requestScrollUpdate();
  }, true);

  /* ---------- 筛选与渲染 ---------- */
  function getCategories() {
    return [...new Set(questions.map(q => q.category || '未分类'))];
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
      const count = counts.get(category) || 0;
      return `<button type="button" class="filter-chip${active ? ' is-active' : ''}" data-category="${escapeHTML(category)}" aria-pressed="${active}">${escapeHTML(category)}<span class="chip-count">${count}</span></button>`;
    }).join('');
  }

  function renderQuestions() {
    const entries = core.filterQuestions(questions, {
      terms: state.terms,
      category: state.category
    });
    const hasQuery = state.terms.length > 0;

    list.innerHTML = entries.map(entry => questionCard(entry.question, entry)).join('');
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
      requestScrollUpdate();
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
  emptyReset.addEventListener('click', () => {
    state.category = '全部';
    renderFilters();
    clearSearch();
  });

  /* ---------- 点击事件委托 ---------- */
  document.addEventListener('click', async event => {
    const filterButton = event.target.closest('[data-category]');
    if (filterButton) {
      state.category = state.category === filterButton.dataset.category ? '全部' : filterButton.dataset.category;
      $$('[data-category]', filters).forEach(button => {
        const on = state.category === button.dataset.category;
        button.classList.toggle('is-active', on);
        button.setAttribute('aria-pressed', String(on));
      });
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
        showToast('已复制，可粘贴到 Word');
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
        ? '复制受限，请下载 Word 或在 HTTPS 下打开'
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
    if (navigator.clipboard?.write && global.ClipboardItem) {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([items.html], { type: 'text/html' }),
          'text/plain': new Blob([items.plain], { type: 'text/plain' })
        })]);
        return;
      } catch { /* 部分移动浏览器仅支持 copy 事件 */ }
    }
    let copied = false;
    const write = event => {
      if (!event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData('text/html', items.html);
      event.clipboardData.setData('text/plain', items.plain);
      copied = true;
    };
    document.addEventListener('copy', write);
    try {
      if (!document.execCommand('copy') || !copied) throw new Error('clipboard-unavailable');
    } finally {
      document.removeEventListener('copy', write);
    }
  }

  function mathMLFor(tex, displayMode) {
    const rendered = global.katex.renderToString(tex, {
      output: 'mathml', displayMode, throwOnError: true, strict: 'ignore'
    });
    const math = new DOMParser().parseFromString(rendered, 'text/html').querySelector('math');
    // Word 只需要排版节点，避免同时粘贴出 TeX 注释。
    math.querySelector('annotation')?.remove();
    const semantics = math.querySelector('semantics');
    if (semantics) semantics.replaceWith(...semantics.childNodes);
    return math.outerHTML;
  }

  function toWordHTML(source) {
    const body = source.trim().split(/\r?\n\s*\r?\n/).map(block => {
      const centered = block.startsWith('$$') || block.startsWith('\\[');
      const content = block.split(MATH_TOKEN_RE).map((part, i) => {
        if (i % 2 === 0) return renderRichText(part, []);
        const display = part.startsWith('$$') || part.startsWith('\\[');
        const length = !display && part.startsWith('$') ? 1 : 2;
        return mathMLFor(part.slice(length, -length).trim(), display);
      }).join('');
      return `<p style="margin:0 0 8pt;text-align:${centered ? 'center' : 'left'}">${content}</p>`;
    }).join('');
    return `<!doctype html><html><head><meta charset="utf-8"></head><body><div style="font:12pt SimSun,serif">${body}</div></body></html>`;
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

  function spawnStarShower(count, touch) {
    if (!state.stars || prefersReducedMotion()) return;
    const small = global.innerWidth < 600;
    const total = count || (small ? 9 : 16);
    // 连续滑动时优先保留指尖附近的新星星。
    const active = document.getElementsByClassName('falling-star');
    while (active.length + total > 44) active[0].remove();
    const batch = document.createDocumentFragment();
    for (let i = 0; i < total; i++) {
      const star = document.createElement('span');
      star.className = touch ? 'falling-star touch-star' : 'falling-star';
      star.setAttribute('aria-hidden', 'true');
      const size = touch ? 12 + Math.random() * 12 : small ? 16 + Math.random() * 18 : 18 + Math.random() * 24;
      if (touch) {
        star.style.left = (touch.clientX - size / 2 + (Math.random() - .5) * 32) + 'px';
        star.style.top = (touch.clientY - size / 2 - 16) + 'px';
      } else {
        star.style.left = (3 + (i + Math.random()) * 90 / total).toFixed(2) + 'vw';
        // 第一批星星在首帧已进入屏幕，其余从上方陆续落下。
        star.style.setProperty('--fall-delay', (i % 2 ? Math.random() * .5 : -.22 - Math.random() * .3).toFixed(2) + 's');
      }
      star.style.width = size.toFixed(1) + 'px';
      star.style.height = size.toFixed(1) + 'px';
      star.style.setProperty('--fall-duration', (touch ? .85 + Math.random() * .55 : 2.8 + Math.random() * 2.4).toFixed(2) + 's');
      star.style.setProperty('--fall-drift', ((Math.random() - .5) * (touch ? 80 : 160)).toFixed(0) + 'px');
      star.style.setProperty('--fall-spin', ((Math.random() > 0.5 ? 1 : -1) * (180 + Math.random() * 300)).toFixed(0) + 'deg');
      star.style.setProperty('--fall-scale', (0.85 + Math.random() * 0.45).toFixed(2));
      star.style.setProperty('--twinkle-delay', (Math.random() * 0.8).toFixed(2) + 's');
      star.innerHTML = starMarkup();
      batch.appendChild(star);
      const cleanup = () => star.remove();
      star.addEventListener('animationend', cleanup, { once: true });
      star.addEventListener('animationcancel', cleanup, { once: true });
    }
    document.body.appendChild(batch);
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

  // 原生滚动开始后浏览器会取消 pointermove，使用被动触摸监听保留滑动反馈。
  const noStars = 'button, a, input, textarea, select, label, summary, [data-no-stars]';
  let lastTrail = 0;
  function followTouch(event) {
    if (!state.stars || event.touches.length !== 1 || event.target.closest(noStars)) return;
    const start = event.type === 'touchstart';
    const now = performance.now();
    if (!start && now - lastTrail < 42) return;
    lastTrail = now;
    spawnStarShower(start ? 2 : 1, event.touches[0]);
  }
  document.addEventListener('touchstart', followTouch, { passive: true });
  document.addEventListener('touchmove', followTouch, { passive: true });

  document.addEventListener('click', event => {
    if (!state.stars || event.button > 0) return;
    if (event.target.closest(noStars + ', .question-card')) return;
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

  /* ---------- 阅读字号 ---------- */
  const minSize = -3;
  const maxSize = 3;
  let size = 0;
  function adjustSize(change) {
    size = Math.min(maxSize, Math.max(minSize, size + change));
    document.documentElement.style.setProperty('--size-offset', `${size * 2}px`);
    $$('[data-size]').forEach(button => {
      button.disabled = Number(button.dataset.size) < 0 ? size === minSize : size === maxSize;
    });
    try { global.localStorage.setItem('may-reading-size', String(size)); } catch {}
    requestScrollUpdate();
  }
  try { size = parseInt(global.localStorage.getItem('may-reading-size'), 10) || 0; } catch {}
  $$('[data-size]').forEach(button => button.addEventListener('click', () => adjustSize(Number(button.dataset.size))));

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
    adjustSize(0);
    updateScrollUI();
    spawnStarShower();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
