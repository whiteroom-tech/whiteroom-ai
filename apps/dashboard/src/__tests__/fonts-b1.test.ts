// B1.1: fonts load through next/font (no Google request), every family goes
// through a token, and every wordmark stays pinned to its brand font.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FONT_DISPLAY, FONT_MONO, FONT_WORDMARK, FONT_WORDMARK_BRAND } from '@whiteroom/ui';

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
const STANDALONE = new Set(['lib/magic-link-email.ts', 'lib/sandbox/report.ts', 'lib/sandbox/practice/report.ts', 'lib/sandbox/sandbox-report.ts', 'lib/exam-export-report.ts']);

describe('B1 font loading', () => {
  it('loads fonts with next/font on <html>, with no Google Fonts link', () => {
    const layout = read(join(SRC, 'app/layout.tsx'));
    expect(layout).toContain("from 'next/font/google'");
    expect(layout).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(layout).toMatch(/<html[^>]*className=\{`dark \$\{FONT_CLASSES\}`\}/);
    for (const v of ['--font-jost', '--font-plex-mono', '--font-wordmark', '--font-wordmark-brand']) expect(layout).toContain(`variable: '${v}'`);
    // `fallback` drops next/font's metric-matched fallback face (layout shift on swap).
    expect(layout).not.toMatch(/\bfallback:/);
  });

  it('maps the theme families to the next/font variables', () => {
    const css = read(join(SRC, 'app/globals.css'));
    expect(css).toMatch(/--font-sans: var\(--font-jost\),/);
    expect(css).toMatch(/--font-mono: var\(--font-plex-mono\),/);
    expect(css).toMatch(/--font-display: var\(--font-sans\);/);
    expect(FONT_DISPLAY).toBe('var(--font-sans)');
    expect(FONT_MONO).toBe('var(--font-mono)');
  });

  it('leaves no hard-coded family outside the standalone documents', () => {
    const bad: string[] = [];
    for (const root of [SRC, UI]) {
      for (const f of files(root)) {
        const rel = relative(root, f);
        if (STANDALONE.has(rel) || rel === 'app/layout.tsx') continue;
        if (/['"](?:Inter|Chakra Petch|JetBrains Mono|IBM Plex Mono|Jost)['"]|\bInter,|font-family:\s*(?:Inter|Jost)\b/.test(read(f))) bad.push(rel);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('B1 wordmarks', () => {
  // Each "WhiteRoom" wordmark keeps today's family, weight and size.
  const PINNED: [string, RegExp][] = [
    ['components/Sidebar.tsx', /fontFamily: FONT_WORDMARK, fontSize: 16, fontWeight: 700, letterSpacing: '\.02em'[^>]*>WhiteRoom</],
    ['components/ConsoleShell.tsx', /fontFamily: FONT_WORDMARK, fontSize: 'var\(--fs-md\)', fontWeight: 700, letterSpacing: '\.02em'[^>]*>\s*WhiteRoom/],
    ['components/citadel/FleetLogin.tsx', /fontFamily: FONT_WORDMARK, fontSize: 26, fontWeight: 700, letterSpacing: 0\.5[^>]*>WhiteRoom</],
    ['app/admin/admin-shell.tsx', /fontFamily: FONT_WORDMARK, fontWeight: 700, fontSize: 'var\(--fs-md\)', letterSpacing: 2\.5[^>]*>\s*WR ADMIN/],
  ];

  it.each(PINNED)('%s pins its wordmark to FONT_WORDMARK', (file, re) => {
    expect(read(join(SRC, file))).toMatch(re);
  });

  it('BrandLink keeps Inter 900 through FONT_WORDMARK_BRAND', () => {
    expect(read(join(UI, 'BrandLink.tsx'))).toMatch(/fontFamily: FONT_WORDMARK_BRAND, fontWeight: 900, letterSpacing: '-\.02em'/);
  });

  it('uses the wordmark fonts nowhere else', () => {
    expect(FONT_WORDMARK).toBe('var(--font-wordmark), sans-serif');
    expect(FONT_WORDMARK_BRAND).toBe('var(--font-wordmark-brand), sans-serif');
    const users = [SRC, UI].flatMap((root) => files(root).filter((f) => /FONT_WORDMARK\b|--font-wordmark\b/.test(read(f))).map((f) => relative(root, f))).sort();
    expect(users).toEqual(['app/admin/admin-shell.tsx', 'app/layout.tsx', 'components/ConsoleShell.tsx', 'components/Sidebar.tsx', 'components/citadel/FleetLogin.tsx', 'theme.ts']);
    const brandUsers = [SRC, UI].flatMap((root) => files(root).filter((f) => /FONT_WORDMARK_BRAND|--font-wordmark-brand/.test(read(f))).map((f) => relative(root, f))).sort();
    expect(brandUsers).toEqual(['BrandLink.tsx', 'app/layout.tsx', 'theme.ts']);
  });
});
