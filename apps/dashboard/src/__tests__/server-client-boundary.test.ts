// A server page or layout may render a 'use client' module's components, but
// may not call its functions or use its exports as values: on the server
// those are client references, and calling one throws on every request. A
// build doesn't catch it (dynamic pages aren't run), so this test parses each
// server file and checks how it uses what it imports from client modules.
//
// The parser is the TSX one Vite ships (oxc, ESTree output): the installed
// TypeScript 7 is the native compiler and has no in-process parser API.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseSync } from 'vite';

const SRC = join(__dirname, '..');

type Node = { type: string; start: number; [key: string]: unknown };
const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && typeof (v as Node).type === 'string';

function parse(file: string): { program: Node; code: string } {
  const code = readFileSync(file, 'utf8');
  const r = parseSync(file, code);
  if (r.errors.length) throw new Error(`${file}: ${r.errors[0].message}`);
  return { program: r.program as unknown as Node, code };
}

/** The file's directive prologue has 'use client'. */
function isClient(program: Node): boolean {
  for (const s of program.body as Node[]) {
    if (typeof s.directive !== 'string') return false;
    if (s.directive === 'use client') return true;
  }
  return false;
}

const ENTRY_NAMES = new Set(['page.tsx', 'page.ts', 'layout.tsx', 'layout.ts']);

function serverEntries(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return serverEntries(p);
    return ENTRY_NAMES.has(n) ? [p] : [];
  });
}

/** `@/…` and relative imports, to a file on disk; packages are not ours to check. */
function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null;
  if (!base) return null;
  // Only script modules: a stylesheet or JSON import has no client boundary.
  for (const c of [base, `${base}.tsx`, `${base}.ts`, join(base, 'index.tsx'), join(base, 'index.ts')]) {
    if ((c.endsWith('.ts') || c.endsWith('.tsx')) && existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

/** Local names bound to value imports (not `import type`, not `type X`). */
function valueBindings(d: Node): string[] {
  if (d.importKind === 'type') return [];
  return (d.specifiers as Node[])
    .filter((s) => s.importKind !== 'type')
    .map((s) => (s.local as { name: string }).name);
}

/** Each node's parent. Import declarations are left out: binding a name is not using it. */
function parentsOf(root: Node): Map<Node, Node | null> {
  const out = new Map<Node, Node | null>();
  const walk = (n: Node, parent: Node | null) => {
    if (n.type === 'ImportDeclaration') return;
    out.set(n, parent);
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) { for (const c of v) if (isNode(c)) walk(c, n); } else if (isNode(v)) walk(v, n);
    }
  };
  walk(root, null);
  return out;
}

const TS_VALUE_WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression']);

/**
 * Whether an Identifier is an allowed use. JSX tags are JSXIdentifier nodes,
 * never Identifiers, so rendering `<X />` is always allowed. A bare prop value
 * (`v={X}`) is allowed. Property names and type positions aren't uses.
 */
function allowed(id: Node, parents: Map<Node, Node | null>): boolean {
  const p = parents.get(id);
  if (!p) return false;
  if (p.type === 'JSXExpressionContainer') return parents.get(p)?.type === 'JSXAttribute';
  if (p.type === 'MemberExpression' && p.property === id && !p.computed) return true;
  if (p.type === 'Property' && p.key === id && !p.computed && !p.shorthand) return true;
  return p.type.startsWith('TS') && !TS_VALUE_WRAPPERS.has(p.type);
}

/** Every disallowed use of a client module's export in a server file, as "file:line name (from mod)". */
function boundaryViolations(file: string): string[] {
  const { program, code } = parse(file);
  if (isClient(program)) return [];
  const watched = new Map<string, string>();
  for (const s of program.body as Node[]) {
    if (s.type !== 'ImportDeclaration') continue;
    const spec = (s.source as { value: string }).value;
    const target = resolve(file, spec);
    if (!target || !isClient(parse(target).program)) continue;
    for (const name of valueBindings(s)) watched.set(name, spec);
  }
  if (watched.size === 0) return [];
  const parents = parentsOf(program);
  const bad: string[] = [];
  for (const n of parents.keys()) {
    const name = n.name as string;
    if (n.type !== 'Identifier' || !watched.has(name) || allowed(n, parents)) continue;
    const line = code.slice(0, n.start).split('\n').length;
    bad.push(`${relative(SRC, file)}:${line} ${name} (from ${watched.get(name)})`);
  }
  return bad;
}

describe('server pages and the client boundary', () => {
  it('no server page or layout calls or uses a "use client" export as a value', () => {
    expect(serverEntries(join(SRC, 'app')).flatMap(boundaryViolations)).toEqual([]);
  });

  it('flags a call, a value use and a relative import, and allows JSX and prop values', () => {
    const dir = join(SRC, '__tests__', 'fixtures', 'client-boundary');
    expect(boundaryViolations(join(dir, 'ok-page.tsx'))).toEqual([]);
    expect(boundaryViolations(join(dir, 'bad-page.tsx')).map((v) => v.slice(v.lastIndexOf(':') + 1))).toEqual([
      '8 helper (from ./client-mod)',
      '9 helper (from ./client-mod)',
      '10 Widget (from ./client-mod)',
    ]);
  });
});
