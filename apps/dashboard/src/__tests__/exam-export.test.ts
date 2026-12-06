// The exam export's words and readable copy (industry checks Phase 4, PR 3):
// each refusal reads plainly, a reply this build can't show is refused, and
// the readable copy marks every answer with its exam item and source, says
// Draft until counsel has reviewed the mapping, and says how to check the file.
import { describe, expect, it } from 'vitest';
import { DRAFT_LINE, exportFileName, exportRefusal, readSignedExport, SIGNED_RECORD_LINE } from '@/lib/industry-export';
import { coverageWarnings, examExportHtml, valueHtml } from '@/lib/exam-export-report';
import { esc } from '@/lib/sandbox/practice/report';
import { sampleSignedExport } from '@/app/dev/industry/export-samples';

describe('exportRefusal', () => {
  it('register_changed names the agents and says to reopen and save them', () => {
    const one = exportRefusal(409, { reason: 'register_changed', detail: ['claims-intake'] });
    expect(one).toEqual({ reason: 'register_changed', agents: ['claims-intake'], text: 'The register for claims-intake changed since it was saved. Open that agent, save its register again, then download.' });
    const many = exportRefusal(409, { reason: 'register_changed', detail: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'] });
    expect(many.agents).toHaveLength(7);
    expect(many.text).toBe('The register for a1, a2, a3, a4, a5 and 2 more changed since they were saved. Open each agent, save their register again, then download.');
    expect(exportRefusal(409, { reason: 'register_changed', detail: 'a1' }).text).toMatch(/^The register changed since it was saved\./);
  });

  it('export_too_large says which bound', () => {
    expect(exportRefusal(413, { reason: 'export_too_large', detail: ['agents'] }).text).toBe('The export is too big: it covers at most 500 agents.');
    expect(exportRefusal(413, { reason: 'export_too_large', detail: ['bytes'] }).text).toBe('The export is too big to sign: at most 2 MB.');
    expect(exportRefusal(413, { reason: 'export_too_large' }).text).toMatch(/at most 500 agents and 2 MB/);
  });

  it('export_busy, export_timed_out, the plan, a pack that is off, and an older engine', () => {
    expect(exportRefusal(429, { reason: 'export_busy' }).text).toBe('WhiteRoom is making another export. Try again in a minute.');
    expect(exportRefusal(503, { reason: 'export_timed_out' }).text).toBe('The export took too long. Try again in a minute: it picks up where it stopped.');
    expect(exportRefusal(403, { reason: 'plan_required', error: 'Industry checks and sign-off are on the Individual plan and above.' }).text).toBe('Industry checks and sign-off are on the Individual plan and above.');
    expect(exportRefusal(409, { reason: 'pack_off' }).text).toBe('Turn these checks on before you download an export.');
    expect(exportRefusal(404, { reason: 'not_available' }).text).toBe('Exam exports aren’t available for this fleet.');
    expect(exportRefusal(400, { error: 'Unknown action: pack_export' })).toMatchObject({ reason: 'unknown_action' });
  });

  it('bad_entry names the agent when the BFF could, and never asks for a plain retry', () => {
    expect(exportRefusal(400, { reason: 'bad_entry', error: 'entries[1]: v must be 1.', detail: ['policy-helper'] }))
      .toEqual({ reason: 'bad_entry', agents: ['policy-helper'], text: 'The register for policy-helper can’t be read. Open it and save it again.' });
    expect(exportRefusal(400, { reason: 'bad_entry', error: 'entries[9]: v must be 1.' }))
      .toEqual({ reason: 'bad_entry', text: 'One agent’s register can’t be read. Open it and save it again.' });
  });

  it('a non-owner is told only the owner can download it', () => {
    expect(exportRefusal(403, { error: 'Only this fleet’s owner…', code: 'control_denied' })).toEqual({ reason: 'control_denied', text: 'Only the fleet’s owner can download the exam export.' });
    expect(exportRefusal(403, { error: 'Only the owner can do this.', reason: 'owner_only' }).text).toBe('Only the fleet’s owner can download the exam export.');
  });

  it('any other 403 is never read as “not the owner”: the server’s words, or a plain retry', () => {
    expect(exportRefusal(403, { error: 'Your WhiteRoom account isn’t linked to this fleet.' })).toEqual({ reason: 'refused', text: 'Your WhiteRoom account isn’t linked to this fleet.' });
    expect(exportRefusal(403, null)).toEqual({ reason: 'failed', text: 'Couldn’t make the export. Try again.' });
  });

  it('anything else is a plain retry', () => {
    expect(exportRefusal(502, { error: 'engine_unreachable' })).toEqual({ reason: 'failed', text: 'Couldn’t make the export. Try again.' });
    expect(exportRefusal(0, null).text).toBe('Couldn’t make the export. Try again.');
  });
});

describe('readSignedExport', () => {
  it('reads a signed industry export, and refuses another kind, schema or shape', () => {
    const s = sampleSignedExport();
    expect(readSignedExport(JSON.parse(JSON.stringify(s)))).not.toBeNull();
    expect(readSignedExport({ ...s, signature: { ...s.signature, kind: 'audit_export' } })).toBeNull();
    expect(readSignedExport({ ...s, signature: { ...s.signature, schema: 2 } })).toBeNull();
    expect(readSignedExport({ export: { ...s.export, exhibitA: null }, signature: s.signature })).toBeNull();
    expect(readSignedExport({ export: s.export })).toBeNull();
    expect(readSignedExport(null)).toBeNull();
  });

  it('refuses a reply with a field the readable copy reads missing or mistyped', () => {
    const s = sampleSignedExport();
    const e = s.export;
    const broken: unknown[] = [
      { ...e, coverage: { ...e.coverage, agents: '3' } },
      { ...e, coverage: { ...e.coverage, limits: 'all' } },
      { ...e, pack: { ...e.pack, name: undefined } },
      { ...e, supplement: { name: 'NAIC' } },
      { ...e, mappingVersion: '1' },
      { ...e, items: { 'A.1': 1 } },
      { ...e, sources: null },
      { ...e, notCovered: [1] },
      { ...e, agents: [{ name: 'x' }] },
      { ...e, exhibitA: { ...e.exhibitA, rows: [{ ...e.exhibitA.rows[0], agents: undefined }] } },
      { ...e, exhibitA: { ...e.exhibitA, inventory: [{}] } },
      { ...e, exhibitC: { ...e.exhibitC, forms: [{ agentId: 'a1' }] } },
      { ...e, exhibitD: { ...e.exhibitD, use: null } },
    ];
    for (const x of broken) expect(readSignedExport({ export: x, signature: s.signature })).toBeNull();
  });

  it('names the files by fleet, pack and day', () => {
    expect(exportFileName(sampleSignedExport(), 'json')).toBe('whiteroom-exam-export-sample-fleet-insurance-2026-12-05.json');
    expect(exportFileName(sampleSignedExport(), 'html')).toBe('whiteroom-exam-export-sample-fleet-insurance-2026-12-05.html');
    // Only a YYYY-MM-DD day from signedAt goes into the name.
    const s = sampleSignedExport();
    expect(exportFileName({ ...s, signature: { ...s.signature, signedAt: '../../x y/z' } }, 'json')).toBe('whiteroom-exam-export-sample-fleet-insurance-undated.json');
    expect(exportFileName({ ...s, export: { ...s.export, fleetId: '../a b' } }, 'json')).toBe('whiteroom-exam-export--a-b-insurance-2026-12-05.json');
  });
});

describe('the readable copy', () => {
  const html = examExportHtml(sampleSignedExport(true));

  it('marks every answer with one of the three sources', () => {
    expect(html).toContain('<span class="mark mark-whiteroom_saw">WhiteRoom saw</span>');
    expect(html).toContain('<span class="mark mark-you_told_us">You told us</span>');
    expect(html).toContain('<span class="mark mark-not_covered">Not covered</span>');
    // Every answer row carries a mark.
    const rows = html.match(/<tr data-item="[^"]+">.*?<\/tr>/g) ?? [];
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) expect(r).toMatch(/class="mark mark-(whiteroom_saw|you_told_us|not_covered)"/);
  });

  it('shows each answer’s exam item id, in v7 numbering with B ids naming their form', () => {
    for (const item of ['A.1', 'A.2', 'A.5', 'A.inv.4', 'B-N.2b', 'B-C.3', 'B-N.7', 'B-N.8a', 'B-N.8b', 'C.1', 'C.8', 'C.14', 'D.15', 'D.col.2']) {
      expect(html).toContain(`<span class="item">${item}</span>`);
    }
    expect(html).toContain('Limits and guardrails, and how adherence is known');
    // The reviewer's exceptions are their own C.8 field, marked "You told us".
    expect(html).toMatch(/<tr data-item="C\.8">.*Send rule added next sprint\..*mark-you_told_us/);
  });

  it('shows the Draft line while draft, and not once counsel has reviewed the mapping', () => {
    expect(html).toContain(`<p class="draft" data-draft>${DRAFT_LINE}</p>`);
    expect(DRAFT_LINE).toBe('Draft: the rule mapping hasn’t been reviewed by counsel.');
    expect(examExportHtml(sampleSignedExport(false))).not.toContain('data-draft');
  });

  it('says the JSON is the signed record, and how to check it: key, algorithm and canonical form', () => {
    expect(html).toContain(SIGNED_RECORD_LINE);
    const verify = html.slice(html.indexOf('data-verify'));
    expect(verify).toContain('Ed25519');
    expect(verify).toContain('<code data-public-key>c2FtcGxlLXB1YmxpYy1rZXktbm90LXJlYWw=</code>');
    expect(verify).toContain('<code>{ kind: "industry_export", schema: 1, ...export, signedAt }</code>');
    expect(verify).toContain('object keys sorted at every level by UTF-16 code unit, arrays in order, no spaces, strings and numbers as JavaScript’s JSON.stringify writes them, in UTF-8');
    expect(verify).not.toContain('temporary key');
    const s = sampleSignedExport();
    expect(examExportHtml({ ...s, signature: { ...s.signature, ephemeralKey: true } })).toContain('signed with a temporary key');
  });

  it('escapes what the owner typed, and runs no script', () => {
    const s = sampleSignedExport();
    const form = s.export.exhibitC.forms[0];
    const evil = { ...s, export: { ...s.export, exhibitC: { ...s.export.exhibitC, forms: [{ ...form, purpose: { item: 'C.2', source: 'you_told_us', value: '<script>alert(1)</script>' } }] } } };
    const out = examExportHtml(evil);
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).toContain("default-src 'none'");
  });

  it('draws a sparse export: no agents, no forms, no labeled tools, no optional notes', () => {
    const s = sampleSignedExport(false);
    const e = s.export;
    const sparse = {
      ...s,
      export: {
        ...e, reading: undefined, agents: [], coverage: { agents: 0 },
        exhibitA: { rows: e.exhibitA.rows.map((r) => ({ ...r, agents: [] })), inventory: [] },
        exhibitB: { ...e.exhibitB, note: undefined },
        exhibitC: { forms: [] },
        exhibitD: { ...e.exhibitD, note: undefined, agents: [], rows: e.exhibitD.rows.map((r) => ({ ...r, value: [] })) },
      },
    };
    expect(readSignedExport(JSON.parse(JSON.stringify(sparse)))).not.toBeNull();
    const out = examExportHtml(sparse);
    expect(out).toContain('0 agents');
    expect(out).toContain('No agents yet.');
    expect(out).toContain('No agent needs a form');
    expect(out).toContain('No tool is labeled with a data type yet.');
    expect(out).not.toContain('data-draft');
    // An item with no label in the reply still shows its id.
    expect(examExportHtml({ ...s, export: { ...e, items: {} } })).toContain('<span class="item">C.8</span>');
  });

  it('says each coverage warning the engine raised, so a printed copy never looks complete when it isn’t', () => {
    const s = sampleSignedExport();
    const flagged = { ...s, export: { ...s.export, coverage: { ...s.export.coverage, scanTimedOut: true, scanLimitHit: true, gapsFound: true, recordingOn: false, callsNotRecorded: 12, unnamedCalls: 1, retiredLeftOut: 2, registerOnly: 1 } } };
    const out = examExportHtml(flagged);
    for (const line of [
      'The scan timed out, so counts may be low.',
      'The scan hit its limit, so counts may be low.',
      'WhiteRoom found gaps in what it recorded, so some calls may be missing.',
      'Call recording is off, so WhiteRoom saw less than usual.',
      '12 calls weren’t recorded.',
      '1 call named no agent, so it isn’t counted for any agent.',
      '2 retired agents are left out.',
      '1 agent is only in your register: WhiteRoom hasn’t seen it calling.',
    ]) expect(out).toContain(esc(line));
    expect(coverageWarnings({ scanTimedOut: false, scanLimitHit: false, gapsFound: false, recordingOn: true, callsNotRecorded: 0, unnamedCalls: 0, retiredLeftOut: 0, registerOnly: 0 })).toEqual([]);
    expect(coverageWarnings({})).toEqual([]);
    expect(examExportHtml({ ...s, export: { ...s.export, coverage: { agents: 3 } } })).not.toContain('data-coverage-warning');
  });

  it('ends with one line: it doesn’t certify any agent', () => {
    const out = examExportHtml(sampleSignedExport());
    expect(out).toContain('<p class="muted">It doesn’t certify any agent.</p>');
    expect(out.match(/not legal advice/g)).toHaveLength(1);
  });

  it('says the lower bound once, not on every row', () => {
    const s = sampleSignedExport();
    const out = examExportHtml(s);
    expect(out.split(esc(s.export.lowerBound)).length - 1).toBe(1);
  });

  it('reads a model call with no reply as "No reply"', () => {
    expect(valueHtml({ requested: 'model-a', answered: null })).toBe('<div>Requested: model-a</div><div>Answered: <span class="muted">No reply</span></div>');
  });

  it('shows values plainly', () => {
    expect(valueHtml(null)).toContain('None');
    expect(valueHtml(true)).toBe('Yes');
    expect(valueHtml(1234)).toBe('1,234');
    expect(valueHtml(['a', 'b'])).toBe('a, b');
    expect(valueHtml({ agentsSeenCalling: 2 })).toBe('<div>Agents seen calling: 2</div>');
    // The register's ids read as the register panel words them.
    expect(html).toMatch(/<tr data-item="A\.inv\.4">.*?<td>High<\/td>/);
    expect(html).toMatch(/<tr data-item="A\.2">[^]*?<td>In use<\/td>/);
    expect(html).toMatch(/<tr data-item="C\.9">.*?<td>Augments<\/td>/);
  });
});
