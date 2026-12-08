// A review's downloadable report (industry checks Rev 10, Phase 2; N7 lets a
// reviewer download too). Built in the browser from review_get's reply, in
// the practice report's format (lib/sandbox/practice/report.ts): one static
// HTML page, no script, a CSP meta. It holds the rows by question, the state
// and why it needs another look, the sign-off history with names and
// exceptions, the industry and its version, the evidence digest, and the
// practice run's id and date. No engine route: the engine refuses reviewers
// on the practice report route.

import { esc, REPORT_CSP, REPORT_STYLE } from '@/lib/sandbox/practice/report';
import { coverageText, DRAFT_LABEL, EVIDENCE_LABEL, isDraft, PASSED_ROW_NOTE, STATUS_LABEL } from '@/lib/packs';
import { allRows, groupReviewRows, OUTCOME_LABEL, ownerConfirmedText, requiredReasonText, reviewTitle, SIGNOFF_NOTE, signerText, STATE_LABEL, STATE_TONE } from '@/lib/reviews';
import type { AgentFootprint, ReviewDetail } from '@/lib/whiteroom/types';
import { count, cutNote, RULES_OFF, seenDay, FOOTPRINT_QUESTION, FOOTPRINT_TITLE, FOOTPRINT_UNAVAILABLE, footprintLimits, guardText, incompleteText, tagText, modelText, NOT_LABELED, SAW, scopeText, toolLine } from '@/lib/footprint';
import { formatInZone } from '@/lib/zone-time';
import { dataText, systemText, TOLD, type ToolLabels } from '@/lib/agent-register';

/** A time in a report: "Dec 5, 2026, 10:00 AM EST". Shared with the exam export's readable copy. */
export const when = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) || iso;
const day = (d: string) => formatInZone(`${d}T12:00:00Z`, { month: 'short', day: 'numeric', year: 'numeric' }) || d;
const TONE = { ok: 'ok', bad: 'bad', warn: 'wait', muted: 'muted' } as const;
const ROW_TONE = { passed: 'ok', not_passed: 'bad', not_set_up: 'wait', incomplete: 'wait', not_checked: 'muted', you_confirm: 'muted' } as const;

/** The linked agent's footprint, as the review shows it: every line marked "WhiteRoom saw", no pass or fail. */
function footprintHtml(f: AgentFootprint, labels: ToolLabels): string {
  const incomplete = incompleteText(f);
  const table = (head: string[], body: string[][], empty: string) => `<div class="card"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
${body.length ? body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n') : `<tr><td colspan="${head.length}" class="muted">${esc(empty)}</td></tr>`}
</tbody></table></div>`;
  const saw = `<span class="muted">${esc(SAW)}</span>`;
  const note = (list: 'models' | 'tools' | 'destinations') => { const n = cutNote(f, list); return n ? `\n<p class="muted">${esc(n)}</p>` : ''; };
  const notLabeled = `<span class="muted">${esc(NOT_LABELED)}</span>`;
  // The owner's label, marked "You told us", or "Not labeled yet".
  const told = (text: string | null) => (text ? `${esc(text)}<br><span class="muted">${esc(TOLD)}</span>` : notLabeled);
  const label = (tool: string) => (Object.hasOwn(labels, tool) ? labels[tool] : undefined);
  return `<h3>${esc(FOOTPRINT_TITLE)} · ${esc(SAW)}</h3>
<p class="muted">What this agent used through WhiteRoom. A list, not a check. ${esc(scopeText(f))}</p>
${incomplete ? `<p class="wait">${esc(incomplete)}</p>` : ''}
${f.rulesOn ? '' : `<p class="muted">${esc(RULES_OFF)}</p>`}
${table(['Provider and model', 'Calls', 'Last seen', 'Source'], f.models.map((m) => [`${esc(m.provider)}<br><span class="muted">${esc(modelText(m))}</span>`, esc(count(m.calls)), esc(seenDay(m.lastSeen)), saw]), 'No models seen.')}${note('models')}
${table(['Tool', 'Guarded by', 'System', 'Data', 'Source'], f.tools.map((t) => [t, tagText(t.tags)] as const).map(([t, tag]) => [`<strong>${esc(t.name)}</strong><br><span class="muted">${esc(toolLine(t))}${tag ? `<br>${esc(tag)}` : ''}</span>`, esc(guardText(t.guards)), told(systemText(label(t.name))), told(dataText(label(t.name))), saw]), 'No tools seen.')}${note('tools')}
${table(['Place its tools sent to', 'Tool', 'Last seen', 'Source'], f.destinations.map((x) => [esc(x.domain), esc(x.tool), esc(seenDay(x.lastSeen)), saw]), 'No places seen.')}${note('destinations')}
<p class="muted">What the footprint doesn’t show:</p>
<ul>${footprintLimits(f).map((l) => `<li class="muted">${esc(l)}</li>`).join('')}</ul>`;
}

/**
 * `footprint`: the linked agent's, once loaded; 'unavailable' when it was
 * expected but hadn't loaded (still loading, or the read failed), so the report
 * says so rather than leaving it out silently; null when there is none to show.
 * `labels`: the owner's tool labels from the agent register, shown as "You told us".
 */
export function reviewReportHtml(d: ReviewDetail, names: Record<string, string> = {}, now = new Date(), footprint: AgentFootprint | 'unavailable' | null = null, labels: ToolLabels = {}): string {
  const { review } = d;
  const rows = allRows(d);
  const groups = groupReviewRows(review.packId, rows);
  // Under its question; after the rows if the industry has no such question.
  const fp = footprint === 'unavailable' ? `<h3>${esc(FOOTPRINT_TITLE)}</h3>\n<p class="wait">${esc(FOOTPRINT_UNAVAILABLE)}</p>` : footprint ? footprintHtml(footprint, labels) : '';
  const placed = groups.some((g) => g.question?.id === FOOTPRINT_QUESTION);
  const label = (id: string) => rows.find((r) => r.id === id)?.label ?? id;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WhiteRoom review · ${esc(review.id.slice(0, 10))}</title>
${REPORT_STYLE}</head><body><main>
<p class="muted">WHITEROOM · REVIEW REPORT</p>
<h1>Review: ${esc(reviewTitle(review.packId, review.agentType))}</h1>
<p class="${TONE[STATE_TONE[d.state]]}"><strong>${esc(STATE_LABEL[d.state])}</strong></p>
${d.state === 'review_required' ? `<ul>${d.reviewRequired.map((r) => `<li>${esc(requiredReasonText(r))}</li>`).join('')}</ul>` : ''}
<p class="muted">Fleet ${esc(review.fleetId)} · Agent ${esc(review.agentId ?? `${review.practiceAgentId} (not linked)`)} · Industry ${esc(review.packId)} version ${esc(review.packVersion)} · Review ${esc(review.id)}</p>
<p class="muted">Practice test ${esc(review.practiceRunId)}, ended ${esc(when(review.run.endedAt))}${review.origin === 'sandbox' ? ', in the Sandbox' : ''}. Evidence digest ${esc(review.evidence.digest)}, taken ${esc(when(review.evidence.takenAt))}.</p>
${review.run.note ? `<p class="muted">${esc(review.run.note)}</p>` : ''}
${isDraft(d.counselReviewedOn) ? `<p class="wait" data-draft>${esc(DRAFT_LABEL)}</p>` : ''}
${d.rows.settings === null ? '<p class="muted">The linked agent isn’t one this fleet expects any more, so its settings couldn’t be read.</p>' : ''}
${groups.map((g) => `<h2>${esc(g.question?.label ?? 'Other rows')}</h2>
<div class="card"><table><thead><tr><th>Row</th><th>Result</th><th>From</th></tr></thead><tbody>
${g.rows.map((r) => `<tr><td><strong>${esc(r.label)}</strong>${r.status !== 'passed' && r.reason ? `<br><span class="muted">${esc(r.reason)}</span>` : ''}</td><td class="${ROW_TONE[r.status]}">${esc(STATUS_LABEL[r.status])}</td><td class="muted">${esc(EVIDENCE_LABEL[r.evidence])}</td></tr>`).join('\n')}
</tbody></table></div>${g.question?.id === FOOTPRINT_QUESTION ? `\n${fp}` : ''}`).join('\n')}
${placed ? '' : fp}
<h2>Sign-off history</h2>
<div class="card">${d.signoffs.length ? d.signoffs.map((s) => `<p><strong>${esc(OUTCOME_LABEL[s.outcome])}</strong> · ${esc(signerText(s.signer, s.role, names))}${s.role === 'reviewer' ? ' (reviewer)' : ' (owner)'} · ${esc(when(s.signedAt))}${s.agentId ? ` · for ${esc(s.agentId)}` : ''} · industry version ${esc(s.packVersion)}
${s.coverage ? `<br><span class="muted" data-coverage>${esc(coverageText(s.coverage))}</span>` : ''}
${s.ownerStatement === true ? `<br><span class="muted">${esc(ownerConfirmedText(d, s))}</span>` : ''}
${s.exceptions.map((e) => `<br><span class="muted">Exception: ${esc(label(e.rowId))}: ${esc(e.reason)} · owner ${esc(e.owner)} · ends ${esc(day(e.endsOn))}</span>`).join('')}</p>`).join('\n') : '<p class="muted">Not signed off yet.</p>'}</div>
<p class="muted">${esc(SIGNOFF_NOTE)} ${esc(PASSED_ROW_NOTE)}</p>
<p class="muted">Downloaded ${esc(when(now.toISOString()))}.</p>
</main></body></html>`;
}

/** "whiteroom-review-2026-12-05-rv_1a2b3c4.html". */
export function reviewReportFileName(reviewId: string, now = new Date()): string {
  return `whiteroom-review-${now.toISOString().slice(0, 10)}-${reviewId.slice(0, 10).replace(/[^A-Za-z0-9_-]/g, '')}.html`;
}
