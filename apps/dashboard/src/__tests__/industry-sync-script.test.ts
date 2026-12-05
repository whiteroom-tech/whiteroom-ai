// scripts/sync-pack-catalog.sh against a tiny made-up engine checkout: one
// pack, the types it imports and two practice tools, in a git repo with one
// commit. The refs switch off leaves out refs and sources, on puts them in,
// the practice tools are read from the templates, and SOURCE.txt names the
// commit and the copy's sha256. Needs git and Node 22.18+ (CI runs Node 24).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../../scripts/sync-pack-catalog.sh', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
const hasNode = major > 22 || (major === 22 && minor >= 18);
const hasGit = spawnSync('git', ['--version']).status === 0;
const hasBash = spawnSync('bash', ['--version']).status === 0;

const FILES: Record<string, string> = {
  'apps/engine/src/concepts/packs.ts': `export interface PackRef { source: string; cite: string }
export interface Pack { id: string; version: number; name: string; sources: Record<string, { name: string }>; questions: { id: string; label: string }[]; agentTypes: unknown[]; checks: unknown[] }
`,
  'apps/engine/src/packs/example.ts': `import type { Pack } from "../concepts/packs.js";
export const EXAMPLE: Pack = {
  id: "example", version: 1, name: "Example",
  sources: { example_source: { name: "Example Source" } },
  questions: [{ id: "q1", label: "Example question?" }],
  agentTypes: [{ id: "t1", label: "Example type", decision: "an example decision", refs: [{ source: "example_source", cite: "1.1" }], toolHints: ["approve"], recommendedChecks: ["ex.one"], tested: false }],
  checks: [{ id: "ex.one", check: "practice_example", question: "q1", label: "Example row", fix: "Do the example.", refs: [{ source: "example_source", cite: "1.2" }] }],
};
`,
  'apps/engine/src/packs/index.ts': `import { EXAMPLE } from "./example.js";
export const PACKS = [EXAMPLE];
`,
  'apps/engine/src/readiness/templates.ts': `export const TOOLS = [
  { name: "example_list", description: "Lists made-up records.", input_schema: {} },
  { name: "example_save",
    description: "Saves a made-up record.", input_schema: {} },
];
`,
};

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function engine(): { dir: string; sha: string } {
  const dir = mkdtempSync(join(tmpdir(), 'pack-sync-engine-'));
  dirs.push(dir);
  for (const [rel, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-C', dir, '-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'example');
  return { dir, sha: git('rev-parse', 'HEAD') };
}

function sync(eng: { dir: string; sha: string }, refs?: 'true' | 'false') {
  const out = mkdtempSync(join(tmpdir(), 'pack-sync-out-'));
  dirs.push(out);
  const r = spawnSync('bash', [SCRIPT, eng.sha], {
    encoding: 'utf8',
    env: { ...process.env, ENGINE_DIR: eng.dir, SYNC_OUT_DIR: out, ...(refs && { SYNC_INCLUDE_REFS: refs }) },
  });
  expect(r.status, r.stderr).toBe(0);
  const raw = readFileSync(join(out, 'catalog.json'));
  return { raw, catalog: JSON.parse(raw.toString()), source: readFileSync(join(out, 'SOURCE.txt'), 'utf8') };
}

describe.skipIf(!hasNode || !hasGit || !hasBash)('scripts/sync-pack-catalog.sh', () => {
  const eng = hasNode && hasGit && hasBash ? engine() : { dir: '', sha: '' };

  it('with the switch off: no refs or sources; practice tools scraped; SOURCE.txt names the commit and sha', () => {
    const { raw, catalog, source } = sync(eng);
    expect(raw.toString()).not.toMatch(/"(refs|sources|cite)"\s*:/);
    expect(catalog.includesRefs).toBe(false);
    expect(catalog.packs).toEqual([{
      id: 'example', version: 1, name: 'Example',
      questions: [{ id: 'q1', label: 'Example question?' }],
      checks: [{ id: 'ex.one', check: 'practice_example', label: 'Example row', question: 'q1' }],
      agentTypes: [{ id: 't1', label: 'Example type', decision: 'an example decision', toolHints: ['approve'], recommendedChecks: ['ex.one'], tested: false }],
    }]);
    expect(catalog.practiceTools).toEqual(['example_list', 'example_save']);
    expect(source).toContain(`engine ${eng.sha}`);
    expect(source).toContain('refs false');
    expect(source).toContain(`sha256 catalog.json ${createHash('sha256').update(raw).digest('hex')}`);
  });

  it('with the switch on: refs and sources are in the copy', () => {
    const { raw, catalog, source } = sync(eng, 'true');
    expect(catalog.includesRefs).toBe(true);
    expect(catalog.packs[0].sources).toEqual({ example_source: { name: 'Example Source' } });
    expect(catalog.packs[0].checks[0].refs).toEqual([{ source: 'example_source', cite: '1.2' }]);
    expect(catalog.packs[0].agentTypes[0].refs).toEqual([{ source: 'example_source', cite: '1.1' }]);
    expect(source).toContain('refs true');
    expect(source).toContain(`sha256 catalog.json ${createHash('sha256').update(raw).digest('hex')}`);
  });
});
