import { DOMAINS } from './quiz.js';
export const RULE_VERSION = 'ccs-3-external';
const DAY = 86400000;
export function evidenceStats(rows) {
  const weight = rows.reduce((n,r)=>n+(r.weight??1),0);
  const earned = rows.reduce((n,r)=>n+(r.credit??Number(r.correct))*(r.weight??1),0);
  return {count:rows.length,weight,accuracy:weight?100*earned/weight:null};
}
export function sourceStats(rows) {
  return {native:evidenceStats(rows.filter(r=>r.source!=='external')),external:evidenceStats(rows.filter(r=>r.source==='external')),combined:evidenceStats(rows)};
}
function spaced(later,earlier) {
  const localDay=value=>value.length===10?value:new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  if(later.length===10||earlier.length===10)return Date.parse(localDay(later))-Date.parse(localDay(earlier))>=7*DAY;
  return Date.parse(later)-Date.parse(earlier)>=7*DAY;
}
const fresh = row=>row.source!=='external'||row.firstAttempt===1;

// rows are first selections, ordered by actual first exposure. Excluded/unmapped
// first exposures still consume the fingerprint: later retakes cannot gain credit.
export function eligibleEvidence(rows) {
  const seen = new Set();
  return [...rows].sort((a, b) => a.exposedAt.localeCompare(b.exposedAt) || (a.exposureOrder??0)-(b.exposureOrder??0) || a.eventId.localeCompare(b.eventId)).filter(r => {
    if (seen.has(r.fingerprint)) return false;
    seen.add(r.fingerprint);
    return r.completedAt && r.topicId && DOMAINS.includes(r.domain) && !r.excluded;
  });
}

function snapshot(rows) {
  const recent = rows.slice(-20);
  const accuracy = evidenceStats(recent).accuracy;
  const domains = DOMAINS.map(id => {
    const rs = recent.filter(r => r.domain === id);
    return { id, count: new Set(rs.map(r=>r.externalQuestionId??r.fingerprint??r.eventId)).size, accuracy: evidenceStats(rs).accuracy };
  });
  const assessments = [...new Set(rows.map(r => r.sessionId))].map(id => {
    const rs = rows.filter(r => r.sessionId === id && fresh(r));
    return { at: rs[0]?.completedAt, count: rs.length, accuracy: evidenceStats(rs).accuracy };
  }).filter(a => a.count >= 5).sort((a,b) => a.at.localeCompare(b.at));
  const latest = assessments.at(-1);
  const retained = latest && latest.accuracy >= 85 && assessments.some(a => spaced(latest.at,a.at));
  const covered = domains.every(d => d.count >= 2);
  const clinical=recent.filter(r=>r.learningStage==='clinical');
  const applied=clinical.length>=5&&clinical.filter(r=>r.correct).length/clinical.length>=.8;
  let status = !recent.length ? 'Untested' : accuracy < 50 ? 'Red' : 'Amber';
  if (accuracy >= 85 && covered && domains.every(d => d.accuracy >= 50) && retained && applied) status = 'Green';
  const reasons = [];
  if (!recent.length) reasons.push('No eligible first-attempt evidence');
  else {
    if (accuracy < 85) reasons.push('Recent accuracy below 85%');
    if (!covered) reasons.push('Need two questions in each domain');
    if (domains.some(d => d.count && d.accuracy < 50)) reasons.push('A domain is below 50%');
    if (!retained) reasons.push('Need a successful fresh reassessment at least seven days later');
    if (!applied) reasons.push('Need five clinical-application questions with at least 80% accuracy in the recent window');
  }
  return { status, accuracy, domains, applicationEvidence:clinical.length,coverage: domains.filter(d => d.count >= 2).length, reason: reasons.join('; ') || 'Knowledge coverage, application and retention demonstrated' };
}

export function calculateCompetency(rows, now = new Date().toISOString()) {
  rows = [...rows].sort((a,b) => a.completedAt.localeCompare(b.completedAt) || a.exposedAt.localeCompare(b.exposedAt) || (a.exposureOrder??0)-(b.exposureOrder??0) || a.eventId.localeCompare(b.eventId));
  const current = snapshot(rows);
  let interval = current.status === 'Red' ? 3 : current.status === 'Amber' ? 7 : 14;
  // Extend only on successful, spaced, fresh assessments; retries don't extend it.
  let previousGreen = null, greenChecks = 0;
  const sessions = [...new Set(rows.map(r => r.sessionId))];
  const prefix = [];
  for (const sessionId of sessions) {
    const sessionRows = rows.filter(r => r.sessionId === sessionId), at = sessionRows[0].completedAt;
    prefix.push(...sessionRows);
    const s = snapshot(prefix);
    if (s.status !== 'Green') { previousGreen = null; greenChecks = 0; continue; }
    if (!previousGreen) { previousGreen = at; greenChecks = 1; }
    else if (sessionRows.filter(fresh).length >= 5 && evidenceStats(sessionRows.filter(fresh)).accuracy >= 85 && spaced(at,previousGreen)) {
      greenChecks++; previousGreen = at;
    }
  }
  if (current.status === 'Green') interval = greenChecks >= 3 ? 56 : greenChecks >= 2 ? 28 : 14;
  const lastAssessed = rows.at(-1)?.completedAt ?? null;
  const reviewAnchor = current.status === 'Green' ? previousGreen : lastAssessed;
  const nextReview = reviewAnchor ? new Date(Date.parse(reviewAnchor) + interval * DAY).toISOString() : null;
  return { ...current, ruleVersion: RULE_VERSION, evidenceCount: rows.length, lastAssessed, nextReview, overdue: !!nextReview && nextReview < now };
}
