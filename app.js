/* Traced UI. All dynamic text is inserted with textContent, never innerHTML, because titles and snippets come from third parties. */
(function () {
  'use strict';
  const T = window.Traced, N = window.TracedNet, CFG = window.TRACED_CONFIG || {};
  const $ = id => document.getElementById(id);
  const KEY = 'traced.v1';
  const cache = new Map();
  let rows = [], editing = null, busy = 0;

  // ---- persistence (works without storage) --------------------------------
  const load = () => { try { const j = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(j) ? j : []; } catch (e) { return []; } };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch (e) { /* private mode or blocked: ledger lives for this tab only */ } };

  // ---- helpers ------------------------------------------------------------
  const el = (tag, attrs, ...kids) => { const e = document.createElement(tag); Object.entries(attrs || {}).forEach(([k, v]) => { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v); });
    kids.flat().forEach(k => e.append(k && k.nodeType ? k : document.createTextNode(k == null ? '' : String(k)))); return e; };
  const say = msg => { $('status').textContent = msg || ''; };
  const download = (name, text, mime) => { const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: mime })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const copy = async text => { try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; } };
  const srcLink = s => { const p = T.parseSource(s); if (!p) return null; return p.type === 'doi' ? 'https://doi.org/' + p.id : p.type === 'pmid' ? 'https://pubmed.ncbi.nlm.nih.gov/' + p.id + '/' : 'https://pmc.ncbi.nlm.nih.gov/articles/' + p.id + '/'; };

  function highlighted(best) {
    const s = best.snippet, a = Math.max(0, best.start - 90), b = Math.min(s.length, best.end + 90);
    return el('p', { class: 'snip' }, (a > 0 ? '…' : '') + s.slice(a, best.start), el('mark', {}, s.slice(best.start, best.end)), s.slice(best.end, b) + (b < s.length ? '…' : ''));
  }

  // ---- render -------------------------------------------------------------
  const CHIP = { found: ['found', 'found in text'], notfound: ['warn', 'not in open full text'], notinabstract: ['neutral', 'not in abstract'], ftfail: ['neutral', 'full text unavailable'], unchecked: ['neutral', 'not checked'], nosource: ['neutral', 'no source'], badid: ['warn', 'bad identifier'], error: ['warn', 'check failed'] };
  function render() {
    const body = $('rows'); body.replaceChildren();
    rows.forEach(r => {
      const st = T.checkStatus(r), fl = T.flags(r), c = r.check || {};
      const chip = r.checking ? ['neutral', 'checking…'] : fl.some(f => f.level === 'alert') ? ['alert', 'retracted'] : (st === 'found' && fl.some(f => f.level === 'warn')) ? ['warn', 'found, check context'] : CHIP[st];
      const best = (c.abstract && c.abstract.found && c.abstract.best) || (c.fulltext && c.fulltext.found && c.fulltext.best);
      const where = c.abstract && c.abstract.found ? 'abstract' : 'open full text';
      const link = srcLink(r.source);
      const sel = el('select', { 'aria-label': 'Evidence for ' + r.quantity, onchange: e => { r.evidence = e.target.value; save(); render(); } }, T.EVIDENCE.map(ev => el('option', { value: ev.key, selected: ev.key === r.evidence }, ev.label)));
      body.append(el('tr', {},
        el('td', {}, el('div', {}, r.quantity), r.used ? '' : el('div', { class: 'cite' }, 'not used in model'), r.note ? el('div', { class: 'cite' }, r.note) : ''),
        el('td', { class: 'val' }, r.value + (r.unit ? ' ' + r.unit : '')),
        el('td', {}, link ? el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, r.source) : (r.source || el('span', { class: 'cite' }, 'none')),
          r.citation ? el('div', { class: 'cite' }, r.citation) : '', r.title ? el('div', { class: 'title' }, r.title) : '', r.location ? el('div', { class: 'cite' }, 'at: ' + r.location) : ''),
        el('td', {}, sel),
        el('td', {}, el('span', { class: 'chip ' + chip[0] }, chip[1]), fl.map(f => el('p', { class: 'flag ' + f.level }, f.text)),
          best ? [highlighted(best), el('p', { class: 'cite' }, 'from ' + where + (best.score !== null ? ', context match ' + Math.round(best.score * 100) + '%' : ''))] : ''),
        el('td', {}, el('div', { class: 'rowbtns' }, el('button', { onclick: () => recheck(r) }, 'Recheck'), el('button', { onclick: () => edit(r) }, 'Edit'), el('button', { class: 'danger', onclick: () => remove(r) }, 'Delete')))));
    });
    $('empty').hidden = rows.length > 0; $('tbl').hidden = rows.length === 0;
    $('count').textContent = rows.length ? '(' + rows.length + ')' : '';
    const s = T.summary(rows); const sm = $('summary'); sm.replaceChildren();
    if (rows.length) { T.EVIDENCE.forEach(e => { if (s.by[e.key]) sm.append(el('span', { class: 'pill' }, s.by[e.key] + ' ' + e.label.toLowerCase())); });
      sm.append(el('span', { class: 'pill' }, s.found + ' found automatically'), s.warned ? el('span', { class: 'pill', style: 'background:var(--warnbg);color:var(--warn)' }, s.warned + ' with warnings') : ''); }
  }

  // ---- actions ------------------------------------------------------------
  async function recheck(r) { busy++; r.checking = true; render(); say('Checking "' + r.quantity + '"…'); try { await N.runCheck(r, cache, render); } finally { r.checking = false; busy--; save(); render(); say(busy ? '' : 'Done.'); } }
  async function checkAll() {
    const todo = rows.filter(r => r.source); if (!todo.length) return say('No rows with a source to check.');
    let i = 0, done = 0; const worker = async () => { while (i < todo.length) { const r = todo[i++]; r.checking = true; render(); await N.runCheck(r, cache, render); r.checking = false; save(); render(); say('Checked ' + (++done) + ' of ' + todo.length + '. Open full texts can take up to a minute.'); } };
    await Promise.all([worker(), worker(), worker()]); save(); render(); say('Checked ' + todo.length + ' rows.');
  }
  function remove(r) { rows = rows.filter(x => x !== r); save(); render(); }
  function edit(r) { editing = r; $('f-quantity').value = r.quantity; $('f-value').value = r.value; $('f-unit').value = r.unit || ''; $('f-source').value = r.source || ''; $('f-location').value = r.location || '';
    $('f-evidence').value = r.evidence; $('f-note').value = r.note || ''; $('f-used').checked = !!r.used; $('f-submit').textContent = 'Save and recheck'; $('f-cancel').hidden = false; $('f-quantity').focus(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  function resetForm() { editing = null; $('form').reset(); $('f-evidence').value = 'unverified'; $('f-used').checked = true; $('f-submit').textContent = 'Add and check'; $('f-cancel').hidden = true; }

  async function onSubmit(e) {
    e.preventDefault();
    const d = { quantity: $('f-quantity').value.trim(), value: $('f-value').value.trim(), unit: $('f-unit').value.trim(), source: $('f-source').value.trim(), location: $('f-location').value.trim(),
      evidence: $('f-evidence').value, note: $('f-note').value.trim(), used: $('f-used').checked };
    let r = editing; if (r) { if (r.source !== d.source || r.value !== d.value) { r.check = null; r.citation = ''; r.title = ''; } Object.assign(r, d); } else { r = Object.assign({ id: T.uid(), check: null, citation: '' }, d); rows.push(r); }
    resetForm(); save(); render(); if (r.source) await recheck(r); else say('Added.');
  }

  function exportAs(kind) {
    if (!rows.length) return say('Nothing to export.');
    if (kind === 'csv') download('traced-ledger.csv', T.toCSV(rows), 'text/csv');
    else if (kind === 'json') download('traced-ledger.json', JSON.stringify(rows, null, 2), 'application/json');
    else if (kind === 'md') download('traced-ledger.md', T.toMarkdown(rows), 'text/markdown');
    else if (kind === 'tex') download('traced-ledger.tex', T.toLaTeX(rows), 'application/x-tex');
    else if (kind === 'methods') copy(T.summary(rows).text).then(ok => say(ok ? 'Methods paragraph copied.' : T.summary(rows).text));
  }
  async function importFile(file) {
    const text = await file.text(); let incoming;
    try { incoming = /\.json$/i.test(file.name) ? JSON.parse(text).map(r => Object.assign({ id: T.uid(), check: null, evidence: 'unverified' }, r, { id: T.uid() })) : T.fromRecords(T.parseCSV(text)); }
    catch (e) { return say('Could not read that file: ' + e.message); }
    rows = rows.concat(incoming.filter(r => r.quantity || r.value)); save(); render(); say('Imported ' + incoming.length + ' rows. Use "Check all" to verify them.');
  }
  const EXAMPLE = [
    ['Lowest donor chimerism without symptomatic disease', '26%', '28882446', 'Abstract', 'read_abstract', 'yes'],
    ['Patients in cohort', '95', '28882446', 'Abstract', 'read_abstract', 'no'],
    ['Donor HbS fraction, donor of one twin', '44.6', 'PMC7193509', 'Results', 'read_fulltext', 'yes'],
    ['HbS in patient with 5.4% donor myeloid chimerism', '68.1', '10.3324/haematol.2019.227561', 'Results', 'read_fulltext', 'yes'],
    ['Donor red cells in patient with 15% donor nucleated cells', '73%', '20935000', 'Abstract', 'read_abstract', 'yes'],
    ['Donor myeloid chimerism needed to reverse sickle phenotype', '20%', '28887325', 'Abstract', 'read_abstract', 'no'],
    ['Recipient red-cell lifetime (fitted)', '6.22 d', '28887325', 'Results', 'read_fulltext', 'yes'],
    ['Exa-cel patients free of severe crises for 12 months', '97%', '38661449', 'Abstract', 'read_abstract', 'no'],
    ['Donor red-cell lifetime', '120 d', '', '', 'assumed', 'yes'],
    ['Cohort size (wrong on purpose, to show a warning)', '85', '28882446', 'Abstract', 'read_abstract', 'no'],
  ];
  function loadExample() { rows = rows.concat(EXAMPLE.map(e => ({ id: T.uid(), quantity: e[0], value: e[1].replace(/ d$/, ''), unit: / d$/.test(e[1]) ? 'd' : '', source: e[2], location: e[3], evidence: e[4], used: e[5] === 'yes', note: '', check: null, citation: '' }))); save(); render(); say('Example loaded from a published modelling study. Press "Check all".'); }

  // ---- menus & wiring -----------------------------------------------------
  function menu(btnId, popId) { const b = $(btnId), p = $(popId); b.addEventListener('click', ev => { ev.stopPropagation(); const open = p.hidden; document.querySelectorAll('.pop').forEach(x => x.hidden = true); p.hidden = !open; b.setAttribute('aria-expanded', String(open)); }); }
  document.addEventListener('click', () => document.querySelectorAll('.pop').forEach(x => x.hidden = true));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.pop').forEach(x => x.hidden = true); });
  menu('b-export', 'pop-export'); menu('b-more', 'pop-more');
  $('pop-export').addEventListener('click', e => { const x = e.target.dataset.x; if (x) exportAs(x); });
  $('pop-more').addEventListener('click', async e => { const m = e.target.dataset.m; if (!m) return;
    if (m === 'example') loadExample();
    if (m === 'import') $('file').click();
    if (m === 'clear') { if (rows.length && confirm('Delete all ' + rows.length + ' rows from this browser? Export first if you want a copy.')) { rows = []; save(); render(); say('Cleared.'); } }
    if (m === 'share') { if (!rows.length) return say('Nothing to share.'); const url = location.origin + location.pathname + '#d=' + T.encodeRows(rows);
      say((await copy(url)) ? 'Share link copied.' + (url.length > 6000 ? ' It is long; some apps truncate long links, so prefer the JSON export for big ledgers.' : '') + ' The link carries the table itself, not your browser data.' : 'Could not copy: ' + url); } });
  $('file').addEventListener('change', e => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; });
  $('b-checkall').addEventListener('click', checkAll); $('b-example2').addEventListener('click', loadExample);
  $('form').addEventListener('submit', onSubmit); $('f-cancel').addEventListener('click', resetForm);

  // ---- boot ---------------------------------------------------------------
  T.EVIDENCE.forEach(e => $('f-evidence').append(el('option', { value: e.key }, e.label))); $('f-evidence').value = 'unverified';
  rows = load(); rows.forEach(r => { r.checking = false; });
  const m = location.hash.match(/^#d=([A-Za-z0-9_-]+)$/);
  if (m) { try { const shared = T.decodeRows(m[1]); const b = $('shared'); b.hidden = false;
      b.append(el('span', {}, 'This link contains a ledger with ' + shared.length + ' rows.'), el('button', { class: 'primary', onclick: () => { rows = rows.concat(shared); save(); b.hidden = true; history.replaceState(null, '', location.pathname); render(); say('Imported. Use "Check all" to verify.'); } }, 'Add to my ledger'), el('button', { onclick: () => { b.hidden = true; history.replaceState(null, '', location.pathname); } }, 'Dismiss')); }
    catch (e) { say('That share link could not be read.'); } }
  const links = []; if (CFG.REPO_URL) links.push(el('a', { href: CFG.REPO_URL, rel: 'noopener' }, 'Source code (MIT)')); if (CFG.FEEDBACK_URL) links.push(el('a', { href: CFG.FEEDBACK_URL, rel: 'noopener' }, 'Report a problem or suggest a feature'));
  const cr = $('credit'); cr.append('Traced ' + (CFG.VERSION || '') + '. Data from Europe PMC and Crossref. ', links.flatMap((l, i) => i ? [' · ', l] : [l]));
  render();
})();
