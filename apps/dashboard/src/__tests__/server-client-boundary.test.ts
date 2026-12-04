// A server page or layout may render a 'use client' module's components, but
// may not call its functions: on the server those are client references, and
// calling one throws on every request. A build doesn't catch it (dynamic pages
// aren't run), so this test reads the imports.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..');
const isClient = (code: string) => /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/.test(code);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /^(page|layout)\.tsx?$/.test(n) ? [p] : [];
  });
}

function resolve(spec: string): string | null {
  if (!spec.startsWith('@/')) return null;
  const base = join(SRC, spec.slice(2));
  for (const c of [`${base}.tsx`, `${base}.ts`, join(base, 'index.tsx'), join(base, 'index.ts')]) if (existsSync(c)) return c;
  return null;
}

/** Value imports named in lower camel case: functions or constants, not components. */
function calledNames(code: string, mod: string): string[] {
  const out: string[] = [];
  const re = /import\s+(?!type\b)\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m[2] !== mod) continue;
    for (const raw of m[1].split(',')) {
      const name = raw.trim().replace(/\s+as\s+\w+$/, '');
      if (name && !name.startsWith('type ') && /^[a-z]/.test(name)) out.push(name);
    }
  }
  return out;
}

describe('server pages and the client boundary', () => {
  it('no server page or layout imports a function from a "use client" module', () => {
    const bad: string[] = [];
    for (const f of files(join(SRC, 'app'))) {
      const code = readFileSync(f, 'utf8');
      if (isClient(code)) continue;
      const mods = [...code.matchAll(/from\s*['"](@\/[^'"]+)['"]/g)].map((m) => m[1]);
      for (const mod of new Set(mods)) {
        const target = resolve(mod);
        if (!target || !isClient(readFileSync(target, 'utf8'))) continue;
        for (const n of calledNames(code, mod)) bad.push(`${f.slice(SRC.length + 1)}: ${n} from ${mod}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('/runs reads its view from the plain module', () => {
    const code = readFileSync(join(SRC, 'app/(citadel)/runs/page.tsx'), 'utf8');
    expect(code).toMatch(/import \{ auditViewFromParam \} from '@\/lib\/audit-view'/);
    expect(isClient(readFileSync(join(SRC, 'lib/audit-view.ts'), 'utf8'))).toBe(false);
  });
});
