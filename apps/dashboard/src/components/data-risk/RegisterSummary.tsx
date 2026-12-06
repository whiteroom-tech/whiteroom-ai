'use client';

// The register beside the footprint on Data and Risk (Rev 8, section 8.1C; UX
// spec D2): five lines of what the owner told us, and Edit, which opens the
// existing register form. Every answer is "You told us"; WhiteRoom doesn't check it.

import { useState } from 'react';
import { Banner, Button, Panel, Skeleton, StatusPill, Tag, type PillTone } from '@whiteroom/ui';
import type { RegisterView } from '@/lib/agent-register-actions';
import { DECISION_ROLE_LABEL, REGISTER_TITLE, RISK_LABEL, STATUS_LABEL, TOLD, type RiskRating } from '@/lib/agent-register';
import { NOT_RATED } from '@/lib/data-risk-view';
import { formatInZone } from '@/lib/zone-time';
import { RegisterPanelView } from '@/components/identity/AgentRegisterPanel';
import styles from './data-risk.module.css';

const RATING_TONE: Record<RiskRating, PillTone> = { high: 'bad', medium: 'warn', low: 'ok' };

/** The owner's own rating: always the word, with its colour. "Not rated" is plain. */
export function YourRiskChip({ rating }: { rating: RiskRating | null }) {
  return rating ? <StatusPill label={RISK_LABEL[rating]} tone={RATING_TONE[rating]} /> : <span className={styles.plain}>{NOT_RATED}</span>;
}

const day = (d: string) => formatInZone(`${d}T12:00:00Z`, { month: 'short', day: 'numeric' }) || d;
const NOT_SET = 'Not set';

type Deps = Parameters<typeof RegisterPanelView>[0]['deps'];

export function RegisterSummary({ view, fleetId, agentId, toolNames, onSaved, onRetry, deps }: {
  /** Null while it loads. */
  view: RegisterView | null; fleetId: string; agentId: string; toolNames?: readonly string[];
  onSaved: (view: RegisterView) => void; onRetry: () => void; deps?: Deps;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const key = `${fleetId}/${agentId}`;
  if (!view) {
    return <Panel title={REGISTER_TITLE}><div role="status" aria-busy="true" aria-label="Loading the register" style={{ display: 'grid', gap: 12 }}>{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={12} width={i % 2 ? '60%' : '85%'} />)}</div></Panel>;
  }
  if (!view.ok) {
    return (
      <Panel title={REGISTER_TITLE}>
        {view.kind === 'error' ? <Banner variant="error" actions={<Button size={28} onClick={onRetry}>Try again</Button>}>Couldn’t load the register.</Banner>
          : <p className={styles.note}>{view.error}</p>}
      </Panel>
    );
  }
  // The existing form, as on the agent page. Done goes back to the five lines.
  if (editing === key && view.role === 'owner') {
    return (
      <div className={styles.col} data-register-editing>
        <RegisterPanelView view={view} agentId={agentId} fleetId={fleetId} toolNames={toolNames} onSaved={onSaved} onRetry={onRetry} deps={deps} />
        <div><Button onClick={() => setEditing(null)}>Done</Button></div>
      </div>
    );
  }
  const e = view.entry;
  return (
    <Panel title={REGISTER_TITLE} actions={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><Tag tone="muted">{TOLD}</Tag>{view.role === 'owner' && <Button size={28} onClick={() => setEditing(key)}>Edit</Button>}</span>}>
      {!e ? <p className={styles.note} data-register-summary="none">No register entry yet. Edit to add one.</p> : (
        <dl className={styles.summary} data-register-summary>
          <div><dt>Status</dt><dd>{STATUS_LABEL[e.status]}</dd></div>
          <div><dt>Use case</dt><dd>{e.useCase || <span className={styles.plain}>{NOT_SET}</span>}</dd></div>
          <div><dt>Role in decisions</dt><dd>{e.decisionRole ? DECISION_ROLE_LABEL[e.decisionRole] : <span className={styles.plain}>{NOT_SET}</span>}</dd></div>
          <div><dt>Your risk</dt><dd><YourRiskChip rating={e.riskRating} /></dd></div>
          <div><dt>Last test</dt><dd>{e.lastTested ? `${day(e.lastTested.on)}${e.lastTested.what ? ` · ${e.lastTested.what}` : ''}` : <span className={styles.plain}>{NOT_SET}</span>}</dd></div>
        </dl>
      )}
    </Panel>
  );
}
