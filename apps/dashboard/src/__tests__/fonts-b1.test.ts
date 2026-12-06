// B1.1: fonts come from next/font, every family goes through a token, and the
// wordmarks keep their brand fonts.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');
const UI = join(__dirname, '../../../../packages/ui/src');
const read = (p: string) => readFileSync(p, 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : files(p);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });
}

// Standalone documents (emails, downloadable reports) keep their own fonts.
const EXEMPT = new Set(['app/layout.tsx', 'app/globals.css', 'theme.ts', 'lib/magic-link-email.ts', 'lib/sandbox/report.ts', 'lib/sandbox/practice/report.ts', 'lib/sandbox/sandbox-report.ts', 'lib/exam-export-report.ts']);
const NEXT_FONT_VARS = ['--font-jost', '--font-plex-mono', '--font-wordmark', '--font-wordmark-brand'];

describe('B1 fonts', () => {
  it('defines every font variable globals.css reads with a next/font `variable` in layout.tsx', () => {
    const layout = read(join(SRC, 'app/layout.tsx'));
    const defined = [...layout.matchAll(/variable: '(--font-[a-z-]+)'/g)].map((m) => m[1]).sort();
    expect(defined).toEqual([...NEXT_FONT_VARS].sort());
    const theme = new Set([...read(join(SRC, 'app/globals.css')).matchAll(/(--font-[a-z-]+):/g)].map((m) => m[1]));
    const used = [...read(join(SRC, 'app/globals.css')).matchAll(/var\((--font-[a-z-]+)\)/g)].map((m) => m[1]);
    for (const v of used) expect(theme.has(v) || defined.includes(v), v).toBe(true);
    // Fonts are self-hosted by next/font: no Google stylesheet link is left.
    const hosts = [...layout.matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => new URL(m[0]).hostname);
    expect(hosts).not.toContain('fonts.googleapis.com');
  });

  it.each([
    ['components/Sidebar.tsx', 'FONT_WORDMARK'],
    ['components/ConsoleShell.tsx', 'FONT_WORDMARK'],
    ['components/citadel/FleetLogin.tsx', 'FONT_WORDMARK'],
    ['app/admin/admin-shell.tsx', 'FONT_WORDMARK'],
  ])('%s takes its wordmark font from %s', (file, token) => {
    expect(read(join(SRC, file))).toMatch(new RegExp(`import \\{[^}]*\\b${token}\\b[^}]*\\} from '@whiteroom/ui'`));
  });

  it('BrandLink takes its wordmark font from FONT_WORDMARK_BRAND', () => {
    expect(read(join(UI, 'BrandLink.tsx'))).toMatch(/import \{[^}]*\bFONT_WORDMARK_BRAND\b[^}]*\} from '\.\/theme'/);
  });

  it('names no font family outside theme.ts, globals.css, layout.tsx and standalone documents', () => {
    const bad = [SRC, UI].flatMap((root) => files(root)
      .filter((f) => !EXEMPT.has(relative(root, f)) && /Inter\b|Chakra Petch|JetBrains|IBM Plex|\bJost\b/.test(read(f)))
      .map((f) => relative(root, f)));
    expect(bad).toEqual([]);
  });
});
