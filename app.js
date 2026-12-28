(function(){
'use strict';
var API='https://www.ebi.ac.uk/europepmc/webservices/rest/search';
var $=function(i){return document.getElementById(i)};
var st={cursor:null,total:0,query:'',loaded:0,busy:false,seq:0};
var shelf=[];var cache={};
try{shelf=JSON.parse(localStorage.getItem('bioshelf')||'[]')}catch(e){}
function persist(){try{localStorage.setItem('bioshelf',JSON.stringify(shelf))}catch(e){}$('cnt').textContent=shelf.length}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function key(r){return r.source+':'+r.id}
function norm(r){
  var types=(r.pubTypeList&&r.pubTypeList.pubType)||[];
  var urls=(r.fullTextUrlList&&r.fullTextUrlList.fullTextUrl)||[];
  var free=urls.filter(function(u){return u.availabilityCode==='OA'||u.availabilityCode==='F'});
  var pick=free.filter(function(u){return u.documentStyle==='html'||u.site==='Europe_PMC'})[0]||free[0];
  var j=r.journalInfo&&r.journalInfo.journal;
  return{key:key(r),id:r.id,source:r.source,pmid:r.pmid,pmcid:r.pmcid,doi:r.doi,
    title:(r.title||'Untitled').replace(/<[^>]+>/g,'').replace(/\.$/,''),
    authors:r.authorString||'',journal:(j&&(j.isoabbreviation||j.title))||r.bookOrReportDetails&&r.bookOrReportDetails.publisher||'',
    year:r.pubYear||'',cited:r.citedByCount||0,abstract:(r.abstractText||'').replace(/<\/?(h\d|p|br|sec|title)[^>]*>/gi,'\n').replace(/<[^>]+>/g,'').replace(/\n{2,}/g,'\n').trim(),
    retracted:types.indexOf('Retracted Publication')>=0,
    notice:types.indexOf('Retraction of Publication')>=0,
    preprint:r.source==='PPR',review:types.indexOf('Review')>=0||types.indexOf('review-article')>=0,
    free:r.isOpenAccess==='Y'||free.length>0,freeUrl:pick&&pick.url,
    data:r.hasData==='Y'||r.hasDbCrossReferences==='Y'||r.hasTMAccessionNumbers==='Y',
    vol:r.journalInfo&&r.journalInfo.volume||'',issue:r.journalInfo&&r.journalInfo.issue||'',pages:r.pageInfo||''};
}
function buildQuery(){
  var q=$('q').value.trim();if(!q)return null;
  var p=['('+q+')'];
  if($('oa').checked)p.push('OPEN_ACCESS:y');
  if($('rev').checked)p.push('PUB_TYPE:"Review"');
  if($('nopp').checked)p.push('NOT SRC:PPR');
  if($('norx').checked)p.push('NOT PUB_TYPE:"Retracted Publication"');
  var a=$('y1').value,b=$('y2').value;
  if(a||b)p.push('PUB_YEAR:['+(a||'1900')+' TO '+(b||'2100')+']');
  return p.join(' AND ');
}
function setHash(){
  var o=['q='+encodeURIComponent($('q').value.trim())];
  if($('oa').checked)o.push('oa=1');if($('rev').checked)o.push('rev=1');if($('nopp').checked)o.push('nopp=1');
  if(!$('norx').checked)o.push('rx=1');if($('sort').value)o.push('sort='+encodeURIComponent($('sort').value));
  if($('y1').value)o.push('y1='+$('y1').value);if($('y2').value)o.push('y2='+$('y2').value);
  try{history.replaceState(null,'','#'+o.join('&'))}catch(e){}
}
function readHash(){
  var h=location.hash.replace(/^#/,'');if(!h)return false;
  var m={};h.split('&').forEach(function(s){var i=s.indexOf('=');if(i>0)try{m[s.slice(0,i)]=decodeURIComponent(s.slice(i+1))}catch(e){}});
  if(!m.q)return false;
  $('q').value=m.q;$('oa').checked=m.oa==='1';$('rev').checked=m.rev==='1';$('nopp').checked=m.nopp==='1';
  $('norx').checked=m.rx!=='1';$('sort').value=m.sort||'';if($('sort').value!==(m.sort||''))$('sort').value='';
  $('y1').value=/^\d{4}$/.test(m.y1||'')?m.y1:'';$('y2').value=/^\d{4}$/.test(m.y2||'')?m.y2:'';
  return true;
}
function search(more){
  var q=more?st.query:buildQuery();if(!q)return;
  if(more&&!st.cursor)return;
  if(!more){st.query=q;st.cursor='*';st.loaded=0;$('list').textContent='';$('empty').hidden=true;setHash();showTab('s')}
  var my=++st.seq;st.busy=true;$('more').hidden=true;
  $('status').className='status';$('status').textContent=more?'Loading more…':'Searching…';
  var url=API+'?query='+encodeURIComponent(q)+'&resultType=core&pageSize=10&format=json&cursorMark='+encodeURIComponent(st.cursor)+($('sort').value?'&sort='+encodeURIComponent($('sort').value):'');
  var tries=0;
  (function attempt(){
    tries++;
    var ctl=new AbortController();var to=setTimeout(function(){ctl.abort()},75000);
    var slow=setTimeout(function(){if(my===st.seq)$('status').textContent='Still searching. The free Europe PMC service is slow right now, this can take up to a minute…'},6000);
    fetch(url,{signal:ctl.signal}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()}).then(function(d){
      clearTimeout(to);clearTimeout(slow);if(my!==st.seq)return;
      var rs=(d.resultList&&d.resultList.result)||[];st.total=d.hitCount||0;st.cursor=d.nextCursorMark;
      rs.map(norm).forEach(function(p){cache[p.key]=p;$('list').appendChild(card(p))});
      st.loaded+=rs.length;st.busy=false;
      $('status').className='status';
      $('status').textContent=st.total?('Showing '+st.loaded.toLocaleString()+' of '+st.total.toLocaleString()+' papers'):'No papers found. Try fewer or broader words, or remove filters.';
      $('more').textContent='Load more';$('more').hidden=!(st.loaded<st.total&&rs.length&&st.cursor);
    }).catch(function(e){
      clearTimeout(to);clearTimeout(slow);if(my!==st.seq)return;
      if(tries<2){$('status').textContent='Retrying…';return attempt()}
      st.busy=false;$('status').className='status err';
      $('status').textContent=(e.name==='AbortError'?'The search timed out.':'Search failed ('+e.message+').')+' Europe PMC may be busy. If your query uses quotes or brackets, check they are balanced.';
      $('more').textContent='Retry';$('more').hidden=false;
    });
  })();
}
function citeLine(p){return p.authors+' '+p.title+'. '+(p.journal?p.journal+'. ':'')+p.year+(p.doi?'. doi:'+p.doi:'')+(p.pmid?'. PMID:'+p.pmid:'')}
function card(p,inShelf){
  var li=el('li','p');
  var h=el('h3');var a=el('a',null,p.title);a.href=p.doi?'https://doi.org/'+p.doi:p.pmid?'https://pubmed.ncbi.nlm.nih.gov/'+p.pmid+'/':'https://europepmc.org/article/'+p.source+'/'+p.id;
  a.target='_blank';a.rel='noopener';h.appendChild(a);li.appendChild(h);
  var m=el('div','meta');var au=p.authors.length>110?p.authors.slice(0,110).replace(/,[^,]*$/,'')+', et al.':p.authors;
  m.appendChild(document.createTextNode(au+' '));var ji=el('i',null,[p.journal,p.year].filter(Boolean).join(' '));m.appendChild(ji);li.appendChild(m);
  var bd=el('div','badges');
  if(p.retracted)bd.appendChild(el('span','b rx','RETRACTED'));
  if(p.notice)bd.appendChild(el('span','b pp','Retraction notice'));
  if(p.preprint)bd.appendChild(el('span','b pp','Preprint, not peer reviewed'));
  if(p.free)bd.appendChild(el('span','b free','Free full text'));
  if(p.review)bd.appendChild(el('span','b','Review'));
  if(p.data)bd.appendChild(el('span','b','Linked data'));
  if(p.cited)bd.appendChild(el('span','b','Cited '+p.cited.toLocaleString()+'×'));
  li.appendChild(bd);
  var ab=el('div','abs');ab.hidden=true;ab.textContent=p.abstract||'No abstract available.';li.appendChild(ab);
  var ac=el('div','act');
  var tb=el('button',null,'Abstract');tb.setAttribute('aria-expanded','false');
  tb.onclick=function(){ab.hidden=!ab.hidden;tb.setAttribute('aria-expanded',String(!ab.hidden));tb.textContent=ab.hidden?'Abstract':'Hide abstract'};ac.appendChild(tb);
  if(p.freeUrl){var f=el('a',null,'Read free');f.href=p.freeUrl;f.target='_blank';f.rel='noopener';ac.appendChild(f)}
  if(p.pmid){var pm=el('a',null,'PubMed');pm.href='https://pubmed.ncbi.nlm.nih.gov/'+p.pmid+'/';pm.target='_blank';pm.rel='noopener';ac.appendChild(pm)}
  var cb=el('button',null,'Copy citation');cb.onclick=function(){copy(citeLine(p),cb,'Copy citation')};ac.appendChild(cb);
  var sb=el('button',null);function lab(){var on=shelf.some(function(s){return s.key===p.key});sb.textContent=on?'✓ Saved':'Save';sb.className=on?'saved':''}
  lab();sb.onclick=function(){var i=shelf.findIndex(function(s){return s.key===p.key});if(i>=0)shelf.splice(i,1);else shelf.push(p);persist();lab();if(inShelf)renderShelf()};ac.appendChild(sb);
  li.appendChild(ac);return li;
}
function copy(t,btn,orig){
  function ok(){btn.textContent='Copied';setTimeout(function(){btn.textContent=orig},1200)}
  if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(ok,function(){prompt('Copy:',t)});else prompt('Copy:',t);
}
function renderShelf(){
  var l=$('slist');l.textContent='';
  if(!shelf.length){l.appendChild(el('li','status','Nothing saved yet. Press Save on any paper.'));return}
  shelf.forEach(function(p){l.appendChild(card(p,true))});
}
function showTab(w){
  var s=w==='shelf';$('results').hidden=s;$('shelf').hidden=!s;
  $('tSearch').className=s?'':'on';$('tShelf').className=s?'on':'';
  if(s){renderShelf();$('empty').hidden=true}else if(!st.query)$('empty').hidden=false;
}
function bibKey(p,i){var a=(p.authors.split(/[ ,]/)[0]||'anon').replace(/[^A-Za-z]/g,'');return a+p.year+(i+1)}
function esc(s){return String(s||'').replace(/[{}\\]/g,'')}
function exportAs(kind){
  var out='',ext=kind,mime='text/plain';
  if(kind==='bib'){out=shelf.map(function(p,i){return '@article{'+bibKey(p,i)+',\n  title={'+esc(p.title)+'},\n  author={'+esc(p.authors.replace(/\.$/,'').split(/,\s*/).join(' and '))+'},\n  journal={'+esc(p.journal)+'},\n  year={'+p.year+'}'+(p.vol?',\n  volume={'+p.vol+'}':'')+(p.pages?',\n  pages={'+p.pages+'}':'')+(p.doi?',\n  doi={'+p.doi+'}':'')+(p.pmid?',\n  pmid={'+p.pmid+'}':'')+'\n}'}).join('\n\n')}
  else if(kind==='ris'){ext='ris';out=shelf.map(function(p){var r=['TY  - JOUR','TI  - '+p.title];p.authors.replace(/\.$/,'').split(/,\s*/).forEach(function(a){if(a)r.push('AU  - '+a)});r.push('JO  - '+p.journal,'PY  - '+p.year);if(p.doi)r.push('DO  - '+p.doi);if(p.pmid)r.push('AN  - '+p.pmid);r.push('ER  - ');return r.join('\n')}).join('\n')}
  else if(kind==='csv'){mime='text/csv';var q=function(s){s=String(s==null?'':s);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
    out=['title,authors,journal,year,doi,pmid,cited_by,free_full_text,retracted,preprint'].concat(shelf.map(function(p){return [p.title,p.authors,p.journal,p.year,p.doi,p.pmid,p.cited,p.free,p.retracted,p.preprint].map(q).join(',')})).join('\n')}
  else{ext='txt';out=shelf.map(citeLine).join('\n\n')}
  var b=new Blob([out],{type:mime+';charset=utf-8'});var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='bioshelf.'+ext;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(a.href)},1000);
}
$('f').addEventListener('submit',function(e){e.preventDefault();search(false)});
['oa','rev','nopp','norx','sort','y1','y2'].forEach(function(i){$(i).addEventListener('change',function(){if($('q').value.trim())search(false)})});
$('more').onclick=function(){if(!st.busy)search(true)};
$('tSearch').onclick=function(){showTab('s')};$('tShelf').onclick=function(){showTab('shelf')};
document.querySelectorAll('[data-ex]').forEach(function(b){b.onclick=function(){if(!shelf.length){alert('Your shelf is empty.');return}exportAs(b.getAttribute('data-ex'))}});
$('clr').onclick=function(){if(shelf.length&&confirm('Remove all '+shelf.length+' saved papers?')){shelf=[];persist();renderShelf()}};
window.addEventListener('hashchange',function(){if(readHash())search(false)});
persist();if(readHash())search(false);
})();
