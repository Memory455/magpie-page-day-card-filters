// The local service accepts only the filter fields and a date range. Keep
// selections in this frame, separate from the saved background options.
globalThis.DayFilters = function (words, onChange, resize) {
  const $ = id => document.getElementById(id);
  const button = $('filters'), pop = $('filter-pop'), input = $('filter-q');
  const fields = ['agent','provider','model','account','purpose','computer','callerKey','via','status'];
  const select = {}, picks = {};
  const purposes = { guardian: '审批检查', review: '审查', group_review: '路由组审查', compact: '上下文压缩', memory_consolidation: '记忆整理', thread_title: '标题', thread_description: '描述', thread_summary: '摘要', commit_message: '提交与 PR 文案', collab_spawn: '子 Agent', web_search: '联网搜索', web_fetch: '读取网页', vision: '图像描述', routing: '路由分类', translate: '翻译', provider_test: '测试', model_list: '模型列表', mcp: 'MCP 工具', advisor: '顾问' };
  let options = {}, composing = false, data, preparing = false;
  const recent = new Map();
  function label(field, item) {
    const t = words();
    if (field === 'via') return t[item.id];
    if (field === 'status') return item.id === 'failed' ? t.failedPick : t.retried;
    if (field === 'computer' && item.id === 'this') return t.here;
    if (field === 'computer' && item.id === 'others') return t.others;
    if (field === 'callerKey' && item.id === 'none') return t.noKey;
    if (field === 'purpose') {
      if (item.id === 'unmarked') return t.unmarked;
      const kind = item.id.replace(/^kind:/, '');
      return (t === DayView.TEXT.zh && Object.hasOwn(purposes, kind) && purposes[kind]) || kind.replaceAll('_', ' ');
    }
    return item.name || item.id;
  }
  function render(next = options) {
    const t = words();
    options = next;
    const items = { ...next, via: ['through','direct','reported'].map(id => ({id})), status: [{id:'failed'}, {id:'retried'}] };
    if (items.computer?.some(x => x.id !== 'this')) items.computer = [...items.computer, {id:'others'}];
    for (const field of fields) {
      const el = select[field];
      const selected = picks[field] || '';
      const choices = new Map((items[field] || []).map(item => [item.id, label(field, item)]));
      if (selected && !choices.has(selected)) choices.set(selected, el.selectedOptions[0]?.value === selected ? el.selectedOptions[0].text : selected);
      el.previousElementSibling.textContent = t[field];
      el.replaceChildren(new Option(t.any, ''), ...Array.from(choices, ([id, name]) => new Option(name, id)));
      el.value = selected;
      el.classList.toggle('active', !!selected);
      el.title = el.selectedOptions[0].text;
    }
    input.placeholder = t.placeholder;
    const count = Object.keys(picks).length;
    $('filter-clear').disabled = preparing || !count;
    $('filter-count').textContent = count || '';
    $('filter-count').hidden = !count;
    button.classList.toggle('active', !!count);
    $('filter-note').textContent = picks.status === 'failed' ? t.failedHint : '';
    $('filter-cache').textContent = preparing ? t.preparing : !data ? ''
      : data.mode === 'gateway' ? t.gatewayMode : t.cached(data.updated);
  }
  function change(field, value, delay = 0) {
    if (value) picks[field] = value;
    else delete picks[field];
    if (field === 'model' && value) { input.value = ''; delete picks.q; }
    if (field === 'q' && value) delete picks.model;
    render();
    if (field !== 'q' && data?.mode === 'gateway' && Object.keys(picks).length) delay = 150;
    onChange(delay);
  }
  for (const field of fields) {
    const wrapper = document.createElement('label');
    const el = select[field] = document.createElement('select');
    el.id = 'filter-' + field;
    wrapper.append(document.createElement('span'), el);
    $('filter-fields').append(wrapper);
    el.onchange = () => change(field, el.value);
  }
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; change('q', input.value.trim(), 300); };
  input.oninput = () => { if (!composing) change('q', input.value.trim(), 300); };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !composing && !event.isComposing) change('q', input.value.trim());
  };
  $('filter-clear').onclick = () => {
    input.value = '';
    for (const key of Object.keys(picks)) delete picks[key];
    change('q', '');
  };
  function open(show) {
    pop.hidden = !show;
    button.setAttribute('aria-expanded', String(show));
    if (show) {
      if (!data && !preparing) onChange(0);
      if (data) select.agent.focus();
    }
    resize();
  }
  button.onclick = () => open(pop.hidden);
  document.addEventListener('keydown', e => {
    if (!pop.hidden && e.key === 'Escape' && !e.isComposing) { open(false); button.focus(); }
  });

  async function request(body, signal) {
    const response = await fetch('api/usage', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json',
        'X-Day-Card-Token': document.querySelector('meta[name="day-card-token"]').content },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const reasons = { 401:'restartError', 410:'expiredError', 429:'rateError', 503:'busyError', 504:'timeoutError' };
      throw new Error(reasons[response.status] || 'filterError');
    }
    return response.json();
  }

  async function remember(key, body, signal) {
    if (!recent.has(key)) {
      const result = await request(body, signal);
      signal.throwIfAborted();
      if (recent.size >= 12) recent.delete(recent.keys().next().value);
      recent.set(key, result);
    }
    return recent.get(key);
  }

  function lock(yes) {
    preparing = yes;
    for (const el of [...Object.values(select), input]) el.disabled = yes;
    $('filter-clear').disabled = yes || !Object.keys(picks).length;
    $('filter-cache').textContent = yes ? words().preparing : '';
  }

  return { render, get active() { return !!Object.keys(picks).length; },
    reset(loading = true) { data = undefined; recent.clear(); lock(loading); },
    async read(day, signal) {
      const range = { date: day.date, from: day.from || day.date };
      if (!data) {
        // A reader who never opens Filters only needs Magpie's normal card.
        if (!this.active && pop.hidden) {
          lock(false);
          return { options: {} };
        }
        lock(true);
        try {
          const result = await request({ ...range, operation: 'snapshot', optionsOnly: true }, signal);
          signal.throwIfAborted();
          // An existing service can still be serving the previous version.
          if (!result.mode) result.mode = 'gateway';
          result.updated = new Date().toTimeString().slice(0, 8);
          data = result;
        } finally {
          if (!signal.aborted) lock(false);
        }
      }
      if (!this.active) return { options: data.options };
      if (data.mode === 'gateway') {
        const key = JSON.stringify(Object.entries(picks).sort());
        return remember(key, { ...range, ...picks }, signal);
      }
      // The browser can combine the aggregate cells without another fetch.
      // Private search terms (e.g. session IDs) stay in the host's memory.
      const q = picks.q?.toLowerCase();
      const cells = q ? (await remember(q, { operation:'search', key:data.key, q }, signal)).cells : data.cells;
      return DayRollup.select({ ...data, cells }, picks);
    },
  };
};
