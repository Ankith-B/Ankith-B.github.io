const T = require('./lib.js'), N = require('./net.js'); const cache = new Map();
const cases = [
  ['Lowest donor chimerism without symptoms', '26%', 'PMID 28882446', 'read_abstract'],
  ['Patients in cohort', '95', '28882446', 'read_abstract'],
  ['Donor HbS fraction twin', '44.6', 'PMC7193509', 'read_fulltext'],
  ['HbS patient 2 at myeloid chimerism 5.4%', '68.1', '10.3324/haematol.2019.227561', 'read_fulltext'],
  ['Recipient RBC lifetime', '6.22', '10.1182/blood-2017-03-772392', 'read_fulltext'],
  ['Exa-cel patients VOC-free', '97%', '38661449', 'read_abstract'],
  ['Wrong number on purpose', '31', '28882446', 'read_abstract'],
  ['Bad source', '1', '99999999999', 'read_abstract'],
];
(async () => { for (const [q, v, s, ev] of cases) { const row = { quantity: q, value: v, source: s, evidence: ev };
  await N.runCheck(row, cache); const b = row.check && ((row.check.abstract && row.check.abstract.best) || (row.check.fulltext && row.check.fulltext.best));
  console.log(T.checkStatus(row).padEnd(14), (row.citation || '').padEnd(40), '|', q.slice(0, 32).padEnd(32), v.padEnd(6), b ? 'score=' + (b.score === null ? '-' : b.score.toFixed(2)) + ' "' + b.snippet.slice(0, 70) + '…"' : '', '\n    flags:', JSON.stringify(T.flags(row).map(f => f.level + ': ' + f.text.slice(0, 60))), row.check && row.check.error ? 'ERR ' + row.check.error : ''); } })();
