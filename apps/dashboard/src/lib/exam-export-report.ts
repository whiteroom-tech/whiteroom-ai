// The exam export's readable copy (industry checks Phase 4, PR 3). Built in
// the browser from the same signed reply that was saved as JSON, in the
// review report's format: one static HTML page, no script, a CSP meta, light
// and dark. It can be opened, printed or saved as PDF. It says the JSON file
// is the signed record.
//
// Each answer shows its exam item id and a source mark: "WhiteRoom saw",
// "You told us" or "Not covered". The values are shown as the engine sent
// them; nothing is worked out here.

import { esc, REPORT_CSP, REPORT_STYLE } from '@/lib/sandbox/practice/report';
import { when } from '@/lib/review-report';
import { DECISION_ROLE_LABEL, RISK_LABEL, STATUS_LABEL } from '@/lib/agent-register';
import { DRAFT_LINE, exportSourceName, exportWhereOf, isExportField, leftOutText, SIGNED_RECORD_LINE, SOURCE_LABEL, type ExportField, type ExportSource, type LeftOut, type SignedExport } from '@/lib/industry-export';
import { dayWords, NOT_SET, WHERE_TITLE, whereLong } from '@/lib/where';


/** The source marks' look, added to the shared report style. */
const MARK_STYLE = `<style>
.mark{display:inline-block;border:1px solid currentColor;border-radius:6px;padding:0 6px;font-size:12px;white-space:nowrap}
.mark-whiteroom_saw{color:var(--ink);font-weight:600}.mark-you_told_us{color:var(--wait)}.mark-not_covered{color:var(--ink2);border-style:dashed}
.item{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600}
.draft{border:1px solid var(--wait);color:var(--wait);border-radius:10px;padding:10px 14px;font-weight:600}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;overflow-wrap:anywhere}
td ul{margin:4px 0;padding-left:18px}.nest{padding-left:14px}
.card + .card{margin-top:12px}
table.fields{table-layout:fixed}table.fields col.i{width:30%}table.fields col.s{width:130px}td{overflow-wrap:break-word}
@media (max-width:640px){table.fields,table.fields tbody,table.fields tr,table.fields td{display:block;width:auto}table.fields thead{display:none}table.fields tr{border-top:1px solid var(--line);padding:8px 0}table.fields tr:first-child{border-top:0}table.fields td{border-top:0;padding:2px 0}.card{padding:12px 14px}}
@media print{.card{break-inside:avoid}}
</style>`;

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const plural = (k: number, one: string, many: string) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;

/**
 * What the engine flagged about its own coverage, one plain line each, so a
 * printed copy never reads as complete when it isn't. Only flags that are set
 * or above zero.
 */
export function coverageWarnings(c: Record<string, unknown>): string[] {
  return [
    c.scanTimedOut === true && 'The scan timed out, so counts may be low.',
    c.scanLimitHit === true && 'The scan hit its limit, so counts may be low.',
    c.gapsFound === true && 'WhiteRoom found gaps in what it recorded, so some calls may be missing.',
    c.recordingOn === false && 'Call recording is off, so WhiteRoom saw less than usual.',
    n(c.callsNotRecorded) > 0 && `${plural(n(c.callsNotRecorded), 'call wasn’t', 'calls weren’t')} recorded.`,
    n(c.unnamedCalls) > 0 && `${plural(n(c.unnamedCalls), 'call', 'calls')} named no agent, so ${n(c.unnamedCalls) === 1 ? 'it isn’t' : 'they aren’t'} counted for any agent.`,
    n(c.retiredLeftOut) > 0 && `${plural(n(c.retiredLeftOut), 'retired agent is', 'retired agents are')} left out.`,
    n(c.registerOnly) > 0 && `${plural(n(c.registerOnly), 'agent is', 'agents are')} only in your register: WhiteRoom hasn’t seen ${n(c.registerOnly) === 1 ? 'it' : 'them'} calling.`,
  ].filter((x): x is string => typeof x === 'string');
}

/** "agentsSeenCalling" → "Agents seen calling". */
function words(key: string): string {
  const s = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const isPlain = (v: unknown) => v === null || typeof v !== 'object';

/** A value as the engine sent it, in plain HTML: lists as lists, objects as "Key: value" lines. */
export function valueHtml(v: unknown): string {
  if (v === null || v === undefined) return '<span class="muted">None</span>';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return esc(v.toLocaleString('en-US'));
  if (typeof v === 'string') return v ? esc(v) : '<span class="muted">Blank</span>';
  if (Array.isArray(v)) {
    if (!v.length) return '<span class="muted">None</span>';
    if (v.every(isPlain)) return v.map((x) => valueHtml(x)).join(', ');
    return `<ul>${v.map((x) => `<li>${valueHtml(x)}</li>`).join('')}</ul>`;
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (!entries.length) return '<span class="muted">None</span>';
  return entries.map(([k, x]) => (isPlain(x) || (Array.isArray(x) && x.every(isPlain))
    ? `<div>${esc(words(k))}: ${k === 'answered' && x === null ? '<span class="muted">No reply</span>' : valueHtml(x)}</div>`
    : `<div>${esc(words(k))}:<div class="nest">${valueHtml(x)}</div></div>`)).join('');
}

export const markHtml = (s: ExportSource) => `<span class="mark mark-${esc(s)}">${esc(SOURCE_LABEL[s])}</span>`;

/** The register's values the engine sends as ids, in the words the register panel uses. */
const VALUE_WORDS: Record<string, Record<string, string>> = {
  'A.inv.4': RISK_LABEL,
  'A.2': STATUS_LABEL,
  'C.9': DECISION_ROLE_LABEL,
};
const shown = (f: ExportField): unknown => {
  const words = Object.hasOwn(VALUE_WORDS, f.item) ? VALUE_WORDS[f.item] : null;
  return words && typeof f.value === 'string' && Object.hasOwn(words, f.value) ? words[f.value] : f.value;
};

/** One answer: its item id and label, the value with its notes, and the source mark. `said`: a note the page already shows once, left off the row. */
function fieldRow(f: ExportField, items: Record<string, string>, said?: string): string {
  const label = Object.hasOwn(items, f.item) ? items[f.item] : '';
  const notes = [f.note, f.lowerBound].filter((x): x is string => !!x && typeof x === 'string' && x !== said);
  return `<tr data-item="${esc(f.item)}"><td><span class="item">${esc(f.item)}</span>${label ? `<br><span class="muted">${esc(label)}</span>` : ''}</td>`
    + `<td>${[...(f.source === 'not_covered' ? [] : [valueHtml(shown(f))]), ...notes.map((n) => `<span class="muted">${esc(n)}</span>`)].join('<br>')}</td>`
    + `<td>${markHtml(f.source)}</td></tr>`;
}

function fieldTable(fields: unknown[], items: Record<string, string>, said?: string): string {
  const rows = fields.filter(isExportField);
  return `<div class="card"><table class="fields"><colgroup><col class="i"><col><col class="s"></colgroup><thead><tr><th>Exam item</th><th>Answer</th><th>Source</th></tr></thead><tbody>
${rows.map((f) => fieldRow(f, items, said)).join('\n')}
</tbody></table></div>`;
}

/** The fields of an object, in the order the engine sent them. */
const fieldsOf = (o: Record<string, unknown>) => Object.values(o).filter(isExportField);

const WHY: Record<string, string> = { high_risk: 'rated High', consumer_impact: 'direct consumer impact', financial_impact: 'material financial impact' };

/**
 * "Where each agent operates" (regulations by agent spec 7.4): one card per agent the export says it for, with the
 * "You told us" mark and the regulations that apply. Its own label, not an exam item. Empty for an export without it.
 */
export function whereSectionHtml(e: SignedExport['export'], agentTitle: (id: string) => string): string {
  const rows = e.agents.flatMap((a) => { const w = exportWhereOf(a); return w ? [{ id: a.agentId, w }] : []; });
  if (rows.length === 0) return '';
  const names = (ids: string[]) => ids.map((id) => esc(exportSourceName(e.pack.sources, id))).join('; ');
  return `<h2>Where each agent operates</h2>
${rows.map(({ id, w }) => `<div class="card" data-where-agent="${esc(id)}"><p><strong>${agentTitle(id)}</strong></p>
<p>${esc(WHERE_TITLE)}: ${w.codes ? esc(whereLong(w.codes)) : `<span class="muted">${esc(NOT_SET)}</span>`} ${markHtml('you_told_us')}</p>
${!w.codes && w.note ? `<p class="muted">${esc(w.note)}</p>` : ''}
${w.regulations ? `<p>Regulations that apply: ${w.regulations.applies.length ? names(w.regulations.applies) : '<span class="muted">None</span>'}</p>
${w.regulations.notHere.length ? `<p class="muted">Not where this agent operates: ${names(w.regulations.notHere)}</p>` : ''}
${w.regulations.notYet.length ? `<p class="muted">Not in force yet: ${w.regulations.notYet.map((n) => `${esc(exportSourceName(e.pack.sources, n.source))} (from ${esc(dayWords(n.from))})`).join('; ')}</p>` : ''}` : ''}
</div>`).join('\n')}
`;
}

/** `leftOut`: registers the BFF couldn't send, so the copy says they're blank (they aren't in the signed file at all). */
export function examExportHtml(s: SignedExport, leftOut: LeftOut | null = null, linesWritten: string | null = null): string {
  const e = s.export;
  const sig = s.signature;
  const items = e.items ?? {};
  const name = (id: string) => e.agents.find((a) => a.agentId === id)?.name ?? null;
  const agentTitle = (id: string) => { const n = name(id); return n ? `${esc(n)} <span class="muted">${esc(id)}</span>` : esc(id); };
  const rowsWithAgents = e.exhibitA.rows.filter((r) => r.agents.length > 0);
  const dRows = e.exhibitD.rows.filter((r) => Array.isArray(r.value) && r.value.length > 0);
  const sources = (Object.keys(SOURCE_LABEL) as ExportSource[]).map((k) => `<p>${markHtml(k)} ${esc(e.sources?.[k] ?? '')}</p>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WhiteRoom exam export · ${esc(e.pack.name)}</title>
${REPORT_STYLE}${MARK_STYLE}</head><body><main>
<p class="muted">WHITEROOM · EXAM EXPORT</p>
<h1>${esc(e.pack.name)}: exam export</h1>
${e.draft ? `<p class="draft" data-draft>${esc(DRAFT_LINE)}</p>` : ''}
${leftOut ? `<p class="draft" data-left-out>${esc(leftOutText(leftOut))}</p>` : ''}
${linesWritten ? `<p class="muted" data-lines-written>Lines written: ${esc(linesWritten)}</p>` : ''}
<p class="muted">Laid out like the ${esc(e.supplement.name)} ${esc(e.supplement.version)}. Fleet ${esc(e.fleetId)} · Signed ${esc(when(sig.signedAt))} · Industry version ${esc(e.pack.version)} · Mapping version ${esc(e.mappingVersion)}</p>
<p><strong>${esc(SIGNED_RECORD_LINE)}</strong></p>
${e.reading ? `<p class="muted">${esc(e.reading)}</p>` : ''}
<p class="muted">${esc(e.lowerBound)}</p>

<h2>What the marks mean</h2>
<div class="card">${sources}</div>

<h2>What this covers</h2>
<div class="card"><p>${esc(e.coverage.agents.toLocaleString('en-US'))} ${e.coverage.agents === 1 ? 'agent' : 'agents'} ${markHtml('whiteroom_saw')}</p>
${coverageWarnings(e.coverage).map((w) => `<p class="muted" data-coverage-warning>${esc(w)}</p>`).join('\n')}
${Array.isArray(e.coverage.limits) ? `<ul>${e.coverage.limits.map((l) => `<li class="muted">${esc(l)}</li>`).join('')}</ul>` : ''}
<p>Not covered by WhiteRoom:</p><ul>${e.notCovered.map((l) => `<li class="muted">${esc(l)}</li>`).join('')}</ul></div>

${whereSectionHtml(e, agentTitle)}<h2>Exhibit A: AI use by operational area</h2>
${e.exhibitA.note && e.exhibitA.note !== e.lowerBound ? `<p class="muted">${esc(e.exhibitA.note)}</p>` : ''}
${rowsWithAgents.length ? rowsWithAgents.map((r) => `<h3>${esc(r.area.value ?? 'No area set')}</h3>\n${fieldTable(fieldsOf(r as unknown as Record<string, unknown>), items, e.lowerBound)}`).join('\n')
    : '<p class="muted">No agents yet.</p>'}
<p class="muted">Areas with no agents are left out of this copy. The JSON file lists all of them.</p>
<h3>Inventory</h3>
${e.exhibitA.inventory.length ? e.exhibitA.inventory.map((a) => `<p><strong>${agentTitle(a.agentId)}</strong></p>\n${fieldTable(fieldsOf(a as unknown as Record<string, unknown>), items, e.lowerBound)}`).join('\n') : '<p class="muted">No agents yet.</p>'}

<h2>Exhibit B: evidence annex (partial)</h2>
${e.exhibitB.note ? `<p class="muted">${esc(e.exhibitB.note)}</p>` : ''}
${fieldTable(fieldsOf(e.exhibitB as unknown as Record<string, unknown>), items, e.lowerBound)}

<h2>Exhibit C: one form per agent</h2>
${e.exhibitC.note ? `<p class="muted">${esc(e.exhibitC.note)}</p>` : ''}
${e.exhibitC.forms.length ? e.exhibitC.forms.map((f) => `<h3>${agentTitle(f.agentId)}</h3>
<p class="muted">Why it has a form: ${esc(f.why.map((w) => WHY[w] ?? w).join(', '))}.</p>
${fieldTable(fieldsOf(f), items, e.lowerBound)}`).join('\n') : '<p class="muted">No agent needs a form: none is marked in use and rated High, or with consumer or financial impact.</p>'}

<h2>Exhibit D: data types (partial)</h2>
${e.exhibitD.note ? `<p class="muted">${esc(e.exhibitD.note)}</p>` : ''}
${fieldTable([...dRows, e.exhibitD.use, e.exhibitD.internalSource, e.exhibitD.thirdPartySource], items, e.lowerBound)}
${dRows.length ? '' : '<p class="muted">No tool is labeled with a data type yet.</p>'}

<h2>How to check this file</h2>
<div class="card" data-verify>
<p>The JSON file holds <code>export</code> and <code>signature</code>. The signature is ${esc(sig.algorithm === 'ed25519' ? 'Ed25519' : sig.algorithm)}, in base64.</p>
<p>It covers this object: <code>{ kind: "${esc(sig.kind)}", schema: ${esc(sig.schema)}, ...export, signedAt }</code>, with <code>kind</code>, <code>schema</code> and <code>signedAt</code> taken from <code>signature</code>. It is written as canonical JSON: object keys sorted at every level by UTF-16 code unit, arrays in order, no spaces, strings and numbers as JavaScript’s JSON.stringify writes them, in UTF-8.</p>
<p>Public key (base64, DER SPKI):<br><code data-public-key>${esc(sig.publicKey)}</code></p>
<p class="muted">Signed ${esc(when(sig.signedAt))} (${esc(sig.signedAt)}). Any Ed25519 library can check the signature against those bytes and this key. Then confirm with WhiteRoom that the key was in use for your region on that date.</p>
${sig.ephemeralKey ? '<p class="bad">This file was signed with a temporary key, so it can’t be tied to WhiteRoom later.</p>' : ''}
</div>
<p class="muted">It doesn’t certify any agent.</p>
</main></body></html>`;
}
