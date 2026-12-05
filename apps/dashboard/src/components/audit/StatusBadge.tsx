import { STATUS_LABEL, STATUS_TONE } from '@/lib/packs';
import type { PackCheckStatus } from '@/lib/whiteroom/types';

/** A status as a small badge on the theme's tones. */
export function StatusBadge({ status }: { status: PackCheckStatus }) {
  const tone = STATUS_TONE[status];
  const fg = tone === 'muted' ? 'var(--tx2)' : `var(--${tone})`;
  const bg = tone === 'muted' ? 'var(--sunk)' : `var(--${tone}-bg)`;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', flex: 'none', minWidth: 112, justifyContent: 'center', padding: '2px 10px', borderRadius: 99, fontSize: 'var(--fs-sm)', fontWeight: 600, color: fg, background: bg, border: `1px solid ${tone === 'muted' ? 'var(--line2)' : bg}`, whiteSpace: 'nowrap' }}>
      {STATUS_LABEL[status]}
    </span>
  );
}
