/* Traced core logic. Pure functions, no network, no DOM: runs in the browser and in Node (see test.js). MIT licence. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Traced = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EVIDENCE = [
    { key: 'read_fulltext',  label: 'Read in full text',            rank: 5 },
    { key: 'read_abstract',  label: 'Read in abstract only',        rank: 4 },
    { key: 'secondary',      label: 'Secondary source or summary',  rank: 3 },
    { key: 'figure_only',    label: 'Figure only, not digitised',   rank: 2 },
    { key: 'assumed',        label: 'Assumed, no source',           rank: 1 },
    { key: 'unverified',     label: 'Unverified',                   rank: 0 },
  ];
  const EVIDENCE_KEYS = EVIDENCE.map(e => e.key);
  const evidenceLabel = k => (EVIDENCE.find(e => e.key === k) || {}).label || k;

  // ---- source identifiers -------------------------------------------------
  function parseSource(input) {
    const s = String(input || '').trim();
    if (!s) return null;
    let m = s.match(/10\.\d{4,9}\/[^\s"<>]+/i);
    if (m) return { type: 'doi', id: m[0].replace(/[.,;:)\]]+$/, '') };
    m = s.match(/PMC\d+/i);
    if (m) return { type: 'pmcid', id: m[0].toUpperCase() };
    m = s.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i) || s.match(/^(?:pmid:?\s*)?(\d{5,9})$/i);
    if (m) return { type: 'pmid', id: m[1] };
    return null;
  }

  // ---- number matching ----------------------------------------------------
  const normMinus = s => String(s).replace(/[\u2212\u2013\u2014]/g, '-').trim();
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function numberVariants(value) {
    const s = normMinus(value);
    const m = s.match(/^([-+]?)(\d[\d,]*\.?\d*|\.\d+)\s*(%|percent)?$/i);
    if (!m) return s ? [{ text: s, kind: 'exact' }] : [];
    const body = m[2].replace(/,(?=\d{3}(\D|$))/g, '');
    const pct = !!m[3];
    const n = Number(body);
    const out = [];
    const add = (t, k) => { if (!out.some(o => o.text === t)) out.push({ text: t, kind: k }); };
    add(body, 'exact');                       // sign dropped on purpose: papers write "28% lower" for -28
    if (pct) { add(body + '%', 'exact'); add(body + ' %', 'exact'); add(body + ' percent', 'exact'); }
    if (isFinite(n) && Math.abs(n) >= 1000 && !body.includes('.')) add(n.toLocaleString('en-US'), 'format');
    if (pct && isFinite(n)) add(String(+(n / 100).toFixed(6)), 'converted');
    else if (isFinite(n) && n > 0 && n < 1) add(String(+(n * 100).toFixed(4)) + '%', 'converted');
    return out;
  }

  function splitSentences(text) {
    return String(text).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z(\[])/).filter(Boolean);
  }

  const STOP = new Set(('the of and for with from that this was were are not but all any per than into over under between after before during mean median ' +
    'rate value level fraction percent total each its their our his her has have had can may might will would should one two three four').split(' '));
  function keywords(quantity) {
    const seen = new Set(), out = [];
    String(quantity || '').toLowerCase().split(/[^a-z0-9]+/).forEach(t => {
      if (t.length < 3 || STOP.has(t) || /^\d+$/.test(t)) return;
      const stem = t.replace(/(ing|ed|es|s)$/, '');
      if (stem.length >= 3 && !seen.has(stem)) { seen.add(stem); out.push(stem); }
    });
    return out;
  }

  // Search `text` for the number; score how well the surrounding sentences mention the quantity's words.
  function findNumber(text, value, quantity) {
    const variants = numberVariants(value);
    const sents = splitSentences(text);
    const kw = keywords(quantity);
    const hits = [];
    sents.forEach((sent, i) => {
      variants.forEach(v => {
        const re = new RegExp('(?<!\\d)(?<!\\d[.,])' + escRe(v.text) + '(?!\\d)(?!\\.\\d)(?!,\\d)', 'g');
        let m;
        while ((m = re.exec(sent))) {
          const win = (sents[i - 1] || '') + ' ' + sent + ' ' + (sents[i + 1] || '');
          const low = win.toLowerCase();
          const score = kw.length ? kw.filter(k => low.includes(k)).length / Math.min(kw.length, 4) : null;
          hits.push({ snippet: sent, start: m.index, end: m.index + m[0].length, kind: v.kind, variant: v.text, score: score === null ? null : Math.min(1, score) });
        }
      });
    });
    hits.sort((a, b) => ((b.score ?? 0.5) - (a.score ?? 0.5)) || (a.kind === 'exact' ? -1 : 1));
    return { found: hits.length > 0, count: hits.length, best: hits[0] || null, keywords: kw };
  }

  function stripXml(xml) {
    return String(xml).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x?[0-9a-f]+;/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  // ---- checks vs stated evidence -----------------------------------------
  // row.check = { abstract:{fetched,found,best,count}, fulltext:{searched,found,best,count}, retracted, error }
  function flags(row) {
    const out = [], c = row.check, ev = row.evidence;
    if (row.source && !parseSource(row.source)) { out.push({ level: 'warn', text: 'Could not recognise the source identifier. Use a DOI, PMID, PMCID or a PubMed/doi.org link.' }); return out; }
    if (!row.source) { if (ev !== 'assumed' && ev !== 'unverified') out.push({ level: 'warn', text: 'No source recorded, yet evidence is "' + evidenceLabel(ev) + '".' }); return out; }
    if (!c) return out;
    if (c.error) out.push({ level: 'info', text: 'Automatic check failed: ' + c.error + '. Check the identifier or try again.' });
    if (c.retracted) out.push({ level: 'alert', text: 'The cited paper is marked retracted. Check before using this number.' });
    const inAbs = c.abstract && c.abstract.found, inFt = c.fulltext && c.fulltext.found;
    if (ev === 'read_abstract' && c.abstract && c.abstract.fetched && !inAbs) out.push({ level: 'warn', text: 'Marked "abstract only" but the number is not in the abstract.' });
    if (ev === 'read_fulltext' && c.fulltext && c.fulltext.searched && !inFt) out.push({ level: 'warn', text: 'Marked "full text" but the number was not found in the open full text.' });
    if (c.fulltext && c.fulltext.failed) out.push({ level: 'info', text: 'The open full text could not be fetched (' + c.fulltext.reason + '). Europe PMC\'s full-text service is sometimes slow. Press Recheck to try again.' });
    else if (ev === 'read_fulltext' && !(c.fulltext && (c.fulltext.searched || c.fulltext.pending)) && !inAbs) out.push({ level: 'info', text: 'Full text is not open access, so this cannot be checked automatically.' });
    const best = (inAbs && c.abstract.best) || (inFt && c.fulltext.best);
    if (best && best.score !== null && best.score < 0.5) out.push({ level: 'warn', text: 'The number appears, but the surrounding text barely mentions your quantity. Confirm it is the same quantity.' });
    if (best && best.kind === 'converted') out.push({ level: 'info', text: 'Matched only after converting between fraction and percent.' });
    if ((ev === 'assumed' || ev === 'unverified') && (inAbs || inFt)) out.push({ level: 'info', text: 'Number found in the cited paper; consider upgrading the evidence level.' });
    return out;
  }

  function checkStatus(row) {
    const c = row.check; if (!row.source) return 'nosource'; if (!parseSource(row.source)) return 'badid'; if (!c) return 'unchecked';
    if (c.error && !(c.abstract && c.abstract.fetched)) return 'error';
    if ((c.abstract && c.abstract.found) || (c.fulltext && c.fulltext.found)) return 'found';
    if (c.fulltext && c.fulltext.failed) return 'ftfail';
    if ((c.fulltext && c.fulltext.searched) || (c.abstract && c.abstract.fetched)) return (c.fulltext && c.fulltext.searched) ? 'notfound' : 'notinabstract';
    return 'unchecked';
  }

  // ---- export / import ---------------------------------------------------
  const COLS = ['id', 'quantity', 'value', 'unit', 'source', 'citation', 'location', 'evidence', 'used_in_model', 'auto_check', 'note'];
  const STATUS_TEXT = { found: 'found in text', notfound: 'not found in open full text', notinabstract: 'not in abstract (full text not open)', unchecked: 'not checked', nosource: 'no source', badid: 'unrecognised identifier', ftfail: 'not in abstract; full text unavailable', error: 'check failed' };
  const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rowRecord = r => ({ id: r.id, quantity: r.quantity, value: r.value, unit: r.unit || '', source: r.source || '', citation: r.citation || '', location: r.location || '',
    evidence: r.evidence, used_in_model: r.used ? 'yes' : 'no', auto_check: STATUS_TEXT[checkStatus(r)], note: r.note || '' });
  const toCSV = rows => [COLS.join(',')].concat(rows.map(r => { const o = rowRecord(r); return COLS.map(c => csvCell(o[c])).join(','); })).join('\n') + '\n';

  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    const s = String(text).replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
      else cell += ch;
    }
    row.push(cell); if (row.some(x => x !== '')) rows.push(row);
    if (!rows.length) return [];
    const head = rows[0].map(h => h.trim().toLowerCase());
    return rows.slice(1).map(r => { const o = {}; head.forEach((h, i) => { o[h] = (r[i] || '').trim(); }); return o; });
  }

  function mapEvidence(s) {
    const t = String(s || '').toLowerCase().replace(/[\s-]+/g, '_');
    if (EVIDENCE_KEYS.includes(t)) return t;
    if (/fulltext|full_text/.test(t)) return t.includes('agent') ? 'secondary' : 'read_fulltext';
    if (/abstract/.test(t)) return 'read_abstract';
    if (/agent|summary|secondary|snippet/.test(t)) return 'secondary';
    if (/figure/.test(t)) return 'figure_only';
    if (/assum/.test(t)) return 'assumed';
    return 'unverified';
  }
  const uid = () => 'r' + Math.random().toString(36).slice(2, 9);
  function fromRecords(recs) {
    const pick = (o, ...names) => { for (const n of names) if (o[n] !== undefined && o[n] !== '') return o[n]; return ''; };
    return recs.map(o => {
      const spread = pick(o, 'spread');
      return { id: uid(), quantity: pick(o, 'quantity', 'parameter', 'name'), value: pick(o, 'value', 'number'), unit: pick(o, 'unit', 'units'),
        source: pick(o, 'source', 'pmid_or_doi', 'doi', 'pmid', 'source_id'), citation: pick(o, 'citation', 'paper'),
        location: pick(o, 'location', 'location_in_source'), evidence: mapEvidence(pick(o, 'evidence', 'read_status', 'status')),
        used: /^(y|yes|true|1)/i.test(pick(o, 'used_in_model', 'used')), note: [pick(o, 'note', 'notes'), spread ? 'spread: ' + spread : ''].filter(Boolean).join('; '), check: null };
    }).filter(r => r.quantity || r.value);
  }

  const mdCell = s => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  function toMarkdown(rows) {
    const h = ['Quantity', 'Value', 'Source', 'Location', 'Evidence', 'Auto-check'];
    return '| ' + h.join(' | ') + ' |\n|' + h.map(() => '---').join('|') + '|\n' + rows.map(r => '| ' + [r.quantity, r.value + (r.unit ? ' ' + r.unit : ''), r.citation || r.source, r.location, evidenceLabel(r.evidence), STATUS_TEXT[checkStatus(r)]].map(mdCell).join(' | ') + ' |').join('\n') + '\n';
  }
  const texEsc = s => String(s == null ? '' : s).replace(/[\\&%$#_{}~^]/g, c => ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }[c] || '\\' + c));
  function toLaTeX(rows) {
    return '\\begin{tabular}{p{4cm}p{2cm}p{4cm}p{2.5cm}}\n\\toprule\nQuantity & Value & Source & Evidence \\\\\n\\midrule\n' +
      rows.map(r => [r.quantity, r.value + (r.unit ? ' ' + r.unit : ''), r.citation || r.source, evidenceLabel(r.evidence)].map(texEsc).join(' & ') + ' \\\\').join('\n') + '\n\\bottomrule\n\\end{tabular}\n';
  }

  function summary(rows) {
    const n = rows.length, by = {}; EVIDENCE_KEYS.forEach(k => by[k] = 0); rows.forEach(r => by[r.evidence] = (by[r.evidence] || 0) + 1);
    const found = rows.filter(r => checkStatus(r) === 'found').length;
    const warned = rows.filter(r => flags(r).some(f => f.level === 'warn' || f.level === 'alert')).length;
    const p = k => by[k] + ' (' + (n ? Math.round(100 * by[k] / n) : 0) + '%)';
    const text = n === 0 ? 'No inputs logged.' :
      'Input provenance. We logged ' + n + ' numerical inputs with their sources and evidence level. ' + p('read_fulltext') + ' were read in full text, ' + p('read_abstract') + ' in the abstract only, ' +
      p('secondary') + ' from secondary sources or summaries, ' + p('figure_only') + ' from figures without digitisation, ' + p('assumed') + ' were assumptions without a source, and ' + p('unverified') + ' remain unverified. ' +
      'For ' + found + ' inputs the number was located automatically in the cited abstract or open full text, and ' + warned + ' carried a warning (evidence level inconsistent with what was found, weak context, or retraction).';
    return { n, by, found, warned, text };
  }

  // ---- share links -------------------------------------------------------
  const b64 = bytes => { if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64'); let s = ''; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s); };
  const unb64 = str => { if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(str, 'base64')); const s = atob(str); return Uint8Array.from(s, c => c.charCodeAt(0)); };
  const slim = rows => rows.map(r => ({ q: r.quantity, v: r.value, u: r.unit, s: r.source, c: r.citation, l: r.location, e: r.evidence, m: r.used ? 1 : 0, n: r.note }));
  const unslim = a => a.map(r => ({ id: uid(), quantity: r.q || '', value: r.v || '', unit: r.u || '', source: r.s || '', citation: r.c || '', location: r.l || '', evidence: EVIDENCE_KEYS.includes(r.e) ? r.e : 'unverified', used: !!r.m, note: r.n || '', check: null }));
  const toB64Url = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromB64Url = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  function encodeRows(rows) { return toB64Url(new TextEncoder().encode(JSON.stringify(slim(rows)))); }
  function decodeRows(str) { return unslim(JSON.parse(new TextDecoder().decode(fromB64Url(str)))); }

  return { EVIDENCE, EVIDENCE_KEYS, evidenceLabel, parseSource, numberVariants, splitSentences, keywords, findNumber, stripXml, flags, checkStatus, STATUS_TEXT,
    toCSV, parseCSV, fromRecords, mapEvidence, toMarkdown, toLaTeX, summary, encodeRows, decodeRows, toB64Url, fromB64Url, uid };
});
