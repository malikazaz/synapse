import {z} from 'zod';
type Row=Record<string,any>;
const values=z.array(z.string().trim().min(1).max(320)).max(50);
export const sourceTags=z.object({presentations:values,conditions:values,aocp_aopk:values,captured_at:z.union([z.iso.date(),z.iso.datetime({offset:true})])}).strict();
type Tags=z.infer<typeof sourceTags>;
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// Passmedicine uses these shorter condition labels in its UKMLA links.
const conditionAliases:Record<string,string>=Object.fromEntries(Object.entries({
  'Alcohol/opioid withdrawal':'C21','Bipolar affective disorder':'C49','Bone tumours':'C52','Childhood hip/leg disorders':'C81',
  'Coagulation disorders':'C91','Complications of fractures':'C94','Fractures':'C149','Miscarriage/intrauterine death':'C265',
  'Osteoporosis/fragility fractures':'C301','Polymyositis/dermatomyositis':'C341','Scleroderma/mixed connective tissue disease':'C384',
  'Seronegative spondyloarthropathies':'C389','Tachyarrhythmias':'C415','Vitamin B12/folate deficiency':'C451'
}).map(([s,id])=>[norm(s),id]));

export function tagResolver(topics:Row[]){
  const names=new Map<string,Set<string>>(),ids=new Map(topics.map(t=>[t.id,t.type]));
  for(const t of topics)for(const name of [t.label,...JSON.parse(t.aliases)]){
    const key=t.type+':'+norm(name),matches=names.get(key)??new Set<string>();matches.add(t.id);names.set(key,matches);
  }
  return (tags:Tags|null)=>{
    const unknown:string[]=[];
    function resolve(labels:string[],type:string){
      const result=new Set<string>();
      for(const label of labels){
        const matches=names.get(type+':'+norm(label));
        const alias=type==='Condition'?conditionAliases[norm(label)]:undefined;
        const id=ids.get(label)===type?label:matches?.size===1?[...matches][0]:!matches&&alias&&ids.get(alias)===type?alias:null;
        if(id)result.add(id);else unknown.push(label);
      }
      return [...result];
    }
    return {conditions:resolve(tags?.conditions??[],'Condition'),presentations:resolve(tags?.presentations??[],'Presentation'),unknown};
  };
}
export type Resolved=ReturnType<ReturnType<typeof tagResolver>>;
export function tagPlan(resolved:Resolved,maps:Row[]){
  const primary=maps.find(m=>m.role==='primary');
  const candidates=resolved.conditions.length?resolved.conditions:resolved.presentations;
  const target=candidates.includes(primary?.synapse_topic_id)?primary!.synapse_topic_id:candidates[0];
  const expectedSecondary=resolved.conditions.filter(id=>id!==target);
  function differs(m:Row){
    if(!target||resolved.unknown.length||m.status==='rejected')return false;
    const allowed=m.role==='primary'?candidates:expectedSecondary;
    return !allowed.includes(m.synapse_topic_id)||(m.ukmla_condition&&!resolved.conditions.includes(m.ukmla_condition))||
      (m.ukmla_presentation&&!resolved.presentations.includes(m.ukmla_presentation))||false;
  }
  const different=maps.filter(differs).map(m=>m.revision);
  const extraNeeded=expectedSecondary.some(id=>!maps.some(m=>m.role==='secondary'&&m.synapse_topic_id===id&&(m.status==='confirmed'||m.source==='user')));
  const canReset=!!target&&!resolved.unknown.length&&!!primary&&primary.source!=='user'&&primary.status!=='rejected'&&
    (different.some(rev=>maps.some(m=>m.revision===rev&&m.source!=='user'))||primary.status==='proposed'||extraNeeded);
  return {target,expectedSecondary,different,canReset};
}
