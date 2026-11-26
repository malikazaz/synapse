export function conditionCoverage(topics:any[]){
  const conditions=topics.filter(t=>t.type==='Condition');
  const counts=(source:'native'|'external'|'combined')=>{
    const seen=(t:any,key:'seen'|'correct')=>source==='combined'?t.coverageBySource.native[key]+t.coverageBySource.external[key]:t.coverageBySource[source][key];
    const conditionsSeen=conditions.filter(t=>seen(t,'seen')>0).length;
    return {conditionsSeen,conditionsCorrect:conditions.filter(t=>seen(t,'correct')>0).length,conditionsUntested:conditions.length-conditionsSeen};
  };
  return {total:conditions.length,native:counts('native'),external:counts('external'),combined:counts('combined')};
}
