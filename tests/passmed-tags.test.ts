import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './database';
import {classifyLegacy,externalStatus,importExternal,mapExternal,resetTags,reviewList,saveTagTrust} from '../server/external';
import {progress} from '../server/store';
import {exportBackup,restoreBackup} from '../server/backup';
const actor={id:'learner',email:'learner@example.test'},id=()=>crypto.randomUUID(),bank={source:'passmedicine',sourceBank:'ukmla'};
const tags={conditions:['C149','Extra','C4'],presentations:['Joint pain'],aocp_aopk:['Assessment'],captured_at:'2026-11-26'};
const prop=(question:string,topic='C1')=>({externalQuestionId:question,topicId:topic,domain:'management',confidence:.97});
async function fixture(){
  const {env,db}=setup();
  db.exec("INSERT INTO topics(id,label,type) VALUES ('C149','Fractures','Condition'),('P123','Joint pain','Presentation'),('C3','Extra','Condition'),('C4','Another','Condition')");
  const items=['one','two'].map(externalQuestionId=>({externalQuestionId,category:'MSK',topicTitle:'Example',attempts:[{answeredOn:'2026-11-24',attemptNumber:1,result:'correct'}]}));
  await importExternal(env,actor,{...bank,requestId:id(),items});
  await mapExternal(env,actor,{requestId:id(),mappings:items.map(q=>prop(q.externalQuestionId))});
  const q=(await reviewList(env,actor)).questions;
  await mapExternal(env,actor,{requestId:id(),decisions:q.map(q=>({...prop(q.externalQuestionId),revision:q.mappings[0].revision,action:'confirm'}))},true);
  await importExternal(env,actor,{...bank,requestId:id(),items:items.map(q=>({externalQuestionId:q.externalQuestionId,source_tags:tags}))});
  return {env,db};
}
test('trusted tag supersession is validated, atomic, audited and recomputes competency',async()=>{
  const {env,db}=await fixture(),proposal={...prop('one','C149'),source:'passmed_tag',rationale:'Official condition tag'};
  const status=()=>externalStatus(env,actor,{source:'passmedicine'});
  assert.equal((await status()).mappingsDifferingFromSourceTags,2);
  const send=(m:any)=>mapExternal(env,actor,{requestId:id(),mappings:[m]});
  await assert.rejects(send({...proposal,topicId:'C1'}),/stored/);
  await assert.rejects(send({...proposal,rationale:'x'.repeat(501)}));
  await assert.rejects(send({...proposal,source:'assistant'}),/Only the user/);
  await saveTagTrust(env,actor,{requestId:id(),enabled:false});
  await assert.rejects(send(proposal),/is off/);
  await saveTagTrust(env,actor,{requestId:id(),enabled:true});
  await send(proposal);await send(proposal);
  const s=await status();assert.equal(s.supersededMappings,1);assert.equal(s.mappingsDifferingFromSourceTags,1);assert.equal(s.userLockedMappings,0);
  const history=db.prepare('select * from mapping_history').get()!;
  assert.equal(history.old_topic,'C1');assert.equal(history.old_domain,'management');assert.equal(history.old_source,'assistant');assert.ok(history.confirmed_at);assert.ok(history.replaced_at);assert.equal(history.reason,proposal.rationale);
  const scored=await progress(env,actor);assert.equal(scored.find(t=>t.id==='C1')!.evidenceCount,1);assert.equal(scored.find(t=>t.id==='C149')!.evidenceCount,1);
  const backup=await exportBackup(env,actor),other=setup();await restoreBackup(other.env,actor,backup);assert.deepEqual((await exportBackup(other.env,actor)).data,backup.data);
});
test('manual edits lock the mapping, including a domain-only change',async()=>{
  const {env}=await fixture();
  const q=(await reviewList(env,actor)).questions[0];
  await mapExternal(env,actor,{requestId:id(),decisions:[{...prop(q.externalQuestionId),domain:'safety',revision:q.mappings[0].revision,action:'confirm'}]},true);
  const req={...prop(q.externalQuestionId,'C149'),source:'passmed_tag'};
  await assert.rejects(mapExternal(env,actor,{requestId:id(),mappings:[req]}),/user locked/);
  await assert.rejects(resetTags(env,actor,{requestId:id(),questions:[{externalQuestionId:q.externalQuestionId,version:q.resetVersion}]}),/user locked/);
  assert.equal((await externalStatus(env,actor,{source:'passmedicine'})).userLockedMappings,1);
});
test('bulk reset is idempotent, applies presentation-only tags and saves multiple coverage-only conditions',async()=>{
  const {env,db}=await fixture();
  await importExternal(env,actor,{...bank,requestId:id(),items:[{externalQuestionId:'two',sourceTags:{...tags,conditions:[]}}]});
  const preview=await reviewList(env,actor),questions=preview.questions.map(q=>({externalQuestionId:q.externalQuestionId,version:q.resetVersion}));
  const d={requestId:id(),questions};await resetTags(env,actor,d);await resetTags(env,actor,d);
  assert.equal((await resetTags(env,actor,{...d,requestId:id()})).changed,0);
  const s=await externalStatus(env,actor,{source:'passmedicine'});assert.equal(s.supersededMappings,2);assert.equal(s.mappingsDifferingFromSourceTags,0);
  const p=await progress(env,actor);for(const topic of ['C149','P123'])assert.equal(p.find(t=>t.id===topic)!.evidenceCount,1);
  for(const topic of ['C3','C4']){const t=p.find(t=>t.id===topic)!;assert.equal(t.evidenceCount,0);assert.equal(t.coverageBySource.external.seen,1);}
  assert.equal(db.prepare('select count(*) n from mapping_history').get()!.n,2);
});
test('stale bulk preview cannot override newer tags, legacy rows need owner provenance',async()=>{
  const {env,db}=await fixture();const [q]= (await reviewList(env,actor)).questions;
  await importExternal(env,actor,{...bank,requestId:id(),items:[{externalQuestionId:q.externalQuestionId,sourceTags:{...tags,conditions:['C3']}}]});
  await assert.rejects(resetTags(env,actor,{requestId:id(),questions:[{externalQuestionId:q.externalQuestionId,version:q.resetVersion}]}),/changed/);
  db.prepare("UPDATE external_question_mappings SET source='user',legacy_review=1 WHERE revision=?").run(q.mappings[0].revision);
  const origin={requestId:id(),externalQuestionId:q.externalQuestionId,revision:q.mappings[0].revision,acceptedUnchanged:true};
  await assert.rejects(classifyLegacy(env,{...actor,id:'other'},origin));
  await classifyLegacy(env,actor,origin);
  await assert.rejects(classifyLegacy(env,actor,{...origin,requestId:id()}));
  assert.equal((await externalStatus(env,actor,{source:'passmedicine'})).userLockedMappings,0);
});
