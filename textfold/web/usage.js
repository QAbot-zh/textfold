// The usage page (/usage): every model request logged on this computer (usage.py), by task and by text, and the newest
// calls. A cached reply is not a request and is not here; a request that failed is, marked. Tokens are what the provider
// reported; a cost is shown only where the provider reported one (OpenRouter, Claude Code, CodeBuddy, Pi).
(() => {
  const I18N = window.DR_I18N;
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } } };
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
      stat(fmtN(b.total), t.usage_total), ...(b.cost > 0 ? [stat(fmtCost(b.cost), t.usage_cost)] : []),
    ].join('')}</div></div>`;
    const table = (obj, label, nameOf) => `<div class="use-scroll"><table class="use-table"><thead><tr><th>${esc(label)}</th><th>${esc(t.usage_calls)}</th><th>${esc(t.failed)}</th><th>${esc(t.usage_input)}</th><th>${esc(t.usage_output)}</th><th>${esc(t.usage_cache_read)}</th><th>${esc(t.usage_cache_write)}</th><th>${esc(t.usage_total)}</th><th>${esc(t.usage_cost)}</th></tr></thead><tbody>${
      Object.entries(obj).sort((a, c) => c[1].calls - a[1].calls).map(([k, v]) => `<tr><td>${esc(nameOf(k))}</td><td>${fmtN(v.calls)}</td><td>${fmtN(v.failed)}</td><td>${fmtN(v.input)}</td><td>${fmtN(v.output)}</td><td>${fmtN(v.cache_read)}</td><td>${fmtN(v.cache_write)}</td><td>${fmtN(v.total)}</td><td>${fmtCost(v.cost)}</td></tr>`).join('')}</tbody></table></div>`;
    const cards = [`<div class="use-card"><h2>${esc(t.usage_by_task)}</h2>${table(data.by_task || {}, t.usage_task, taskName)}</div>`];
    if (Object.keys(data.by_paper || {}).length) cards.push(`<div class="use-card"><h2>${esc(t.usage_by_paper)}</h2>${table(data.by_paper, t.usage_paper, (k) => k)}</div>`);
    const recent = (data.recent || []).slice(0, 50);
    if (recent.length) cards.push(`<div class="use-card"><h2>${esc(t.usage_recent)}</h2><div class="use-scroll"><table class="use-table use-recent"><thead><tr><th>${esc(t.usage_time)}</th><th>${esc(t.usage_task)}</th><th>${esc(t.usage_paper)}</th><th>${esc(t.model)}</th><th>${esc(t.usage_status)}</th><th>${esc(t.usage_tokens)}</th></tr></thead><tbody>${recent.map((r) =>
      `<tr${r.ok ? '' : ' class="bad"'}><td>${esc(fmtAt(r.at))}</td><td>${esc(taskName(r.task))}</td><td>${esc(r.paper || '—')}</td><td>${esc(r.model || '')}${r.provider ? ` · ${esc(r.provider)}` : ''}${r.effort ? ` · ${esc(r.effort)}` : ''}</td><td title="${esc(r.error || '')}">${r.ok ? '✓' : `✕ ${esc(t.failed)}`}</td><td>${fmtN(r.input)} / ${fmtN(r.output)}</td></tr>`).join('')}</tbody></table></div></div>`);
    box.innerHTML = `<p class="use-note">${esc(t.usage_note)}</p>${totals}${cards.join('')}`;
  }

  async function load() {
    loading = true; error = '';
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
