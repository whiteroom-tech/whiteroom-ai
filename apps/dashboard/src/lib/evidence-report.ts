// The auditor's readable report (SOC 2 evidence spec Rev 1.4.1, §7.1). Built
// in the browser from the signed packet that was saved as JSON, as the exam
// export's readable copy is: one static HTML page, no script, no link, a CSP
// meta, light and dark. It prints to PDF. It holds nothing the JSON doesn't,
// and says the JSON file is the signed record.

import { esc, REPORT_CSP, REPORT_STYLE } from '@/lib/sandbox/practice/report';
import { when } from '@/lib/review-report';
import { dayWords } from '@/lib/where';
import {
  COUNTED_STATES, coverageLines, FACT_STATUS, incompleteWhy, MANAGEMENT_LINE, providerDecision, reasonText, requestIdWords, STATE_LABEL, STATE_TONE,
  type EvidenceCounts, type EvidenceCoverage, type EvidenceFact, type PacketRequest, type SignedPacket,
} from '@/lib/evidence';

const STYLE = `<style>
.state{display:inline-block;border:1px solid currentColor;border-radius:6px;padding:0 6px;font-size:12px;font-weight:600;white-space:nowrap}
.s-ok{color:var(--ok)}.s-bad{color:var(--bad)}.s-warn{color:var(--wait)}.s-muted{color:var(--ink2)}
.flag{border:1px solid var(--wait);color:var(--wait);border-radius:10px;padding:10px 14px}.flag.done{border-color:var(--ok);color:var(--ok)}
.flag p{margin:2px 0}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;overflow-wrap:anywhere}
h3 code{font-size:inherit}td,p,li{overflow-wrap:anywhere}.card + .card{margin-top:12px}dl{margin:0}dt{font-weight:600;margin-top:8px}dd{margin:0}
@media print{.card{break-inside:avoid}}
</style>`;

const day = (d: string | null) => (d ? esc(dayWords(d)) : '<span class="muted">None</span>');
const stateMark = (s: PacketRequest['state']) => `<span class="state s-${STATE_TONE[s]}">${esc(STATE_LABEL[s])}</span>`;
const none = (what: string) => `<p class="muted">${esc(what)}</p>`;

function countsTable(c: EvidenceCounts): string {
  return `<table><thead><tr>${COUNTED_STATES.map((s) => `<th>${esc(STATE_LABEL[s])}</th>`).join('')}<th>Total</th></tr></thead>
<tbody><tr>${COUNTED_STATES.map((s) => `<td>${esc(c[s])}</td>`).join('')}<td>${esc(c.total)}</td></tr></tbody></table>`;
}

function factHtml(f: EvidenceFact, reliedOn: boolean): string {
  const agents = f.agents && f.agents.notPassed.length > 0 ? `<p>Agents not passed (${esc(f.agents.notPassed.length)} of ${esc(f.agents.total)}): ${f.agents.notPassed.map((a) => `<code>${esc(a)}</code>`).join(', ')}</p>` : '';
  return `<li><strong>${esc(f.label)}</strong>: ${esc(FACT_STATUS[f.status] ?? f.status)}${reliedOn ? '' : ' <span class="muted">(the control doesn’t rely on it)</span>'}
${f.reason ? `<p class="muted">${esc(f.reason)}</p>` : ''}${agents}
${f.limits.length ? `<p class="muted">What WhiteRoom can’t see: ${f.limits.map(esc).join(' ')}</p>` : ''}</li>`;
}

function requestHtml(r: PacketRequest, facts: readonly EvidenceFact[]): string {
  const c = r.control;
  const mapped = r.facts.map((m) => ({ m, f: facts.find((x) => x.check === m.check) })).filter((x): x is { m: PacketRequest['facts'][number]; f: EvidenceFact } => !!x.f);
  return `<div class="card" data-request="${esc(r.id)}">
<h3><code>${esc(requestIdWords(r.id))}</code> ${esc(r.title)} ${stateMark(r.state)}</h3>
${r.reasons.length ? `<ul>${r.reasons.map((x) => `<li>${esc(reasonText(x, facts))}</li>`).join('')}</ul>` : ''}
<dl>
<dt>The control</dt>
<dd>${c ? `<p>${esc(c.description)}</p><p class="muted">Owner: ${esc(c.owner)}${c.frequency ? ` · Runs: ${esc(c.frequency)}` : ''} · Due: ${day(c.dueDate)} · Version ${esc(c.version)}, saved ${esc(when(c.createdAt))} by <code>${esc(c.preparedBy)}</code></p>` : none('Not written.')}</dd>
<dt>What WhiteRoom saw</dt>
<dd>${mapped.length ? `<ul>${mapped.map(({ m, f }) => factHtml(f, m.reliedOn)).join('')}</ul>` : none('WhiteRoom has no record for this request.')}</dd>
<dt>The owner’s references</dt>
<dd>${c?.refs.length ? `<ul>${c.refs.map((x) => `<li>${esc(x.label)}${x.id ? ` · <code>${esc(x.id)}</code>` : ''}${x.date ? ` · ${day(x.date)}` : ''}</li>`).join('')}</ul>` : none('None.')}</dd>
<dt>Review</dt>
<dd>${r.decisions.length ? `<ul>${r.decisions.map((d) => `<li>${d.outcome === 'accepted' ? 'Accepted' : 'Returned'} ${esc(when(d.decidedAt))} by <code>${esc(d.actor)}</code>, on control version ${esc(d.controlVersion)}${d.current ? '' : ' <span class="muted">(no longer current)</span>'}${d.reason ? `<br>${esc(d.reason)}` : ''}</li>`).join('')}</ul>${r.earlierDecisions > 0 ? `<p class="muted">${esc(r.earlierDecisions)} earlier, not listed.</p>` : ''}` : none('No decision yet.')}</dd>
${r.procedure ? `<dt>What to check</dt><dd>${esc(r.procedure)}</dd>` : ''}
</dl></div>`;
}

/** The report for a signed packet. Every value comes from the packet. */
export function evidenceReportHtml(s: SignedPacket): string {
  const p = s.export, m = p.manifest, sc = p.scope, sig = s.signature;
  const coverage: EvidenceCoverage = { ...p.coverage, knownAgents: m.knownAgents, activity: m.activityCoverage };
  const cov = coverageLines(coverage);
  const why = incompleteWhy(p);
  const title = `${p.framework.name} evidence`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WhiteRoom · ${esc(title)}</title>
${REPORT_STYLE}${STYLE}</head><body><main>
<p class="muted">WHITEROOM · ${esc(p.framework.name.toUpperCase())} EVIDENCE</p>
<h1>${esc(sc.systemName.value)}: ${esc(title)}</h1>
<p class="muted">Fleet ${esc(m.fleetId)} · ${esc(p.framework.name)}, catalog ${esc(p.framework.catalogVersion)} · Scope revision ${esc(m.scopeRev)}${m.scopeStatus === 'off' ? ' (turned off)' : ''}</p>
<div class="flag${m.complete ? ' done' : ''}" data-complete="${m.complete}"><p><strong>${m.complete ? 'Complete' : 'Incomplete'}</strong></p>
${m.complete ? '<p>Every request is reviewed, the known agents are reconciled and no gap in activity was found.</p>' : why.map((w) => `<p data-why>${esc(w)}</p>`).join('\n')}</div>
<table><tbody>
<tr><th>Target date</th><td>${day(m.targetDate)}</td></tr>
<tr><th>Settings read</th><td>${esc(when(m.settingsReadAt))}</td></tr>
<tr><th>Agents last scanned</th><td>${esc(when(m.agentsScannedAt))}</td></tr>
<tr><th>Made</th><td>${esc(when(m.generatedAt))}</td></tr>
<tr><th>Coverage</th><td>${esc(cov.known)}<br>${esc(cov.activity)}<br><span class="muted">Activity is the last ${esc(p.coverage.windowDays)} days.</span></td></tr>
</tbody></table>
<p><strong>The JSON file is the signed record. This page is a readable copy of it.</strong> How to check the file’s signature is at the end.</p>
<p class="muted">${esc(MANAGEMENT_LINE)}</p>

<h2>Scope</h2>
<div class="card"><dl>
<dt>Service <span class="muted">(${esc(sc.service.tag)})</span></dt><dd>${esc(sc.service.value)}</dd>
<dt>Agents in scope <span class="muted">(${esc(sc.agentsIn.tag)})</span></dt>
<dd>${sc.agentsIn.value.length ? sc.agentsIn.value.map((a) => (a.name ? `${esc(a.name)} <code>${esc(a.id)}</code>` : `<code>${esc(a.id)}</code>`)).join(', ') : '<span class="muted">None</span>'}</dd>
<dt>Agents left out</dt>
<dd>${sc.agentsOut.value.length ? `<ul>${sc.agentsOut.value.map((a) => `<li><code>${esc(a.id)}</code>: ${esc(a.reason)}</li>`).join('')}</ul>` : '<span class="muted">None</span>'}</dd>
${sc.newAgents?.length ? `<dt>New agents with no decision</dt><dd>${sc.newAgents.map((a) => `<code>${esc(a)}</code>`).join(', ')}</dd>` : ''}
${sc.newAgents === null ? '<dt>New agents</dt><dd>The agent scan was cut short, so WhiteRoom couldn’t check for new agents.</dd>' : ''}
<dt>Providers <span class="muted">(${esc(sc.providers.tag)})</span></dt>
<dd>${sc.providers.value.length ? `<ul>${sc.providers.value.map((x) => `<li>${esc(x.name)}: ${esc(providerDecision(x))}${x.note ? `. ${esc(x.note)}` : ''}</li>`).join('')}</ul>` : '<span class="muted">None listed</span>'}</dd>
<dt>${esc(sc.vendor.name)}</dt><dd>Listed as a vendor. ${esc(sc.vendor.line)}</dd>
${sc.reviewDays ? `<dt>Re-review</dt><dd>An accepted request is reviewed again after ${esc(sc.reviewDays)} days.</dd>` : ''}
</dl></div>

<h2>Requests by state</h2>
${countsTable(m.counts)}
${m.ownCounts.total > 0 ? `<p class="muted">The owner’s own requests, counted apart:</p>${countsTable(m.ownCounts)}` : ''}

<h2>Requests</h2>
${p.requests.map((r) => requestHtml(r, p.facts)).join('\n')}

${p.ownRequests.length ? `<h2>The owner’s own requests</h2>\n${p.ownRequests.map((r) => requestHtml(r, p.facts)).join('\n')}` : ''}

${p.notApplicable.length ? `<h2>Not applicable</h2><div class="card"><ul>${p.notApplicable.map((n) => `<li><code>${esc(n.id)}</code>: ${esc(n.reason)}</li>`).join('')}</ul></div>` : ''}

<h2>Statements</h2>
<div class="card"><ul>${p.statements.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>

<h2>How to check the file</h2>
<div class="card" data-verify>
<p>The JSON file holds <code>export</code> and <code>signature</code>. The signature is ${esc(sig.algorithm === 'ed25519' ? 'Ed25519' : sig.algorithm)}, in base64.</p>
<p>It covers this object: <code>{ kind: "${esc(sig.kind)}", schema: ${esc(sig.schema)}, ...export, signedAt }</code>, with <code>kind</code>, <code>schema</code> and <code>signedAt</code> taken from <code>signature</code>, written as JSON with every object’s keys sorted and no spaces, in UTF-8.</p>
<p>Public key (base64, DER SPKI):<br><code data-public-key>${esc(sig.publicKey)}</code></p>
<p class="muted">Signed ${esc(when(sig.signedAt))} (${esc(sig.signedAt)}). Any Ed25519 library can check the signature against those bytes and this key. Then confirm with WhiteRoom that the key was in use for your region on that date.</p>
${sig.ephemeralKey ? '<p class="bad">This file was signed with a temporary key, so it can’t be tied to WhiteRoom later.</p>' : ''}
</div>
</main></body></html>`;
}
