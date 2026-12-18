// The usage page (/usage): every model request logged on this computer (usage.py), by task and by text, and the newest
// calls. A cached reply is not a request and is not here; a request that failed is, marked. Tokens are what the provider
// reported; a cost is shown only where the provider reported one (OpenRouter, Claude Code, CodeBuddy, Pi).
(() => {
  const I18N = window.DR_I18N;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* (storage off: this visit only) */ } },
  };
  let ui, T;
  function setLang() {
    ui = I18N.uiFor(store.get('pf-ui-lang') || I18N.guess());
    T = I18N.t(ui);
    document.documentElement.lang = I18N.htmlLang(ui);
  }
  setLang();
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const $ = (id) => document.getElementById(id);
  const fmtN = (n) => (typeof n === 'number' ? n.toLocaleString() : '—');
  const fmtCost = (c) => (typeof c === 'number' && c > 0 ? `$${c.toFixed(4)}` : '—');
  const fmtAt = (s) => { const d = new Date(s || ''); return isNaN(d) ? String(s || '') : d.toLocaleString(); };
  const fmtSec = (s) => {
    if (typeof s !== 'number' || !isFinite(s)) return '—';
    if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)} s`;
    if (s < 3600) { const m = Math.floor(s / 60), r = Math.round(s % 60); return r === 60 ? `${m + 1}m 00s` : `${m}m ${String(r).padStart(2, '0')}s`; }
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  };
  const COLS_KEY = 'pf-usage-cols';
  const OPTIONAL_COLS = ['task', 'paper', 'model', 'status', 'tokens', 'seconds'];
  const loadHidden = () => {
    try {
      const v = JSON.parse(store.get(COLS_KEY) || '[]');
      return new Set(Array.isArray(v) ? v.filter((k) => OPTIONAL_COLS.includes(k)) : []);
    } catch { return new Set(); }
  };
  const hidden = loadHidden();
  const saveHidden = () => store.set(COLS_KEY, JSON.stringify([...hidden]));
  const PAPER_LIMIT = 5, RECENT_LIMIT = 20;
  let colsOpen = false, paperPage = 1, recentPage = 1;
  let data = null, loading = false, error = '';

  function render() {
    const t = T;
    document.title = `${t.usage_h} · TextFold`;
    $('use-title').textContent = t.usage_h;
    const btn = $('use-refresh');
    btn.textContent = loading ? `${t.usage_refresh}…` : t.usage_refresh;
    btn.disabled = loading;
    const box = $('use-body');
    if (error) { box.innerHTML = `<p class="use-note warn" role="alert">${esc(error)}</p>`; return; }
    if (!data) { box.innerHTML = `<p class="use-note">${esc(t.usage_note)}</p>`; return; }
    const b = data.totals;
    if (!b.calls) { box.innerHTML = `<p class="use-note">${esc(t.usage_none)}</p>`; return; }
    const taskName = (k) => t[`usage_task_${k}`] || k;
    const stat = (v, label) => `<div class="use-stat"><b>${v}</b><span>${esc(label)}</span></div>`;
    const totals = `<div class="use-card"><div class="use-totals">${[
      stat(fmtN(b.calls), t.usage_calls), stat(fmtN(b.failed), t.failed), stat(fmtN(b.input), t.usage_input),
      stat(fmtN(b.output), t.usage_output), stat(fmtN(b.cache_read), t.usage_cache_read), stat(fmtN(b.cache_write), t.usage_cache_write),
      stat(fmtN(b.total), t.usage_total), stat(fmtSec(b.seconds), t.usage_seconds), ...(b.cost > 0 ? [stat(fmtCost(b.cost), t.usage_cost)] : []),
    ].join('')}</div></div>`;
    const table = (rows, label, nameOf) => `<div class="use-scroll"><table class="use-table"><thead><tr><th>${esc(label)}</th><th>${esc(t.usage_calls)}</th><th>${esc(t.failed)}</th><th>${esc(t.usage_input)}</th><th>${esc(t.usage_output)}</th><th>${esc(t.usage_cache_read)}</th><th>${esc(t.usage_cache_write)}</th><th>${esc(t.usage_total)}</th><th>${esc(t.usage_seconds)}</th><th>${esc(t.usage_cost)}</th></tr></thead><tbody>${
      rows.map(([k, v]) => `<tr><td>${esc(nameOf(k))}</td><td>${fmtN(v.calls)}</td><td>${fmtN(v.failed)}</td><td>${fmtN(v.input)}</td><td>${fmtN(v.output)}</td><td>${fmtN(v.cache_read)}</td><td>${fmtN(v.cache_write)}</td><td>${fmtN(v.total)}</td><td>${fmtSec(v.seconds)}</td><td>${fmtCost(v.cost)}</td></tr>`).join('')}</tbody></table></div>`;
    const byCalls = (obj) => Object.entries(obj || {}).sort((a, c) => c[1].calls - a[1].calls);
    const pager = (key, page, pages) => pages > 1 ? `<div class="use-pager" data-pager="${key}">
        <button type="button" class="use-pg" data-pg="prev"${page <= 1 ? ' disabled' : ''}>${esc(t.usage_prev)}</button>
        <span class="use-pg-info">${esc(t.usage_page.replace('{p}', page).replace('{n}', pages))}</span>
        <button type="button" class="use-pg" data-pg="next"${page >= pages ? ' disabled' : ''}>${esc(t.usage_next)}</button>
        <span class="use-pg-jump"><label>${esc(t.usage_jump)}
          <input type="number" class="use-pg-input" min="1" max="${pages}" value="${page}" inputmode="numeric"></label>
          <button type="button" class="use-pg" data-pg="go">${esc(t.usage_go)}</button></span>
      </div>` : '';
    const cards = [`<div class="use-card"><h2>${esc(t.usage_by_task)}</h2>${table(byCalls(data.by_task), t.usage_task, taskName)}</div>`];
    const paperRows = byCalls(data.by_paper);
    if (paperRows.length) {
      const pages = Math.max(1, Math.ceil(paperRows.length / PAPER_LIMIT));
      paperPage = Math.min(Math.max(1, paperPage), pages);
      const shown = paperRows.slice((paperPage - 1) * PAPER_LIMIT, paperPage * PAPER_LIMIT);
      cards.push(`<div class="use-card"><h2>${esc(t.usage_by_paper)}</h2>${table(shown, t.usage_paper, (k) => k)}${pager('paper', paperPage, pages)}</div>`);
    }
    const recentAll = (data.recent || []).slice(0, 50);
    if (recentAll.length) {
      const recentPages = Math.max(1, Math.ceil(recentAll.length / RECENT_LIMIT));
      recentPage = Math.min(Math.max(1, recentPage), recentPages);
      const recent = recentAll.slice((recentPage - 1) * RECENT_LIMIT, recentPage * RECENT_LIMIT);
      const defs = [
        { key: 'time', label: t.usage_time, cell: (r) => esc(fmtAt(r.at)) },
        { key: 'task', label: t.usage_task, cell: (r) => esc(taskName(r.task)) },
        { key: 'paper', label: t.usage_paper, cell: (r) => esc(r.paper || '—') },
        { key: 'model', label: t.model, cell: (r) => `${esc(r.model || '')}${r.provider ? ` · ${esc(r.provider)}` : ''}${r.effort ? ` · ${esc(r.effort)}` : ''}` },
        { key: 'status', label: t.usage_status, cell: (r) => `<span title="${esc(r.error || '')}">${r.ok ? '✓' : `✕ ${esc(t.failed)}`}</span>` },
        { key: 'tokens', label: t.usage_tokens, cell: (r) => `${fmtN(r.input)} / ${fmtN(r.output)}` },
        { key: 'seconds', label: t.usage_seconds, cell: (r) => fmtSec(r.seconds) },
      ];
      const cols = defs.filter((c) => c.key === 'time' || !hidden.has(c.key));
      const picker = `<details class="use-cols"${colsOpen ? ' open' : ''}><summary>${esc(t.usage_cols)}</summary><div class="use-cols-menu">${defs.filter((c) => c.key !== 'time').map((c) =>
        `<label><input type="checkbox" data-col="${c.key}"${hidden.has(c.key) ? '' : ' checked'}>${esc(c.label)}</label>`).join('')}</div></details>`;
      cards.push(`<div class="use-card"><div class="use-card-head"><h2>${esc(t.usage_recent)}</h2>${picker}</div><div class="use-scroll"><table class="use-table use-recent"><thead><tr>${cols.map((c) => `<th class="use-c-${c.key}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${recent.map((r) =>
        `<tr${r.ok ? '' : ' class="bad"'}>${cols.map((c) => `<td class="use-c-${c.key}">${c.cell(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${pager('recent', recentPage, recentPages)}</div>`);
    }
    box.innerHTML = `<p class="use-note">${esc(t.usage_note)}</p>${totals}${cards.join('')}`;
    const det = box.querySelector('details.use-cols');
    if (det) det.addEventListener('toggle', () => { colsOpen = det.open; });
    box.querySelectorAll('.use-pager').forEach((el) => {
      const key = el.dataset.pager;
      const get = () => (key === 'paper' ? paperPage : recentPage);
      const put = (n) => { if (key === 'paper') paperPage = n; else recentPage = n; };
      el.querySelector('[data-pg="prev"]').onclick = () => { put(get() - 1); render(); };
      el.querySelector('[data-pg="next"]').onclick = () => { put(get() + 1); render(); };
      const input = el.querySelector('.use-pg-input');
      const jump = () => { const n = parseInt(input.value, 10); if (Number.isFinite(n)) { put(n); render(); } };
      el.querySelector('[data-pg="go"]').onclick = jump;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') jump(); });
    });
    box.querySelectorAll('input[data-col]').forEach((el) => el.addEventListener('change', () => {
      if (el.checked) hidden.delete(el.dataset.col); else hidden.add(el.dataset.col);
      saveHidden();
      render();
    }));
  }

  async function load() {
    loading = true; error = ''; paperPage = 1; recentPage = 1;
    render();
    try {
      const r = await fetch('/api/usage');
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || r.statusText);
      data = d;
    } catch (x) { error = x.message || String(x); }
    loading = false;
    render();
  }

  $('use-refresh').onclick = load;
  document.addEventListener('tf-lang', () => { setLang(); render(); });
  load();
})();
