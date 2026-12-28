/* Traced network layer. Talks only to Europe PMC and Crossref, for the identifiers the user enters. MIT licence. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lib.js'));
  else root.TracedNet = factory(root.Traced);
})(typeof self !== 'undefined' ? self : this, function (T) {
  'use strict';
  const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';

  async function getJSON(url, ms) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 20000);
    try { const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  const plain = s => T.stripXml(s || '');

  async function fromEuropePMC(src) {
    const q = src.type === 'pmid' ? 'EXT_ID:' + src.id + ' AND SRC:MED' : src.type === 'pmcid' ? 'PMCID:' + src.id : 'DOI:"' + src.id + '"';
    const j = await getJSON(EPMC + '/search?query=' + encodeURIComponent(q) + '&resultType=core&format=json');
    const r = (j.resultList && j.resultList.result || [])[0]; if (!r) return null;
    const types = (r.pubTypeList && r.pubTypeList.pubType) || [];
    const first = (r.authorString || '').split(',')[0].replace(/\.$/, '');
    return { title: plain(r.title), abstract: plain(r.abstractText), pmcid: r.pmcid || '', isOA: r.isOpenAccess === 'Y', doi: r.doi || '',
      retracted: types.some(t => /retracted publication/i.test(t)) || /^retracted\b/i.test(plain(r.title)),
      citation: [first && (first + (/,/.test(r.authorString) ? ' et al.' : '')), r.pubYear, (r.journalInfo && r.journalInfo.journal && (r.journalInfo.journal.medlineAbbreviation || r.journalInfo.journal.isoabbreviation)) || r.journalTitle].filter(Boolean).join(' · ') };
  }
  async function fromCrossref(doi) {
    const j = await getJSON('https://api.crossref.org/works/' + encodeURIComponent(doi));
    const m = j.message || {}; const a = (m.author || [])[0];
    const yr = m.issued && m.issued['date-parts'] && m.issued['date-parts'][0] && m.issued['date-parts'][0][0];
    return { title: plain((m.title || [])[0]), abstract: plain(m.abstract), pmcid: '', isOA: false, doi,
      retracted: (m['updated-by'] || []).some(u => /retraction/i.test(u.type || '')),
      citation: [a && ((a.family || a.name || '') + ((m.author || []).length > 1 ? ' et al.' : '')), yr, (m['container-title'] || [])[0]].filter(Boolean).join(' · ') };
  }
  // Cache promises, not values, so rows citing the same paper share one request.
  function memo(cache, key, fn) { if (!cache) return fn(); if (cache.has(key)) return cache.get(key); const p = fn(); cache.set(key, p); p.catch(() => cache.delete(key)); return p; }
  function getMeta(src, cache) {
    return memo(cache, src.type + ':' + src.id, async () => {
      let meta = null, epmcErr = null;
      try { meta = await fromEuropePMC(src); } catch (e) { epmcErr = e; }
      if (!meta && src.type === 'doi') meta = await fromCrossref(src.id);
      if (!meta) throw epmcErr || new Error('Source not found');
      return meta;
    });
  }
  function getFullText(pmcid, cache) {
    return memo(cache, 'ft:' + pmcid, async () => {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 70000);
      try { const r = await fetch(EPMC + '/' + pmcid + '/fullTextXML', { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status);
        return T.stripXml(await r.text()); }
      catch (e) { throw new Error(/abort|load failed|network/i.test(e.message) ? 'timed out or connection dropped' : e.message); }
      finally { clearTimeout(t); }
    });
  }

  async function runCheck(row, cache, onUpdate) {
    const src = T.parseSource(row.source);
    if (!src) { row.check = null; return row; }
    const c = { checkedAt: new Date().toISOString() };
    try {
      const meta = await getMeta(src, cache);
      row.citation = row.citation || meta.citation; row.title = meta.title; row.openAccess = meta.isOA;
      c.retracted = meta.retracted;
      c.abstract = { fetched: !!meta.abstract, found: false };
      if (meta.abstract) { const r = T.findNumber(meta.abstract, row.value, row.quantity); Object.assign(c.abstract, { found: r.found, best: r.best, count: r.count }); }
      c.fulltext = { searched: false };
      row.check = c; if (onUpdate) onUpdate();           // show the abstract result before the slow full-text step
      if (!c.abstract.found && meta.pmcid && meta.isOA) {
        c.fulltext = { searched: false, pending: true }; if (onUpdate) onUpdate();
        try { const r = T.findNumber(await getFullText(meta.pmcid, cache), row.value, row.quantity); c.fulltext = { searched: true, found: r.found, best: r.best, count: r.count }; }
        catch (e) { c.fulltext = { searched: false, failed: true, reason: e.message }; }
      }
    } catch (e) { c.error = String(e.message || e).slice(0, 160); }
    row.check = c; return row;
  }
  return { getMeta, getFullText, runCheck };
});
