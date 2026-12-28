(() => {
  const questions = Array.isArray(window.MATH_QUESTIONS) ? window.MATH_QUESTIONS : [];
  const list = document.getElementById('question-list');
  const filters = document.getElementById('category-filters');
  const searchInput = document.getElementById('search-input');
  const visibleCount = document.getElementById('visible-count');
  const totalCount = document.getElementById('total-count');
  const emptyState = document.getElementById('empty-state');
  const toast = document.getElementById('toast');
  let activeCategory = '全部';
  let toastTimer;

  const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));

  function renderRichText(value = '') {
    return escapeHTML(value).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
  }

  function mathRender(element) {
    if (window.renderMathInElement) {
      window.renderMathInElement(element, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '\\(', right: '\\)', display: false },
          { left: '$', right: '$', display: false }
        ],
        throwOnError: false,
        trust: false
      });
    }
  }

  function questionCard(q, index) {
    const tags = (q.tags || []).map(tag => `<span class="topic-tag">${escapeHTML(tag)}</span>`).join('');
    return `
      <article class="question-card" id="${escapeHTML(q.id)}" style="--card-index:${index}">
        <div class="card-topline">
          <div class="card-label"><span class="card-number">${String(index + 1).padStart(2, '0')}</span><span class="label-divider"></span><span>${escapeHTML(q.category || '未分类')}</span></div>
          <span class="difficulty">${escapeHTML(q.difficulty || '未标注难度')}</span>
        </div>
        <h3 class="question-title">${escapeHTML(q.title || '未命名题目')}</h3>
        <div class="topic-tags">${tags}</div>
        <div class="question-content math-content">${renderRichText(q.question || '')}</div>
        <div class="copy-actions" aria-label="复制题目">
          <button class="glass-button primary-copy" type="button" data-copy="latex" data-part="question" data-id="${escapeHTML(q.id)}"><span class="button-symbol">⌘</span>复制 LaTeX</button>
          <button class="glass-button" type="button" data-copy="word" data-part="question" data-id="${escapeHTML(q.id)}"><span class="button-symbol">↗</span>复制到 Word</button>
        </div>
        <section class="introduction">
          <div class="subsection-heading"><span class="tiny-flower">✿</span><h4>介绍</h4><span class="subsection-en">INTRODUCTION</span></div>
          <p>${renderRichText(q.introduction || '这道题的介绍还没有填写。')}</p>
        </section>
        <details class="solution-details">
          <summary><span class="summary-left"><span class="summary-icon">✳</span><span>解析</span><small>SOLUTION & THOUGHTS</small></span><span class="summary-toggle" aria-hidden="true">＋</span></summary>
          <div class="solution-body">
            <div class="solution-content math-content">${renderRichText(q.solution || '这道题的解析还没有填写。')}</div>
            <div class="copy-actions" aria-label="复制解析">
              <button class="glass-button primary-copy" type="button" data-copy="latex" data-part="solution" data-id="${escapeHTML(q.id)}"><span class="button-symbol">⌘</span>复制 LaTeX</button>
              <button class="glass-button" type="button" data-copy="word" data-part="solution" data-id="${escapeHTML(q.id)}"><span class="button-symbol">↗</span>复制到 Word</button>
            </div>
          </div>
        </details>
      </article>`;
  }

  function getCategories() {
    return ['全部', ...new Set(questions.map(q => q.category || '未分类'))];
  }

  function renderFilters() {
    filters.innerHTML = getCategories().map(category => `
      <button type="button" class="filter-chip${category === activeCategory ? ' is-active' : ''}" data-category="${escapeHTML(category)}" aria-pressed="${category === activeCategory}">${escapeHTML(category)}</button>
    `).join('');
  }

  function renderQuestions() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const visible = questions.filter(q => {
      const categoryMatch = activeCategory === '全部' || (q.category || '未分类') === activeCategory;
      const searchable = [q.title, q.category, q.question, q.introduction, q.solution, ...(q.tags || [])].join(' ').toLocaleLowerCase();
      return categoryMatch && searchable.includes(query);
    });
    list.innerHTML = visible.map((q, i) => questionCard(q, i)).join('');
    visibleCount.textContent = visible.length;
    totalCount.textContent = questions.length;
    emptyState.hidden = visible.length !== 0;
    list.hidden = visible.length === 0;
    list.querySelectorAll('.math-content').forEach(mathRender);
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2300);
  }

  async function writeClipboard(items) {
    if (navigator.clipboard && window.ClipboardItem) {
      const clipboardItem = new ClipboardItem({
        'text/html': new Blob([items.html], { type: 'text/html' }),
        'text/plain': new Blob([items.plain], { type: 'text/plain' })
      });
      await navigator.clipboard.write([clipboardItem]);
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(items.plain);
      return;
    }
    throw new Error('clipboard-unavailable');
  }

  function mathMLFor(tex, displayMode) {
    if (!window.katex) return `<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>${escapeHTML(tex)}</mtext></math>`;
    const rendered = window.katex.renderToString(tex, { output: 'mathml', displayMode, throwOnError: false, strict: 'ignore' });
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
      body += display ? `<p class="math-block">${mathMLFor(tex.trim(), true)}</p>` : mathMLFor(tex.trim(), false);
      cursor = tokenPattern.lastIndex;
    }
    body += escapeHTML(source.slice(cursor)).replace(/\n/g, '<br>');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`;
  }

  document.addEventListener('click', async event => {
    const filterButton = event.target.closest('[data-category]');
    if (filterButton) {
      activeCategory = filterButton.dataset.category;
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
        if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('clipboard-unavailable');
        await navigator.clipboard.writeText(source);
        showToast(part === 'question' ? '题目 LaTeX 已复制' : '解析 LaTeX 已复制');
      } else {
        await writeClipboard({ html: toWordHTML(source), plain: source });
        showToast('已复制为可编辑公式，可粘贴到 Word');
      }
      copyButton.classList.add('copied');
      copyButton.innerHTML = '<span class="button-symbol">✓</span>已复制';
      setTimeout(() => { copyButton.innerHTML = originalLabel; copyButton.classList.remove('copied'); copyButton.disabled = false; }, 1500);
    } catch (error) {
      copyButton.disabled = false;
      showToast(copyButton.dataset.copy === 'word' ? '复制失败：请使用 HTTPS 或 localhost 打开网页' : '复制失败：请检查浏览器剪贴板权限');
    }
  });

  searchInput.addEventListener('input', renderQuestions);
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      searchInput.focus();
    }
    if (event.key === 'Escape' && document.activeElement === searchInput) {
      searchInput.value = '';
      renderQuestions();
      searchInput.blur();
    }
  });

  // 每次点击页面都会落下一阵星星；动画不拦截页面原有交互。
  let lastStarRain = 0;
  document.addEventListener('pointerdown', event => {
    const now = Date.now();
    if (now - lastStarRain < 420) return;
    lastStarRain = now;
    const count = window.innerWidth < 600 ? 11 : 19;
    for (let i = 0; i < count; i++) {
      const star = document.createElement('span');
      star.className = 'falling-star';
      star.textContent = Math.random() > 0.55 ? '✦' : '✧';
      star.style.left = `${Math.random() * 100}vw`;
      star.style.top = `${-12 - Math.random() * 24}px`;
      star.style.setProperty('--fall-duration', `${2.3 + Math.random() * 2.5}s`);
      star.style.setProperty('--fall-delay', `${Math.random() * 0.65}s`);
      star.style.setProperty('--fall-drift', `${-70 + Math.random() * 140}px`);
      star.style.fontSize = `${10 + Math.random() * 15}px`;
      document.body.appendChild(star);
      star.addEventListener('animationend', () => star.remove(), { once: true });
    }
  }, { passive: true });

  renderFilters();
  renderQuestions();
})();
