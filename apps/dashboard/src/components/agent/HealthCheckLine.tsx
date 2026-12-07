'use client';

import { useState } from 'react';
import Link from 'next/link';
import { partPaint, useChartPoints } from '@whiteroom/ui';
import { ROUTES } from '@/lib/routes';
import { CHECK_PAINT, type CheckMark } from '@/lib/agent-page';
import { TableToggle } from '@/components/agent/Disclosure';
import css from './agent-page.module.css';

/**
 * The fleet health check for this agent: one mark per check it ran (green
 * passed, ringed amber a problem, an empty dashed box still waiting for
 * data), then the line and its link as before. Hover or arrow keys name each
 * check; Table view lists them.
 */
export function HealthCheckLine({ line, marks }: {
  line: { tone: 'warn' | 'ok' | 'muted'; text: string };
  marks: CheckMark[];
}) {
  const [table, setTable] = useState(false);
  return (
    <div className={`wr-agent-health ${css.health}`} data-tone={line.tone}>
      <span className="wr-agent-health__label">Health check</span>
      {marks.length > 0 && !table && <CheckMarks marks={marks} />}
      <span>{line.text}</span>
      <Link href={`${ROUTES.performance}#agent-health-heading`} className="wr-link">Details on Performance and Cost &rarr;</Link>
      {marks.length > 0 && <TableToggle on={table} onToggle={() => setTable((v) => !v)} />}
      {marks.length > 0 && table && (
        <div className={css.kvBox}>
          <table className={css.kv}>
            <caption className="wr-sr-only">Health checks</caption>
            <tbody>{marks.map((m, i) => <tr key={`${m.name}-${i}`}><th scope="row">{m.name}</th><td>{m.word}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CheckMarks({ marks }: { marks: CheckMark[] }) {
  const pts = useChartPoints({ n: marks.length, tip: (i) => ({ label: marks[i].name, rows: [{ name: marks[i].word, value: '' }] }) });
  return (
    <span className={`wr-chart ${css.cells}`} role="group" aria-label={`Health checks, one mark per check: ${marks.map((m) => `${m.name} ${m.word}`).join(', ')}`} {...pts.frameProps}>
      {marks.map((m, i) => {
        const paint = CHECK_PAINT[m.result];
        return <span key={`${m.name}-${i}`} {...pts.pointProps(i)} className={css.cell} data-result={m.result} data-focus={pts.focused === i || undefined} style={m.result === 'needs_data' ? undefined : partPaint(paint.token, paint.pattern)} />;
      })}
      <span className="wr-sr-only" aria-live="polite">{pts.live}</span>
      {pts.tipNode}
    </span>
  );
}
