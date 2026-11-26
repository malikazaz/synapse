import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './database';
import {importExternal,externalStatus,saveSnapshot,mapExternal,reviewList,reviewQuestion,contentMap,remediation} from '../server/external';
import {progress,savePack} from '../server/store';
import {performanceProfile} from '../server/performance';
import {exportBackup,restoreBackup} from '../server/backup';
import {defaultStudyPreferences,saveStudySettings} from '../server/study';
const actor={id:'owner',email:'owner@example.test'},uuid=()=>crypto.randomUUID();
const attempt={answeredOn:'2026-11-24',attemptNumber:1,result:'partial',score:{num:2,den:3},flagged:true};
const question={externalQuestionId:'abc',topicTitle:'Example',category:'Example specialty',stem:'Private fixture. What is the most likely diagnosis?',attempts:[attempt]};
const batch=(items:any[])=>({requestId:uuid(),source:'passmedicine',sourceBank:'ukmla',items});
const status={source:'passmedicine'};
test('overlap, request replay, sparse updates and repeat identity',async()=>{
  const {env}=setup(),data=batch([question]);
  const original=await importExternal(env,actor,data);assert.equal(original.questions.inserted,1);assert.equal(original.inserted,1);
  assert.deepEqual(await importExternal(env,actor,data),original);
  await assert.rejects(importExternal(env,actor,{...data,items:[{...question,topicTitle:'different'}]}),/reused/);
  assert.equal((await importExternal(env,actor,batch([question]))).unchanged,1);
  const repeat={answeredOn:'2026-11-26',attemptNumber:2,result:'correct'};
  const {stem,...sparse}=question;const overlap=await importExternal(env,actor,batch([{...sparse,attempts:[attempt,repeat]}]));
  assert.equal(overlap.inserted,1);assert.equal(overlap.unchanged,1);assert.equal(overlap.questions.unchanged,1);
  const detail=await reviewQuestion(env,actor,'abc');assert.equal(detail.stem,stem);assert.equal(detail.attempts.length,2);
  assert.equal((await importExternal(env,actor,batch([{...question,attempts:[{...attempt,flagged:false}]}]))).updated,1);
  const other={...actor,id:'else'};await assert.rejects(reviewQuestion(env,other,'abc'),/not found/);assert.equal((await externalStatus(env,other,status)).totalAttempts,0);
  const first={answeredOn:'2026-11-25',ordinal:1,result:'incorrect',isFirstAttempt:true};
  const second={...first,ordinal:2,isFirstAttempt:false};const sameDay={...question,externalQuestionId:'day',attempts:[first,second]};
  await importExternal(env,actor,batch([sameDay]));await importExternal(env,actor,batch([{...sameDay,attempts:[{...second,attemptNumber:2}]}]));
  assert.equal((await reviewQuestion(env,actor,'day')).attempts.length,2);
});
test('only confirmed primary mappings score, secondary mappings cover, retries and partials are weighted',async()=>{
  const {env,db}=setup();db.exec("INSERT INTO topics(id,label,type) VALUES('C2','Secondary','Condition'),('P1','Presentation','Presentation')");
  await importExternal(env,actor,batch([{...question,attempts:[attempt,{answeredOn:'2026-11-26',attemptNumber:2,result:'correct'}]}]));
  const initial=await progress(env,actor);assert.equal(initial.find(t=>t.id==='C1')!.evidenceCount,0);
  const suggest={externalQuestionId:'abc',topicId:'C1',ukmlaCondition:'Example',ukmlaPresentation:'P1',domain:'recognition',confidence:.92};
  await mapExternal(env,actor,{requestId:uuid(),mappings:[suggest,{...suggest,ukmlaCondition:'C2',topicId:'C2',role:'secondary'}]});
  const maps=(await reviewList(env,actor)).questions[0].mappings;
  const decisions=maps.map(m=>({...suggest,topicId:m.synapse_topic_id,ukmlaCondition:m.ukmla_condition,role:m.role,revision:m.revision,action:'confirm'}));
  await mapExternal(env,actor,{requestId:uuid(),decisions},true);
  await assert.rejects(mapExternal(env,actor,{requestId:uuid(),decisions},true),/changed/);
  const profile=await performanceProfile(env,actor,{allBlocks:true});
  assert.equal(profile.summary.accuracy,77.8);assert.equal(profile.sources.external.weight,1.5);assert.equal(profile.sources.native.accuracy,null);
  assert.equal(profile.conditionCoverage.combined.conditionsSeen,2);assert.equal(profile.conditionCoverage.combined.conditionsCorrect,1);
  assert.equal(profile.remediationCandidates[0].externalQuestionId,'abc');
  assert.equal((await progress(env,actor)).find(t=>t.id==='C2')!.evidenceCount,0);
  const excluded=await performanceProfile(env,actor,{includeExternal:false});assert.equal(excluded.sources.combined.count,0);assert.equal(excluded.conditionCoverage.combined.conditionsSeen,0);
  await saveStudySettings(env,actor,{expectedRevision:0,preferences:{...defaultStudyPreferences(),externalRetryWeight:0}});
  assert.equal((await performanceProfile(env,actor)).summary.accuracy,66.7);
  const backup=await exportBackup(env,actor),restored=setup();await restoreBackup(restored.env,actor,backup);
  assert.deepEqual((await exportBackup(restored.env,actor)).data,backup.data);
  assert.equal(JSON.stringify(profile).includes(question.stem),false);
  await assert.rejects(savePack(env,actor,{requestId:uuid(),title:'test',mode:'diagnostic',questions:[{question:question.stem,options:{A:'1',B:'2',C:'3',D:'4',E:'5'},answer:'A'}]},'chatgpt'),/private Passmedicine/);
});
test('dated first-attempt drift ignores retries, unknown ordering and later answers',async()=>{
  const {env}=setup();
  await importExternal(env,actor,batch([question,{...question,externalQuestionId:'unknown',attempts:[{answeredOn:'2026-11-24',result:'correct'}]},
    {...question,externalQuestionId:'later',attempts:[{answeredOn:'2026-11-27',attemptNumber:1,result:'incorrect'}]}]));
  await importExternal(env,actor,batch([{...question,attempts:[{answeredOn:'2026-11-25',attemptNumber:2,result:'incorrect'}]}]));
  for(const date of ['2026-11-20','2026-11-26','2026-11-26'])await saveSnapshot(env,actor,{...status,capturedAt:date,overallAnswered:1,overallPct:66.7,peerAvgPct:60,percentile:60,perCategory:{'Example specialty':{answered:1,pct:66.7}}});
  const s=await externalStatus(env,actor,status);assert.equal(s.totalQuestions,3);assert.equal(s.totalAttempts,4);assert.equal(s.unknownAttemptOrder,1);
  assert.equal(s.lastAnsweredOn,'2026-11-27');assert.equal(s.drift[0].delta,0);assert.equal(s.drift[0].complete,true);assert.equal(s.drift[0].firstAttempts,1);
});
test('input validation and question batch limit are atomic',async()=>{
  const {env}=setup();const list=Array.from({length:201},(_,i)=>({...question,externalQuestionId:String(i)}));
  await assert.rejects(importExternal(env,actor,batch(list)));
  for(const bad of [{...attempt,answeredOn:'2026-02-30'},{...attempt,score:{num:4,den:3}},{...attempt,score:undefined},{...attempt,isFirstAttempt:false}]){
    await assert.rejects(importExternal(env,actor,batch([{...question,attempts:[bad]}])));
  }
  await assert.rejects(importExternal(env,actor,batch([{...question,attempts:[attempt,attempt]}])));
  assert.equal((await externalStatus(env,actor,status)).totalQuestions,0);
  assert.equal((await importExternal(env,actor,batch(list.slice(0,200)))).inserted,200);
  assert.equal((await contentMap(env,{type:'Condition',query:'Exam',offset:0,limit:5})).total,1);
  assert.equal((await remediation(env,actor)).length,200);
});
