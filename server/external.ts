import {sourceTags,tagResolver,tagPlan} from './passmed-tags';
import {z} from 'zod';
import {domain,uuid} from './schema';
import {type Env,type Actor,assert,now} from './types';
import {getStudySettings} from './study';

const source=z.literal('passmedicine'),label=z.string().trim().min(1).max(320);
const externalId=z.union([z.string().trim().min(1).max(100),z.number().int().positive()]).transform(String);
const letter=z.enum(['A','B','C','D','E']),positive=z.number().int().positive(),pct=z.number().min(0).max(100);
const score=z.object({num:z.number().int().nonnegative(),den:positive}).strict().refine(s=>s.num<=s.den,'Score exceeds denominator.');
const attempt=z.object({answeredOn:z.iso.date(),attemptNumber:positive.optional(),ordinal:positive.optional(),isFirstAttempt:z.boolean().optional(),
  chosenAnswer:letter.optional(),result:z.enum(['correct','incorrect','partial']),score:score.optional(),flagged:z.boolean().optional()}).strict()
  .refine(a=>a.result!=='partial'||a.score&&a.score.num>0&&a.score.num<a.score.den,'Partial results require a score between zero and full credit.')
  .refine(a=>!a.score||a.result==='partial'||a.score.num===(a.result==='correct'?a.score.den:0),'Result and score disagree.')
  .refine(a=>!a.attemptNumber||a.isFirstAttempt===undefined||a.isFirstAttempt===(a.attemptNumber===1),'Attempt number and first-attempt flag disagree.');
const option=z.string().min(1).max(4000);
const tagFields={sourceTags:sourceTags.optional(),source_tags:sourceTags.optional()};
const item=z.object({externalQuestionId:externalId,category:label,subcategory:label.optional(),topicTitle:label,stem:z.string().min(1).max(12000).optional(),
  options:z.object({A:option,B:option,C:option,D:option,E:option}).strict().optional(),correctAnswer:letter.optional(),explanationHeading:label.optional(),
  explanationSnippet:z.string().max(6000).optional(),references:z.array(z.url({protocol:/^https?$/})).max(30).optional(),peerPctCorrect:pct.optional(),
  ...tagFields,attempts:z.array(attempt).min(1).max(200)}).strict();
export const importInput=z.object({requestId:uuid,source,sourceBank:z.literal('ukmla'),items:z.array(z.union([item,z.object({externalQuestionId:externalId,...tagFields}).strict().refine(x=>x.sourceTags||x.source_tags,'Supply source tags for a metadata update.')])).min(1).max(200)}).strict();
const mapping=z.object({externalQuestionId:externalId,ukmlaCondition:label.nullish(),ukmlaPresentation:label.nullish(),topicId:label,domain,
  confidence:z.number().min(0).max(1),role:z.enum(['primary','secondary']).default('primary'),source:z.enum(['assistant','passmed_tag','user']).optional(),rationale:z.string().trim().max(500).optional()}).strict();
export const mappingsInput=z.object({requestId:uuid,mappings:z.array(mapping).min(1).max(500)}).strict();
export const decisionInput=z.object({requestId:uuid,decisions:z.array(mapping.extend({revision:z.string().nullable(),previousTopicId:label.optional(),action:z.enum(['confirm','reject'])})).min(1).max(500)}).strict();
export const listMappingsInput=z.object({externalQuestionId:externalId.optional(),status:z.enum(['proposed','confirmed','rejected']).optional(),
  source:z.enum(['assistant','passmed_tag','user']).optional(),offset:z.number().int().nonnegative().default(0),limit:z.number().int().min(1).max(500).default(100)}).strict();
export const statusInput=z.object({source}).strict();
const category=z.object({answered:z.number().int().nonnegative(),total:z.number().int().nonnegative().nullish(),pct:pct.nullish(),peer_delta:z.number().min(-100).max(100).nullish()}).strict().refine(r=>r.total==null||r.answered<=r.total,'Answered exceeds total.');
export const snapshotInput=z.object({source,capturedAt:z.union([z.iso.date(),z.iso.datetime()]),overallAnswered:z.number().int().nonnegative(),
  overallPct:pct,peerAvgPct:pct.nullish(),percentile:pct.nullish(),perCategory:z.record(label,category),perSubcategory:z.record(label,z.union([category,z.record(label,category)])).default({})}).strict();
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const distinct=(values:string[])=>assert(new Set(values).size===values.length,'Duplicate identities in one request.');
type Work={statements:D1PreparedStatement[],result:any};

// The unique revision serialises imports, proposals and confirmations, including their counts.
// A losing concurrent writer repeats its reads before retrying the transaction.
async function mutate(env:Env,actor:Actor,bank:string,id:string,input:unknown,build:()=>Promise<Work>){
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(input)))),b=>b.toString(16).padStart(2,'0')).join('');
  const ledger=()=>env.DB.prepare('SELECT digest,result FROM external_batches WHERE user_id=? AND source=? AND request_id=?').bind(actor.id,bank,id).first<any>();
  for(let retry=0;retry<5;retry++){
    const version=await env.DB.prepare('SELECT COALESCE(MAX(revision),0) n FROM external_batches WHERE user_id=? AND source=?').bind(actor.id,bank).first<any>();
    const old=await ledger();
    if(old){assert(old.digest===hash,'Request ID reused with different data.',409);return JSON.parse(old.result);}
    const {statements,result}=await build();
    const guard=env.DB.prepare('INSERT INTO external_batches(user_id,source,request_id,revision,digest,result) VALUES(?,?,?,?,?,?)').bind(actor.id,bank,id,version.n+1,hash,JSON.stringify(result));
    try{await env.DB.batch([guard,...statements]);return result;}
    catch(e){if(!String(e).includes('UNIQUE constraint failed: external_batches'))throw e;}
  }
  throw new Error('Concurrent import. Retry using the same request ID.');
}
function sheetJob(env:Env,actor:Actor){
  const at=now();
  return env.DB.prepare('INSERT INTO sync_jobs(id,owner,next_at,updated_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),actor.id,at,at);
}

type Row=Record<string,any>;
const queryRows=async(env:Env,sql:string,...args:any[])=>(await env.DB.prepare(sql).bind(...args).all<Row>()).results;
const catalogue=(env:Env)=>queryRows(env,'SELECT id,label,type,aliases FROM topics WHERE active=1 ORDER BY type,label');
export async function contentMap(env:Env,filter:{type?:string;query?:string;offset:number;limit:number}){
  const q=normalize(filter.query??'');
  const rows=(await catalogue(env)).filter(t=>(!filter.type||t.type===filter.type)&&(!q||[t.id,t.label,...JSON.parse(t.aliases)].some(s=>normalize(s).includes(q))));
  return {total:rows.length,topics:rows.slice(filter.offset,filter.offset+filter.limit).map(({id,label,type})=>({id,label,type})),nextOffset:filter.offset+filter.limit<rows.length?filter.offset+filter.limit:null};
}
function autoMap(q:Row,topics:Row[]){
  const hints=[q.explanation_heading,q.topic_title,q.subcategory].map(v=>normalize(v??''));
  const ranked=topics.map(t=>{
    let confidence=0;
    for(const name of [t.label,...JSON.parse(t.aliases)].map(normalize))if(name)hints.forEach((hint,i)=>{
      if(hint===name)confidence=Math.max(confidence,[.98,.95,.77][i]);
      else if(name.length>=5&&(' '+hint+' ').includes(' '+name+' '))confidence=Math.max(confidence,[.77,.72,.62][i]);
    });
    return {t,confidence};
  }).filter(x=>x.confidence).sort((a,b)=>b.confidence-a.confidence);
  const best=ranked[0];if(!best||best.confidence===ranked[1]?.confidence)return null;
  const lead=(q.stem??'').trim().split(/[.!?]\s+/).at(-1)?.toLowerCase()??'';
  const patterns=[['management',/treat|manage|therapy|next step in management/],['investigations',/test|investigat|imaging/],['foundations',/mechanism|risk factor|pathophysiolog/],['safety',/red flag|complication|escalat/],['recognition',/diagnosis|diagnos[ei]|most likely condition/]] as const;
  const matches=patterns.filter(([,re])=>re.test(lead));
  return {external_question_fk:q.id,role:'primary',ukmla_condition:best.t.type==='Condition'?best.t.id:null,
    ukmla_presentation:best.t.type==='Presentation'?best.t.id:null,synapse_topic_id:best.t.id,domain:matches.length===1?matches[0][0]:'recognition',
    confidence:matches.length===1?best.confidence:Math.min(best.confidence,.75),status:'proposed',proposed_by:'auto',revision:crypto.randomUUID()};
}
function upserts(env:Env,table:string,rows:Row[],key:string[],keep:string[]=[]){
  if(!rows.length)return [];
  const keys=Object.keys(rows[0]),cols=keys.map(k=>'"'+k+'"'),update=keys.filter(k=>!key.includes(k)&&!keep.includes(k)).map(k=>'"'+k+'"=excluded."'+k+'"');
  const sql=`INSERT INTO ${table}(${cols}) SELECT ${keys.map(k=>"value->>'$."+k+"'")} FROM json_each(?) WHERE true ON CONFLICT(${key}) DO UPDATE SET ${update}`;
  const stmts=[],chunk:string[]=[];let size=0;
  for(const r of rows){const json=JSON.stringify(r);if(size+json.length>50000&&chunk.length){stmts.push(env.DB.prepare(sql).bind('['+chunk.join(',')+']'));chunk.length=0;size=0;}chunk.push(json);size+=json.length;}
  if(chunk.length)stmts.push(env.DB.prepare(sql).bind('['+chunk.join(',')+']'));return stmts;
}
const mappingKey=['external_question_fk','role','synapse_topic_id'];
const fields={subcategory:'subcategory',stem:'stem',options:'options',correctAnswer:'correct_answer',explanationHeading:'explanation_heading',
  explanationSnippet:'explanation_snippet',references:'references',peerPctCorrect:'peer_pct_correct'} as const;
const counts=()=>({inserted:0,updated:0,unchanged:0});
function tally(t:ReturnType<typeof counts>,old:Row|undefined,row:Row,ignore:string[]){
  if(!old){t.inserted++;return true;}
  if(Object.keys(row).some(k=>!ignore.includes(k)&&row[k]!==old[k])){t.updated++;return true;}
  t.unchanged++;return false;
}
export async function importExternal(env:Env,actor:Actor,input:unknown){
  const d=importInput.parse(input);distinct(d.items.map(q=>q.externalQuestionId));
  assert(d.items.reduce((n,q)=>n+('attempts' in q?q.attempts.length:0),0)<=1000,'Limit each batch to 1,000 attempts and 200 questions.');
  return mutate(env,actor,d.source,d.requestId,['import',d],async()=>{
    const ids=JSON.stringify(d.items.map(q=>q.externalQuestionId)),scope='SELECT id FROM external_questions WHERE user_id=? AND external_question_id IN (SELECT value FROM json_each(?))';
    const [qs,ats,maps,topics]=await Promise.all([
      queryRows(env,'SELECT * FROM external_questions WHERE user_id=? AND external_question_id IN (SELECT value FROM json_each(?))',actor.id,ids),
      queryRows(env,'SELECT * FROM external_attempts WHERE external_question_fk IN ('+scope+')',actor.id,ids),
      queryRows(env,'SELECT * FROM external_question_mappings WHERE external_question_fk IN ('+scope+')',actor.id,ids),catalogue(env)]);
    const questions=counts(),attempts=counts(),questionRows:Row[]=[],attemptRows:Row[]=[],mappingRows:Row[]=[],needsReview=[],at=now();
    const superseded:string[]=[];
    let sync=false;
    for(const i of d.items){
      const old=qs.find(r=>r.external_question_id===i.externalQuestionId);
      const incoming=i.sourceTags??i.source_tags;
      assert(!(i.source_tags&&i.sourceTags),'Use one source tag field.');
      const savedTags=old?.source_tags??null,encoded=incoming?JSON.stringify(incoming):savedTags;
      if(savedTags&&incoming&&encoded!==savedTags)assert(Date.parse(incoming.captured_at)>=Date.parse(JSON.parse(savedTags).captured_at),'Source tags are older than the stored capture.',409);
      if(!('attempts' in i)){
        assert(old,'Import the question before attaching source tags.');
        if(savedTags!==encoded){questionRows.push({...old,source_tags:encoded,updated_at:at});questions.updated++;}else questions.unchanged++;
        continue;
      }
      const q:Row={source_tags:encoded,id:old?.id??crypto.randomUUID(),user_id:actor.id,source:d.source,source_bank:d.sourceBank,external_question_id:i.externalQuestionId,
        category:i.category.toLowerCase()==='msk'?'Musculoskeletal':i.category,topic_title:i.topicTitle,first_seen_at:old?.first_seen_at??at,updated_at:at};
      for(const [field,col] of Object.entries(fields) as [keyof typeof fields,string][]){
        const v=i[field];q[col]=v===undefined?old?.[col]??null:(typeof v==='object'?JSON.stringify(v):v);
      }
      const changed=tally(questions,old,q,['updated_at']);
      if(changed)questionRows.push(q);
      let m=maps.find(r=>r.external_question_fk===q.id&&r.role==='primary');
      if(!m||changed&&m.proposed_by==='auto'&&m.status==='proposed'){
        const next:Row|undefined=autoMap(q,topics)??undefined;
        if(m&&(!next||next.synapse_topic_id!==m.synapse_topic_id))superseded.push(m.revision);
        if(next&&(!m||['confidence','domain','synapse_topic_id'].some(k=>next[k]!==m![k])))mappingRows.push(next);
        m=next;
      }
      if(!m||m.status==='proposed'&&m.confidence<.8)needsReview.push({externalQuestionId:i.externalQuestionId,topicTitle:i.topicTitle,topicId:m?.synapse_topic_id??null,confidence:m?.confidence??0});
      const existing=ats.filter(a=>a.external_question_fk===q.id),seenIds=[];
      for(const a of i.attempts){
        // An implicit ordinal is safe only for a single unnumbered encounter that day.
        if(!a.attemptNumber&&!a.ordinal)assert(i.attempts.filter(b=>!b.attemptNumber&&b.answeredOn===a.answeredOn).length===1,'Supply stable ordinals for same-day attempts.');
        const ord=a.ordinal??(a.attemptNumber?null:1);
        const byNumber=a.attemptNumber?existing.find(x=>x.attempt_number===a.attemptNumber):undefined;
        const byDay=ord==null?undefined:existing.find(x=>x.answered_on===a.answeredOn&&x.day_ordinal===ord);
        assert(!byNumber||!byDay||byDay.id===byNumber.id,'Attempt identities conflict.');
        const prev=byNumber??byDay;
        assert(!prev?.attempt_number||!a.attemptNumber||prev.attempt_number===a.attemptNumber,'Ordinal belongs to another attempt number.');
        if(!prev&&existing.some(x=>x.answered_on===a.answeredOn&&(x.attempt_number==null)!=(a.attemptNumber==null)))assert(ord!=null&&a.attemptNumber,'Supply the original day ordinal when enriching numbered history.');
        const num=a.attemptNumber??prev?.attempt_number??null;
        const row={id:prev?.id??crypto.randomUUID(),user_id:actor.id,external_question_fk:q.id,answered_on:a.answeredOn,attempt_number:num,
          day_ordinal:ord??prev?.day_ordinal??null,is_first_attempt:num?Number(num===1):a.isFirstAttempt===undefined?prev?.is_first_attempt??null:Number(a.isFirstAttempt),
          chosen_answer:a.chosenAnswer??prev?.chosen_answer??null,result:a.result,score_num:a.score?.num??null,score_den:a.score?.den??null,
          flagged:a.flagged===undefined?prev?.flagged??0:Number(a.flagged),import_batch_id:d.requestId,imported_at:at};
        seenIds.push(row.id);
        if(tally(attempts,prev,row,['import_batch_id','imported_at'])){attemptRows.push(row);if(maps.some(x=>x.external_question_fk===q.id&&x.status==='confirmed'))sync=true;}
        if(prev)Object.assign(prev,row);else existing.push(row);
      }
      distinct(seenIds);assert(existing.filter(a=>a.is_first_attempt===1).length<=1,'Multiple first attempts for one question.');
    }
    const statements=[...upserts(env,'external_questions',questionRows,['id']),...upserts(env,'external_attempts',attemptRows,['id']),...upserts(env,'external_question_mappings',mappingRows,mappingKey)];
    if(superseded.length)statements.unshift(env.DB.prepare('DELETE FROM external_question_mappings WHERE revision IN (SELECT value FROM json_each(?))').bind(JSON.stringify(superseded)));
    if(sync)statements.push(sheetJob(env,actor));
    return {statements,result:{inserted:attempts.inserted,updated:attempts.updated,unchanged:attempts.unchanged,questions,attempts,needsReview,reviewUrl:env.APP_ORIGIN+'/?view=passmedicine'}};
  });
}

async function mappingContext(env:Env,actor:Actor){
  const [topics,questions,mappings,setting]=await Promise.all([catalogue(env),
    queryRows(env,'SELECT id,external_question_id externalQuestionId,category,subcategory,topic_title topicTitle,source_tags FROM external_questions WHERE user_id=? ORDER BY category,topic_title,external_question_id',actor.id),
    queryRows(env,'SELECT m.* FROM external_question_mappings m JOIN external_questions q ON q.id=m.external_question_fk WHERE q.user_id=?',actor.id),
    env.DB.prepare('SELECT trust_passmedicine_tags enabled FROM external_tag_settings WHERE user_id=?').bind(actor.id).first<{enabled:number}>()]);
  const grouped=new Map<string,Row[]>(),resolve=tagResolver(topics);
  for(const m of mappings){if(!grouped.has(m.external_question_fk))grouped.set(m.external_question_fk,[]);grouped.get(m.external_question_fk)!.push(m);}
  const items=questions.map(q=>{
    const sourceTags=q.source_tags?JSON.parse(q.source_tags):null,maps=grouped.get(q.id)??[],resolved=resolve(sourceTags);
    return {id:q.id,externalQuestionId:String(q.externalQuestionId),topicTitle:q.topicTitle,category:q.category,subcategory:q.subcategory,sourceTags,mappings:maps,resolved,...tagPlan(resolved,maps)};
  });
  return {topics,items,trust:setting?!!setting.enabled:true};
}
export async function saveTagTrust(env:Env,actor:Actor,input:unknown){
  const d=z.object({requestId:uuid,enabled:z.boolean()}).strict().parse(input);
  return mutate(env,actor,'passmedicine',d.requestId,['trust',d],async()=>({
    statements:[env.DB.prepare('INSERT INTO external_tag_settings VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET trust_passmedicine_tags=excluded.trust_passmedicine_tags').bind(actor.id,Number(d.enabled))],
    result:{trustPassmedicineTags:d.enabled}}));
}
type Change={old?:Row;next?:Row;reason:string};
function writeChanges(env:Env,actor:Actor,changes:Change[]){
  const changed=changes.filter(({old,next})=>!old||!next||['synapse_topic_id','domain','ukmla_condition','ukmla_presentation','source','status','confidence','rationale','legacy_review'].some(k=>(old[k]??null)!==(next[k]??null)));
  const remove=changed.filter(({old,next})=>old&&old.synapse_topic_id!==next?.synapse_topic_id).map(c=>c.old!.revision);
  const history=changed.filter(c=>c.old?.status==='confirmed').map(({old,next,reason})=>({id:old!.revision,user_id:actor.id,external_question_fk:old!.external_question_fk,role:old!.role,
    old_topic:old!.synapse_topic_id,old_domain:old!.domain,old_source:old!.source,confirmed_at:old!.confirmed_at,replaced_at:now(),reason,
    replacement_topic:next?.synapse_topic_id??null,replacement_domain:next?.domain??null,replacement_source:next?.source??'passmed_tag'}));
  const statements=upserts(env,'mapping_history',history,['id']);
  if(remove.length)statements.push(env.DB.prepare('DELETE FROM external_question_mappings WHERE revision IN (SELECT value FROM json_each(?))').bind(JSON.stringify(remove)));
  statements.push(...upserts(env,'external_question_mappings',changed.flatMap(c=>c.next?[c.next]:[]),mappingKey));
  if(changed.some(c=>c.old?.status==='confirmed'||c.next?.status==='confirmed'))statements.push(sheetJob(env,actor));
  return {statements,changed:changed.length};
}
export async function mapExternal(env:Env,actor:Actor,input:unknown,confirm=false){
  const d=confirm?decisionInput.parse(input):mappingsInput.parse(input);
  const entries='decisions' in d?d.decisions:d.mappings;
  distinct(entries.map(m=>JSON.stringify([m.externalQuestionId,m.role,m.role==='primary'?null:m.topicId])));
  return mutate(env,actor,'passmedicine',d.requestId,[confirm?'review':'propose',d],async()=>{
    const {topics,items,trust}=await mappingContext(env,actor);
    const resolve=(value:string|null|undefined,type:string)=>{
      if(!value)return null;
      const found=topics.filter(t=>t.type===type&&(t.id===value||normalize(t.label)===normalize(value)));
      assert(found.length===1,'Unknown or ambiguous UKMLA '+type+'. Use an ID from get_ukmla_content_map.');return found[0].id;
    };
    const changes:Change[]=[];
    for(const m of entries){
      const q=items.find(q=>q.externalQuestionId===m.externalQuestionId),topic=topics.find(t=>t.id===m.topicId);
      assert(q&&topic,'Unknown question or topic ID.');
      const condition=resolve(m.ukmlaCondition,'Condition')??(topic.type==='Condition'?topic.id:null);
      const presentation=resolve(m.ukmlaPresentation,'Presentation')??(topic.type==='Presentation'?topic.id:null);
      assert([condition,presentation].includes(topic.id),'Primary topic must match its UKMLA condition or presentation.');
      const previous='previousTopicId' in m?m.previousTopicId:m.topicId;
      const old=q.mappings.find(x=>x.role===m.role&&(m.role==='primary'||x.synapse_topic_id===previous));
      let origin=m.source??'assistant',status='proposed';
      if('action' in m&&'revision' in m){
        assert((old?.revision??null)===m.revision,'Mapping changed on another device. Refresh before confirming.',409);
        status=m.action==='reject'?'rejected':'confirmed';
        const accepted=old&&old.synapse_topic_id===topic.id&&old.domain===m.domain&&old.ukmla_condition===condition&&old.ukmla_presentation===presentation;
        origin=accepted&&status==='confirmed'?old.source:'user';
      }else{
        assert(origin!=='user','Manual provenance is assigned by the review screen.');
        assert(old?.source!=='user','This mapping is user locked.',409);
        if(origin==='passmed_tag'){
          const tags=q.resolved,allowed=m.role==='secondary'||tags.conditions.length?tags.conditions:tags.presentations;
          assert(!tags.unknown.length&&allowed.includes(topic.id)&&(!condition||tags.conditions.includes(condition))&&(!presentation||tags.presentations.includes(presentation)),'Mapping must match stored, resolved Passmedicine tags.');
          if(m.role==='secondary'){
            const primary=entries.find(x=>x.externalQuestionId===m.externalQuestionId&&x.role==='primary')?.topicId??q.mappings.find(x=>x.role==='primary')?.synapse_topic_id;
            assert(primary!==topic.id,'Secondary coverage must refer to an extra condition.');
          }
          if(old?.status==='confirmed'){
            assert(trust,'Trust Passmedicine tags is off.',409);status='confirmed';
          }else assert(!old||old.status==='proposed','Only the user can change a reviewed mapping.',409);
          if(m.role==='secondary'&&trust&&q.mappings.some(x=>x.role==='primary'&&x.status==='confirmed'))status='confirmed';
        }else assert(!old||old.status==='proposed','Only the user can change a reviewed mapping.',409);
      }
      const next={external_question_fk:q.id,role:m.role,ukmla_condition:condition,ukmla_presentation:presentation,synapse_topic_id:topic.id,
        domain:m.domain,confidence:m.confidence,status,source:origin,rationale:m.rationale??(confirm?old?.rationale:null)??null,
        proposed_by:confirm?'user':'assistant',revision:crypto.randomUUID(),confirmed_at:status==='confirmed'?(old?.status==='confirmed'&&old.synapse_topic_id===topic.id&&old.domain===m.domain?old.confirmed_at:now()):null,legacy_review:old?.legacy_review&&origin==='user'&&old.domain===m.domain&&old.synapse_topic_id===topic.id?1:0};
      changes.push({old,next,reason:m.rationale||(origin==='passmed_tag'?'Reconciled with stored Passmedicine tags':'Owner mapping review')});
    }
    const work=writeChanges(env,actor,changes);
    return {statements:work.statements,result:{count:entries.length,changed:work.changed,reviewUrl:env.APP_ORIGIN+'/?view=passmedicine'}};
  });
}
function resetVersion(q:{sourceTags:any;mappings:Row[]}){
  return JSON.stringify([q.sourceTags,q.mappings.map(m=>m.revision).sort()]);
}
// Older releases stored the reviewer's identity in proposed_by for every approval.
// Only the owner can attest that a specific legacy row was accepted unchanged.
export async function classifyLegacy(env:Env,actor:Actor,input:unknown){
  const d=z.object({requestId:uuid,externalQuestionId:externalId,revision:uuid,acceptedUnchanged:z.boolean()}).strict().parse(input);
  return mutate(env,actor,'passmedicine',d.requestId,['legacy-origin',d],async()=>{
    const row=await env.DB.prepare(`SELECT m.* FROM external_question_mappings m JOIN external_questions q ON q.id=m.external_question_fk
      WHERE q.user_id=? AND q.external_question_id=? AND m.revision=? AND m.legacy_review=1 AND m.status='confirmed'`).bind(actor.id,d.externalQuestionId,d.revision).first<Row>();
    assert(row,'Legacy mapping changed or its origin has already been verified.',409);
    const origin=d.acceptedUnchanged?'assistant':'user';
    const stmt=env.DB.prepare('UPDATE external_question_mappings SET source=?,legacy_review=0,revision=? WHERE revision=?').bind(origin,crypto.randomUUID(),d.revision);
    return {statements:[stmt],result:{source:origin}};
  });
}
export async function resetTags(env:Env,actor:Actor,input:unknown){
  const d=z.object({requestId:uuid,questions:z.array(z.object({externalQuestionId:externalId,version:z.string()})).min(1).max(5000)}).strict().parse(input);
  distinct(d.questions.map(q=>q.externalQuestionId));
  return mutate(env,actor,'passmedicine',d.requestId,['reset-tags',d],async()=>{
    const {items,trust}=await mappingContext(env,actor);assert(trust,'Trust Passmedicine tags is off.',409);
    const changes:Change[]=[];
    for(const selected of d.questions){
      const q=items.find(q=>q.externalQuestionId===selected.externalQuestionId);assert(q,'Unknown question.');
      const primary=q.mappings.find(m=>m.role==='primary');assert(primary?.source!=='user','This mapping is user locked.',409);
      if(!q.canReset)continue;
      assert(selected.version===resetVersion(q),'Source tags or mappings changed. Review the latest values.',409);
      const reason='Owner reset to stored Passmedicine tags';
      const tagRow=(id:string,role:string,old?:Row)=>({external_question_fk:q.id,role,ukmla_condition:q.resolved.conditions.includes(id)?id:null,
        ukmla_presentation:q.resolved.presentations.includes(id)?id:role==='primary'?q.resolved.presentations[0]??null:null,synapse_topic_id:id,
        domain:old?.domain??primary!.domain,confidence:1,status:'confirmed',source:'passmed_tag',rationale:reason,proposed_by:'user',revision:crypto.randomUUID(),confirmed_at:now(),legacy_review:0});
      if(primary!.status!=='confirmed'||q.different.includes(primary!.revision))changes.push({old:primary,next:tagRow(q.target,'primary',primary),reason});
      for(const m of q.mappings.filter(m=>m.role==='secondary'&&m.source!=='user'&&!q.expectedSecondary.includes(m.synapse_topic_id)))changes.push({old:m,reason});
      for(const id of q.expectedSecondary){
        const old=q.mappings.find(m=>m.role==='secondary'&&m.synapse_topic_id===id);
        if(old?.source!=='user')changes.push({old,next:tagRow(id,'secondary',old),reason});
      }
    }
    const work=writeChanges(env,actor,changes);return {statements:work.statements,result:{changed:work.changed}};
  });
}
export async function saveSnapshot(env:Env,actor:Actor,input:unknown){
  const d=snapshotInput.parse(input),capturedAt=d.capturedAt.length===10?d.capturedAt:new Date(d.capturedAt).toISOString();
  await env.DB.prepare(`INSERT INTO external_stats_snapshots VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id,source,captured_at) DO UPDATE SET overall_answered=excluded.overall_answered,overall_pct=excluded.overall_pct,
    peer_avg_pct=excluded.peer_avg_pct,percentile=excluded.percentile,per_category=excluded.per_category,per_subcategory=excluded.per_subcategory`).bind(actor.id,d.source,capturedAt,d.overallAnswered,d.overallPct,d.peerAvgPct??null,d.percentile??null,JSON.stringify(d.perCategory),JSON.stringify(d.perSubcategory)).run();
  return {source:d.source,capturedAt};
}
export async function externalStatus(env:Env,actor:Actor,input:unknown,context?:Awaited<ReturnType<typeof mappingContext>>){
  const {source}=statusInput.parse(input);
  const [counts,last]=await Promise.all([
    env.DB.prepare(`WITH qs AS (SELECT id FROM external_questions WHERE user_id=? AND source=?), ats AS (SELECT a.* FROM external_attempts a JOIN qs ON qs.id=a.external_question_fk),
      ms AS (SELECT m.* FROM external_question_mappings m JOIN qs ON qs.id=m.external_question_fk)
      SELECT (SELECT MAX(answered_on) FROM ats) lastAnsweredOn,(SELECT count(*) FROM ats) totalAttempts,(SELECT count(*) FROM qs) totalQuestions,
      (SELECT count(*) FROM qs WHERE id NOT IN (SELECT external_question_fk FROM ms WHERE role='primary' AND status<>'rejected')) unmappedQuestions,
      (SELECT count(*) FROM ms WHERE status='proposed') unconfirmedMappings,(SELECT count(*) FROM ats WHERE is_first_attempt IS NULL) unknownAttemptOrder`).bind(actor.id,source).first<{lastAnsweredOn:string|null,totalAttempts:number,totalQuestions:number,unmappedQuestions:number,unconfirmedMappings:number,unknownAttemptOrder:number}>(),
    env.DB.prepare('SELECT captured_at capturedAt,overall_answered overallAnswered,overall_pct overallPct,peer_avg_pct peerAvgPct,percentile,per_category perCategory,per_subcategory perSubcategory FROM external_stats_snapshots WHERE user_id=? AND source=? ORDER BY captured_at DESC LIMIT 1').bind(actor.id,source).first<Row>()]);
  const lastSnapshot=last?{...last,perCategory:JSON.parse(last.perCategory),perSubcategory:JSON.parse(last.perSubcategory)}:null;
  const computed=await queryRows(env,`SELECT q.category,count(*) answered,avg(CASE WHEN a.score_den IS NOT NULL THEN 1.0*a.score_num/a.score_den ELSE a.result='correct' END)*100 pct
    FROM external_attempts a JOIN external_questions q ON q.id=a.external_question_fk WHERE a.user_id=? AND q.source=? AND a.is_first_attempt=1 AND a.answered_on<=?
    GROUP BY q.category`,actor.id,source,last?.capturedAt.slice(0,10)??'9999-12-31');
  const categories=lastSnapshot?.perCategory??{};
  const drift=[...new Set([...Object.keys(categories),...computed.map(r=>r.category)])].sort().map(category=>{
    const c=computed.find(r=>r.category===category),s=categories[category],computedPct=c?Math.round(c.pct*10)/10:null;
    return {category,firstAttempts:c?.answered??0,computedPct,snapshotAnswered:s?.answered??null,snapshotPct:s?.pct??null,
      delta:computedPct!=null&&s?.pct!=null?Math.round((computedPct-s.pct)*10)/10:null,complete:s!=null&&(c?.answered??0)===s.answered};
  });
  const ctx=context??await mappingContext(env,actor);
  const history=await env.DB.prepare("SELECT count(*) n FROM mapping_history WHERE user_id=? AND replacement_source='passmed_tag' AND (replacement_topic IS NOT old_topic OR replacement_domain IS NOT old_domain)").bind(actor.id).first<{n:number}>();
  return {source,...counts,lastSnapshot,drift,trustPassmedicineTags:ctx.trust,supersededMappings:history?.n??0,
    mappingsDifferingFromSourceTags:ctx.items.reduce((n,q)=>n+q.different.length,0),userLockedMappings:ctx.items.reduce((n,q)=>n+q.mappings.filter(m=>m.source==='user').length,0)};
}
export async function externalEvidence(env:Env,actor:Actor){
  const [settings,rows]=await Promise.all([getStudySettings(env,actor),queryRows(env,`SELECT a.id,a.answered_on answeredOn,a.is_first_attempt firstAttempt,a.result,a.score_num num,a.score_den den,
    a.flagged,q.external_question_id externalQuestionId,q.category,q.topic_title topicTitle,m.synapse_topic_id topicId,m.domain
    FROM external_attempts a JOIN external_questions q ON q.id=a.external_question_fk JOIN external_question_mappings m ON m.external_question_fk=q.id
    WHERE a.user_id=? AND m.status='confirmed' AND m.role='primary' AND a.is_first_attempt IS NOT NULL`,actor.id)]);
  return rows.map(r=>{
    const credit=r.den==null?Number(r.result==='correct'):r.num/r.den;
    return {...r,source:'external',bank:'passmedicine',eventId:'external:'+r.id,fingerprint:'external:'+r.id,sessionId:'external:passmedicine:'+r.answeredOn,
      exposedAt:r.answeredOn,completedAt:r.answeredOn,weight:r.firstAttempt?1:settings.externalRetryWeight,credit,correct:credit===1,learningStage:null,selection:null,
      payload:JSON.stringify({source:'external',externalQuestionId:r.externalQuestionId,topicTitle:r.topicTitle,category:r.category,result:r.result,answeredOn:r.answeredOn,credit})};
  }).filter(r=>r.weight>0);
}
export async function relatedCoverage(env:Env,actor:Actor){
  return queryRows(env,`SELECT DISTINCT q.external_question_id questionId,m.synapse_topic_id topicId,m.ukmla_condition conditionId,m.ukmla_presentation presentationId
    FROM external_questions q JOIN external_question_mappings m ON m.external_question_fk=q.id
    WHERE q.user_id=? AND m.status='confirmed' AND EXISTS(SELECT 1 FROM external_attempts a WHERE a.external_question_fk=q.id)`,actor.id);
}
export async function remediation(env:Env,actor:Actor){
  return queryRows(env,`SELECT q.external_question_id externalQuestionId,q.topic_title topicTitle,q.category,m.synapse_topic_id topicId,
    max(a.flagged) flagged,max(a.is_first_attempt IS 1 AND a.result<>'correct') missedFirstAttempt,max(a.answered_on) lastAnsweredOn
    FROM external_attempts a JOIN external_questions q ON q.id=a.external_question_fk LEFT JOIN external_question_mappings m ON m.external_question_fk=q.id AND m.role='primary' AND m.status='confirmed'
    WHERE a.user_id=? GROUP BY q.id HAVING max(a.flagged)=1 OR max(a.is_first_attempt IS 1 AND a.result<>'correct')=1 ORDER BY lastAnsweredOn DESC,q.external_question_id`,actor.id);
}
export async function reviewList(env:Env,actor:Actor){
  const ctx=await mappingContext(env,actor),status=await externalStatus(env,actor,{source:'passmedicine'},ctx);
  return {...status,questions:ctx.items.map(q=>({...q,resetVersion:q.canReset?resetVersion(q):null}))};
}
export async function listExternalMappings(env:Env,actor:Actor,input:unknown){
  const d=listMappingsInput.parse(input);
  const rows=await queryRows(env,`SELECT q.external_question_id externalQuestionId,m.synapse_topic_id topicId,m.domain,m.role,m.status,m.source,
    m.rationale,m.confirmed_at confirmedAt,m.revision FROM external_question_mappings m JOIN external_questions q ON q.id=m.external_question_fk
    WHERE q.user_id=? AND (? IS NULL OR q.external_question_id=?) AND (? IS NULL OR m.status=?) AND (? IS NULL OR m.source=?)
    ORDER BY q.external_question_id,m.role,m.synapse_topic_id LIMIT ? OFFSET ?`,actor.id,d.externalQuestionId??null,d.externalQuestionId??null,
    d.status??null,d.status??null,d.source??null,d.source??null,d.limit+1,d.offset);
  return {mappings:rows.slice(0,d.limit),nextOffset:rows.length>d.limit?d.offset+d.limit:null};
}
export async function reviewQuestion(env:Env,actor:Actor,id:string){
  const q=await env.DB.prepare('SELECT * FROM external_questions WHERE user_id=? AND external_question_id=?').bind(actor.id,id).first<Row>();
  assert(q,'Question not found.',404);
  const attempts=await queryRows(env,'SELECT answered_on,chosen_answer,result,score_num,score_den,attempt_number,flagged,is_first_attempt FROM external_attempts WHERE user_id=? AND external_question_fk=? ORDER BY answered_on,attempt_number,day_ordinal',actor.id,q.id);
  return {...q,stem:q.stem,options:JSON.parse(q.options??'null'),references:JSON.parse(q.references??'[]'),attempts};
}
