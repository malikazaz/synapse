import {DOMAINS} from './shared/quiz.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const percent=n=>n==null?'—':Number(n.toFixed(1))+'%';
const options=values=>values.map(v=>'<option>'+esc(v)+'</option>').join('');
const titles=values=>[...new Set(values.filter(Boolean))].sort();
function snapshotCard(data){
  const s=data.lastSnapshot;
  if(!s)return '<section class="card padded"><h2>Latest snapshot</h2><p>Your weekly dashboard figures will appear here after the first sync.</p></section>';
  return `<section class="card padded"><h2>Latest snapshot</h2><small>${esc(s.capturedAt.slice(0,10))} · first attempts</small>
    <p><strong>${percent(s.overallPct)}</strong> overall · ${s.overallAnswered} answered · percentile ${s.percentile??'—'} · peer average ${percent(s.peerAvgPct)}</p>
    <div class="ext-bars">${data.drift.map(d=>`<div><strong>${esc(d.category)}</strong><span>${percent(d.snapshotPct)} on Passmedicine</span>
    <progress max="100" value="${d.snapshotPct??0}" aria-label="${esc(d.category)} snapshot percentage"></progress>
    <small>Imported ${percent(d.computedPct)} · ${d.firstAttempts} of ${d.snapshotAnswered??'unknown'} first attempts · ${d.delta==null?'No comparison yet':(d.delta>0?'+':'')+d.delta+' pp'}${d.complete?'':' · incomplete comparison'}</small></div>`).join('')}</div></section>`;
}
export async function renderExternal(panel,app){
  if(!app.actor)throw new Error('Sign in to review your Passmedicine history.');
  const [data,topics]=await Promise.all([app.api('external/review'),app.api('topics')]);
  const byId=new Map(topics.map(t=>[t.id,t])),get=id=>panel.querySelector('#'+id);
  const categories=titles(data.questions.map(q=>q.category)),settings=app.externalFilters??{};
  panel.innerHTML=`<h1>Passmedicine</h1><p>${data.totalQuestions} questions · ${data.totalAttempts} attempts · ${data.unconfirmedMappings} proposed mappings</p>
    ${snapshotCard(data)}<section class="card padded"><h2>Review mappings</h2>
    <label><input id="pmTrust" type="checkbox" ${data.trustPassmedicineTags!==false?'checked':''}> Trust Passmedicine tags</label>
    <p class="fine-print">Allow official tag corrections to replace confirmed suggestions. Hand-edited mappings stay locked.</p>
    <label><input type="checkbox" id="pmDiff"> Differs from Passmed tag</label>
    <button class="btn secondary" id="pmResetAll"></button><p role="status" id="pmTagMessage"></p>
    <div class="curriculum-filters"><label>Category<select id="pmCategory"><option value="">All categories</option>${options(categories)}</select></label>
    <label>Subcategory<select id="pmSub"></select></label><label>Mapping status<select id="pmStatus"><option value="">All statuses</option>${options(['unmapped','proposed','confirmed','rejected'])}</select></label>
    <label>Confidence<select id="pmConfidence"><option value="">All confidence levels</option><option value="low">Below 80%</option><option value="high">80% or more</option></select></label></div>
    <details><summary>Bulk confirmation</summary><label>Minimum confidence (%) <input id="pmThreshold" type="number" min="0" max="100" step="1" value="80"></label>
    <button class="btn secondary" id="pmBulk"></button></details><p id="pmCount" role="status"></p><div id="pmRows"></div>
    <div class="row"><button class="btn secondary" id="pmPrev">Previous</button><button class="btn secondary" id="pmNext">Next</button></div>
    <datalist id="pmTopics">${topics.map(t=>`<option value="${esc(t.id)}">${esc(t.label)} · ${esc(t.type)}</option>`).join('')}</datalist></section>`;
  let page=settings.page??0,bulk=[],busy=false;
  const resettable=data.questions.filter(q=>q.canReset);
  get('pmDiff').checked=!!settings.differences;
  get('pmResetAll').textContent='Reset all to Passmed tags ('+resettable.length+')';
  get('pmResetAll').disabled=!resettable.length||data.trustPassmedicineTags===false;
  async function changeTags(path,payload){
    if(busy)return;busy=true;panel.inert=true;
    try{const result=await app.api(path,{requestId:crypto.randomUUID(),...payload});await app.show('passmedicine');app.notify?.(result.changed==null?'Preference saved.':result.changed+' mapping changes saved.');}
    catch(e){get('pmTagMessage').textContent=e.message;get('pmTrust').checked=data.trustPassmedicineTags!==false;}
    finally{panel.inert=false;busy=false;}
  }
  function reset(questions){
    if(questions.length&&window.confirm('Apply the stored Passmedicine tags to '+questions.length+' question(s) and recalculate progress? Previous confirmed mappings will be kept in history.')){
      return changeTags('external/reset-tags',{questions:questions.map(q=>({externalQuestionId:q.externalQuestionId,version:q.resetVersion}))});
    }
  }
  get('pmTrust').onchange=()=>changeTags('external/trust',{enabled:get('pmTrust').checked});
  get('pmResetAll').onclick=()=>reset(resettable);
  const entries=data.questions.flatMap(q=>q.mappings.length?q.mappings.map(m=>({q,m})): [{q,m:null}]);
  for(const id of ['pmCategory','pmStatus','pmConfidence','pmThreshold'])if(settings[id]!=null)get(id).value=settings[id];
  function subcategories(){const subs=titles(data.questions.filter(q=>!get('pmCategory').value||q.category===get('pmCategory').value).map(q=>q.subcategory));get('pmSub').innerHTML='<option value="">All subcategories</option>'+options(subs);}
  subcategories();get('pmSub').value=settings.pmSub??'';
  function decision({q,m},action,topicId=m?.synapse_topic_id,domain=m?.domain){
    const changed=topicId!==m?.synapse_topic_id;
    return {externalQuestionId:q.externalQuestionId,topicId,domain,confidence:changed?1:m.confidence,role:m?.role??'primary',
      ukmlaCondition:changed?null:m.ukmla_condition,ukmlaPresentation:changed?null:m.ukmla_presentation,
      previousTopicId:m?.synapse_topic_id,revision:m?.revision??null,action};
  }
  async function submit(decisions){
    if(busy)return;busy=true;get('pmRows').inert=true;get('pmBulk').disabled=true;
    try{await app.api('external/decisions',{requestId:crypto.randomUUID(),decisions});await app.show('passmedicine');}
    catch(e){get('pmRows').inert=false;get('pmCount').textContent=e.message;get('pmBulk').disabled=!bulk.length;}
    finally{busy=false;}
  }
  function row(entry){
    const {q,m}=entry,t=byId.get(m?.synapse_topic_id),el=document.createElement('details');el.className='ext-review-row';
    el.innerHTML=`<summary><strong>${esc(q.topicTitle)}</strong><small>${esc(q.category)} · #${esc(q.externalQuestionId)} · ${esc(m?.status??'unmapped')}${m?' · '+percent(m.confidence*100):''}</small><span>${t?esc(t.label)+' · '+esc(m.domain)+' · '+m.role:'Choose a UKMLA topic'}</span></summary>`;
    const tags=q.sourceTags;
    const provenance=document.createElement('small');provenance.textContent=m?.legacy_review?'Earlier review · authorship unverified · locked':m?.source==='user'?'Your mapping · locked':m?.source==='passmed_tag'?'Passmedicine mapping':'Suggested mapping';
    el.firstElementChild.append(provenance);
    const tagLabel=document.createElement('small');
    tagLabel.textContent=tags?[['Conditions',tags.conditions],['Presentations',tags.presentations],['AOCP/AOPK',tags.aocp_aopk]].filter(([,v])=>v?.length).map(([k,v])=>k+' · '+v.join(', ')).join(' / ')||'No catalogue tags in this capture':'Passmedicine tags awaiting import';
    el.firstElementChild.append(tagLabel);
    if(m?.legacy_review&&m.status==='confirmed'){
      const verify=document.createElement('button');verify.className='btn secondary';verify.textContent='I accepted this suggestion unchanged';
      verify.onclick=()=>{if(window.confirm('Allow trusted Passmedicine tags to correct this legacy suggestion? Keep it locked if you edited it yourself.'))changeTags('external/legacy-origin',{externalQuestionId:q.externalQuestionId,revision:m.revision,acceptedUnchanged:true});};
      el.append(verify);
    }
    if(q.resolved?.unknown?.length){const warning=document.createElement('small');warning.textContent='Catalogue match needed · '+q.resolved.unknown.join(', ');el.firstElementChild.append(warning);}
    if(q.canReset&&m?.role==='primary'){
      const button=document.createElement('button');button.className='btn secondary';button.textContent='Reset to Passmed tag';button.disabled=data.trustPassmedicineTags===false;button.onclick=()=>reset([q]);el.append(button);
    }
    el.ontoggle=async()=>{
      if(!el.open||el.querySelector('form'))return;
      const form=document.createElement('form');el.append(form);
      form.innerHTML=`<div class="pm-detail" role="status">Loading question…</div>
        <label>UKMLA topic ID <input list="pmTopics" required value="${esc(m?.synapse_topic_id)}"></label>
        <label>Domain <select required><option value="">Choose domain</option>${options(DOMAINS)}</select></label>
        <button class="btn">Confirm mapping</button> ${m&&m.status!=='rejected'?'<button type="button" class="btn secondary">Reject mapping</button>':''}<p role="status"></p>`;
      const select=form.querySelector('select');select.value=m?.domain??'';
      form.onsubmit=e=>{e.preventDefault();const id=form.querySelector('input').value.trim();if(!byId.has(id)){form.lastElementChild.textContent='Select a topic ID from the UKMLA catalogue.';return;}submit([decision(entry,'confirm',id,select.value)]);};
      const reject=form.querySelector('[type=button]');if(reject)reject.onclick=()=>submit([decision(entry,'reject')]);
      const detail=form.querySelector('.pm-detail');
      try{
        const info=await app.api('external/question?id='+encodeURIComponent(q.externalQuestionId));
        detail.innerHTML=`<p>${esc(info.stem??'Question text unavailable.')}</p>${info.options?'<ul>'+Object.entries(info.options).map(([k,v])=>'<li>'+esc(k)+'. '+esc(v)+'</li>').join('')+'</ul>':''}
          <p>Correct answer <strong>${esc(info.correct_answer??'unknown')}</strong></p>${info.attempts.map(a=>`<p>${esc(a.answered_on)} · your answer ${esc(a.chosen_answer??'unknown')} · ${esc(a.result)}${a.score_den?' ('+a.score_num+'/'+a.score_den+')':''}${a.flagged?' · flagged':''}</p>`).join('')}
          <strong>${esc(info.explanation_heading)}</strong><p>${esc(info.explanation_snippet)}</p>`;
      }catch(e){detail.textContent=e.message;}
    };return el;
  }
  function draw(){
    const category=get('pmCategory').value,sub=get('pmSub').value,status=get('pmStatus').value,band=get('pmConfidence').value;
    const differences=get('pmDiff').checked;
    const filtered=entries.filter(({q,m})=>(!differences||q.different?.includes(m?.revision))&&(!category||q.category===category)&&(!sub||q.subcategory===sub)&&(!status||(m?.status??'unmapped')===status)&&(!band||(band==='high')===((m?.confidence??0)>=.8)));
    const threshold=get('pmThreshold'),valid=threshold.value!==''&&threshold.validity.valid;
    bulk=valid?filtered.filter(({m})=>m?.status==='proposed'&&m.confidence>=Number(threshold.value)/100).slice(0,500):[];
    get('pmBulk').textContent='Confirm '+bulk.length+' matching proposals';get('pmBulk').disabled=!bulk.length;
    page=Math.max(0,Math.min(page,Math.ceil(filtered.length/20)-1));
    get('pmCount').textContent=filtered.length?`${page*20+1}–${Math.min(page*20+20,filtered.length)} of ${filtered.length} mappings`:'No questions match these filters.';
    get('pmRows').replaceChildren(...filtered.slice(page*20,page*20+20).map(row));
    get('pmPrev').disabled=!page;get('pmNext').disabled=(page+1)*20>=filtered.length;
    app.externalFilters=Object.fromEntries(['pmCategory','pmSub','pmStatus','pmConfidence','pmThreshold'].map(id=>[id,get(id).value]));app.externalFilters.page=page;app.externalFilters.differences=differences;
  }
  get('pmDiff').onchange=()=>{page=0;draw();};
  get('pmBulk').onclick=()=>submit(bulk.map(e=>decision(e,'confirm')));
  get('pmPrev').onclick=()=>{page--;draw();};get('pmNext').onclick=()=>{page++;draw();};
  for(const id of ['pmCategory','pmSub','pmStatus','pmConfidence','pmThreshold'])get(id).oninput=()=>{if(id==='pmCategory')subcategories();page=0;draw();};
  draw();
}
export function conditionHeatmap(topics,source){
  const conditions=topics.filter(t=>t.type==='Condition');
  const data=conditions.map(t=>{
    const n=t.coverageBySource?.native??{seen:0,correct:0},e=t.coverageBySource?.external??{seen:0,correct:0};
    const v=source==='native'?n:source==='external'?e:{seen:n.seen+e.seen,correct:n.correct+e.correct};
    return {label:t.label,...v};
  });
  return `<p>${data.filter(t=>t.seen).length} seen · ${data.filter(t=>t.correct).length} with a correct answer · ${data.filter(t=>!t.seen).length} untested</p>
    <div class="ext-heat">${data.map(t=>`<div data-level="${t.seen>=5?'many':t.seen?'some':'none'}"><strong>${esc(t.label)}</strong><small>${t.seen} seen · ${t.correct} correct</small></div>`).join('')}</div>`;
}
