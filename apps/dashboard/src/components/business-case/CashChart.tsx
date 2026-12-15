import { CHART_GRID, chartColor } from '@whiteroom/ui';
import { money } from '@/lib/roi/format';
import css from './business-case.module.css';

const W = 900, H = 200, PAD_X = 8, PAD_TOP = 12, PAD_BOTTOM = 22;

/**
 * The cumulative cash line for months 0–12, with a zero baseline and no second axis. The
 * table beside it holds the same numbers, so the chart itself is hidden from screen readers
 * apart from its one-line summary.
 */
export function CashChart({ balances, summary }: { balances: bigint[]; summary: string }) {
  const values = balances.map((b) => Number(b));
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const span = max - min || 1;
  const x = (i: number) => PAD_X + (i * (W - 2 * PAD_X)) / (values.length - 1);
  const y = (v: number) => PAD_TOP + ((max - v) * (H - PAD_TOP - PAD_BOTTOM)) / span;
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg className={css.chart} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary}>
      <line x1={PAD_X} x2={W - PAD_X} y1={y(0)} y2={y(0)} stroke={CHART_GRID} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <path d={path} fill="none" stroke={chartColor('chart-1')} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      {values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={chartColor('chart-1')}><title>{`Month ${i}: ${money(balances[i], true)}`}</title></circle>)}
      <text className={css.chartLabel} x={PAD_X} y={H - 6}>Month 0</text>
      <text className={css.chartLabel} x={W - PAD_X} y={H - 6} textAnchor="end">Month 12</text>
    </svg>
  );
}
