// Compliance checks, By agent, on a phone: Agent and Status fit the screen
// together. The columns read their minimums from two CSS variables, and the
// phone table block in globals.css sets them. This keeps the two in step,
// since a renamed or dropped variable would quietly bring back the wide
// minimums and cut the status off again.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('By agent table at phone width', () => {
  const css = read('src/app/globals.css');
  const tsx = read('src/components/audit/IndustryChecks.tsx');

  it('the columns read the phone minimums, with the wide ones as fallback', () => {
    expect(tsx).toContain("width: 'minmax(var(--ic-agent-min, 200px), 1.5fr)'");
    expect(tsx).toContain("width: 'minmax(var(--ic-status-min, 13.5rem), 1.2fr)'");
  });

  it('the phone table block sets both, small enough for a 360 px screen', () => {
    const start = css.indexOf('@media (max-width: 720px) {\n  .wr-table__scroll');
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf('\n}', start));
    const px = Number(/--ic-agent-min:\s*(\d+)px/.exec(block)?.[1]);
    const rem = Number(/--ic-status-min:\s*([\d.]+)rem/.exec(block)?.[1]);
    expect(px).toBeGreaterThan(0);
    expect(rem).toBeGreaterThan(0);
    // 360 px screen: 16 px page padding and 18 px row padding each side, one 14 px gap.
    expect(px + rem * 16).toBeLessThanOrEqual(360 - 2 * 16 - 2 * 18 - 14);
  });
});
