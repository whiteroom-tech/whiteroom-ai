'use client';

// Audit › Industry checks (build spec Rev 9, Phase 1). Which settings are in
// place for each agent under the industry's four questions, each beside the
// rule it relates to. The fleet's owner only. Everything shown is the
// engine's pack_status reply as it came: totals, the contact row and the
// sort are the engine's. Phase 1 has no sign-off or change figures, and
// hides them rather than showing zero.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Banner, Button, DataTable, FONT_MONO, Panel, SegmentedControl, Toggle, type Column } from '@whiteroom/ui';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { usePacks } from '@/hooks/usePacks';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { PageHeader } from '@/components/citadel/PageChrome';
import { AuditViewSwitch } from '@/components/audit/AuditTrailView';
import { ToolTags } from '@/components/audit/ToolTags';
import { loadPackStatus, type PackStatusView } from '@/lib/pack-actions';
import { changeFailureText, packSet } from '@/lib/whiteroom/client';
import type { PackAgentItem, PacksGetResult, PackCheckStatus } from '@/lib/whiteroom/types';
import {
  AGENTS_PER_PAGE, agentPage, groupByQuestion, notLiveYet, PASSED_ROW_NOTE, pickPack, questionGap, refsShort, reviewHref, scoreGap, scoreLine,
  MAX_SENT_CONTACTS, STATUS_LABEL, STATUS_TONE, type PacksLoad,
} from '@/lib/packs';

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

/** How much of the fleet's stored contacts this view has: cut at the cap, or not read at all. */
export type ContactsRead = { contactsPartial: boolean; contactsUnread: boolean };

/**
 * An agent's contact as the agent page's Contact panel names it: the owner by
 * default, or a contact who no longer counts. When the contacts read was cut
 * at its cap or failed, an agent missing from it is unknown, not the owner.
 */
export function contactText(c: { label: string; eligible: boolean } | undefined, read: ContactsRead = { contactsPartial: false, contactsUnread: false }): React.ReactNode {
  if (!c) return read.contactsPartial || read.contactsUnread ? <span style={{ color: 'var(--tx2)' }}>Not checked</span> : 'You, the owner';
  return c.eligible ? c.label : <span style={{ color: 'var(--warn-tx)' }}>{c.label}, no longer eligible</span>;
}

/** "Not live yet": shown only while WhiteRoom found no gap in recording. */
export function NotLiveTag() {
  return <span style={{ padding: '0 8px', borderRadius: 99, border: '1px solid var(--warn)', color: 'var(--warn-tx)', fontSize: 'var(--fs-sm)', fontWeight: 600, whiteSpace: 'nowrap' }}>Not live yet</span>;
}

type StatusState = { key: string; view: PackStatusView } | null;

/**
 * Reads pack_status for one fleet and pack. A reply that lands after the
 * fleet or pack changed is dropped (OneKeyPerAgent's model), and a new fleet
 * starts empty, so the last fleet's rows never show.
 */
export function usePackStatus(fleetId: string, packId: string | null, on: boolean, read: typeof loadPackStatus = loadPackStatus) {
  const key = `${fleetId}/${packId ?? ''}`;
  const [state, setState] = useState<StatusState>(null);
  const current = useRef(key);
  current.current = key;
  const load = useCallback(async () => {
    if (!packId || !on) return;
    const asked = key;
    const view = await read(fleetId, packId).catch((): PackStatusView => ({ ok: false, kind: 'error', error: 'Couldn’t load the industry checks. Try again.' }));
    if (current.current === asked) setState({ key: asked, view });
  }, [fleetId, packId, on, key, read]);
  useEffect(() => { setState(null); void load(); }, [load]);
  return { view: state?.key === key ? state.view : null, reload: load };
}

/** Audit › Industry checks, the page. */
export function IndustryChecksView() {
  const auth = useFleetAuth();
  const packs = usePacks(auth.status === 'authenticated' ? auth.fleetId : null);
  if (auth.status !== 'authenticated') return <FleetLogin auth={auth} />;
  return (
    <div className="wr-runs-page">
      <PageHeader title="Audit" fleetId={auth.fleetId} />
      <div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 24, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
        <div className="wr-runs-filters"><AuditViewSwitch view="industry" packs={packs.load} /></div>
        <IndustryChecksBody key={auth.fleetId} fleetId={auth.fleetId!} load={packs.load} onRetry={packs.retry} onPacks={(data, forFleet) => packs.set(forFleet, { kind: 'ok', data })} />
      </div>
    </div>
  );
}

/** What the packs read came to: loading, hidden, couldn't load, or the view. */
export function IndustryChecksBody({ fleetId, load, onRetry, onPacks, read }: {
  fleetId: string; load: PacksLoad; onRetry: () => void; onPacks: (data: PacksGetResult, fleetId: string) => void; read?: typeof loadPackStatus;
}) {
  if (load.kind === 'loading') return <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>;
  if (load.kind === 'hidden') return <Panel title="Industry checks"><p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>Industry checks aren’t available for this fleet.</p></Panel>;
  if (load.kind === 'error') {
    return <Banner variant="error" actions={<Button size={28} onClick={onRetry}>Try again</Button>}>Couldn’t load the industry checks.</Banner>;
  }
  // A list read for another fleet never reaches this one's view.
  if (load.data.fleetId !== fleetId) return <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>;
  return <IndustryPacks fleetId={fleetId} data={load.data} onPacks={onPacks} read={read} />;
}

function IndustryPacks({ fleetId, data, onPacks, read }: { fleetId: string; data: PacksGetResult; onPacks: (d: PacksGetResult, fleetId: string) => void; read?: typeof loadPackStatus }) {
  const [asked, setAsked] = useState<string | null>(null);
  const packId = pickPack(data, asked);
  const pack = data.available.find((p) => p.id === packId)!;
  const on = data.on.some((o) => o.packId === packId);
  const status = usePackStatus(fleetId, packId, on, read);
  const [switching, setSwitching] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function turn(next: boolean) {
    if (switching) return;
    setSwitching(true);
    setNote(null);
    try {
      const list = await packSet(fleetId, packId, next);
      // Named with its fleet: after a fleet switch the page drops it.
      onPacks({ ...data, on: list }, fleetId);
    } catch (e) {
      setNote(changeFailureText(e, 'Couldn’t change it. Nothing changed. Try again.'));
    }
    setSwitching(false);
  }

  const chooser = data.available.length > 1 && (
    <SegmentedControl<string> label="Industry" value={packId} size={26} onChange={setAsked}
      options={data.available.map((p) => ({ value: p.id, label: p.name }))} />
  );
  const toggle = <Toggle checked={on} disabled={switching} label={`${pack.name} checks`} onChange={(v) => void turn(v)} />;
  const failed = note && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{note}</p>;

  if (!on) {
    return (
      <Panel title="Industry checks" actions={chooser || undefined}>
        <div style={{ display: 'grid', gap: 10 }}>
          <p style={{ margin: 0, fontSize: 'var(--fs-md)' }}>Shows which controls are configured for {pack.name.toLowerCase()} agents, each beside the rule it relates to. Turning it on adds and enforces no rule.</p>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{toggle}Turn on {pack.name} checks</label>
          {failed}
        </div>
      </Panel>
    );
  }

  const view = status.view;
  return (
    <>
      {!view ? <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>
        : !view.ok ? (
          view.kind === 'error'
            ? <Banner variant="error" actions={<Button size={28} onClick={() => void status.reload()}>Try again</Button>}>Couldn’t load the industry checks.</Banner>
            : <Panel title={pack.name}><p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>{view.error}</p></Panel>
        ) : (
          <IndustryStatus view={view} chooser={chooser || null} toggle={toggle}
            tools={<ToolTags fleetId={fleetId} agents={view.status.agents.items.map((a) => a.agentId)} onSaved={() => void status.reload()} />} />
        )}
      {failed}
    </>
  );
}

/** The view for a loaded reply. Pure, so /dev and the tests render it with sample data. */
export function IndustryStatus({ view, chooser = null, toggle = null, tools = null }: {
  view: Extract<PackStatusView, { ok: true }>;
  chooser?: React.ReactNode;
  toggle?: React.ReactNode;
  tools?: React.ReactNode;
}) {
  const { status, contacts, contactsPartial } = view;
  const [page, setPage] = useState(0);
  const items = status.agents.items;
  const shown = agentPage(items, page);
  const notLive = items.filter(notLiveYet).length;
  const sources = status.pack.sources;
  const groups = groupByQuestion(status);

  const columns: Column<PackAgentItem>[] = [
    {
      key: 'agent', header: 'Agent', width: 'minmax(200px, 1.5fr)', render: (a) => (
        <span style={{ display: 'grid', minWidth: 0, padding: '6px 0' }}>
          <Link href={reviewHref(a.agentId, status.pack.id)} className="wr-link" style={{ fontWeight: 600, color: a.name ? undefined : 'var(--warn-tx)', whiteSpace: 'normal' }}>{a.name ?? 'No name'}</Link>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 8px' }}>
            <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', overflowWrap: 'anywhere' }}>{a.agentId}</span>
            {notLiveYet(a) && <NotLiveTag />}
          </span>
        </span>
      ),
    },
    { key: 'contact', header: 'Contact', width: 'minmax(140px, 1fr)', render: (a) => contactText(contacts[a.agentId], view) },
    {
      key: 'review', header: 'Review', width: 'minmax(220px, 1.4fr)', render: (a) => (
        <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px' }}>
          <span style={{ fontFamily: FONT_MONO, fontWeight: 600 }}>{scoreLine(a)}</span>
          {scoreGap(a) && <span style={{ fontSize: 'var(--fs-sm)', color: a.rows.notPassed ? 'var(--bad)' : 'var(--warn-tx)' }}>{scoreGap(a)}</span>}
        </span>
      ),
    },
  ];

  return (
    <>
      <section aria-label="Industry" className="wr-panel" style={{ padding: '12px 20px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px' }}>
        <span style={{ fontWeight: 600 }}>{status.pack.name}</span>
        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
          {status.scope.evaluated} {status.scope.evaluated === 1 ? 'agent' : 'agents'} evaluated{notLive > 0 ? ` · ${notLive} not live yet` : ''}
        </span>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {chooser}
          {toggle && <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-sm)' }}>{toggle}On</label>}
        </span>
        {status.scope.gapsFound && <span style={{ flexBasis: '100%', fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>WhiteRoom found gaps in what it could see, so a passed row may not cover every call.</span>}
        {status.scope.contacts !== 'supplied' && <span style={{ flexBasis: '100%', fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>{contactsPartial || status.scope.contacts === 'too_many'
          ? `More than ${MAX_SENT_CONTACTS.toLocaleString('en-US')} agents have a contact set, so the contact row isn’t checked.`
          : 'Contacts couldn’t be read, so the contact row isn’t checked.'}</span>}
      </section>

      <section aria-label="By question" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        {groups.map((g) => {
          const q = g.question.agents;
          const all = q !== null && q.evaluated > 0 && q.allPassed === q.evaluated;
          return (
            <div key={g.question.id} className="wr-panel" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ fontWeight: 600 }}>{g.question.label}</div>
              {q && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', marginTop: -4 }}>passing every setting</div>}
              {q ? (
                <div style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-xl)', fontWeight: 600, color: all ? 'var(--ok)' : 'var(--warn-tx)' }}>
                  {q.allPassed} <span style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-sm)', fontWeight: 400, color: 'var(--tx2)' }}>of {q.evaluated} {q.evaluated === 1 ? 'agent' : 'agents'}</span>
                </div>
              ) : <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Not checked yet</div>}
              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{questionGap(g)}</div>
              <div style={{ marginTop: 'auto', paddingTop: 6, fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{refsShort(sources, g.checks.flatMap((c) => c.refs))}</div>
            </div>
          );
        })}
      </section>

      <DataTable caption="By agent" columns={columns} rows={shown.rows} rowKey={(a) => a.agentId} rowHeight={64}
        empty="No agents yet. Agents show here once they’re registered or make a production call."
        footer={shown.pages > 1 ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 'var(--fs-sm)' }}>
            <span>{shown.page * AGENTS_PER_PAGE + 1}–{Math.min(items.length, (shown.page + 1) * AGENTS_PER_PAGE)} of {items.length}</span>
            <Button size={28} disabled={shown.page === 0} onClick={() => setPage(shown.page - 1)}>Previous</Button>
            <Button size={28} disabled={shown.page >= shown.pages - 1} onClick={() => setPage(shown.page + 1)}>Next</Button>
          </span>
        ) : undefined} />

      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>An agent’s name opens its review, with every row and the rule it relates to. {PASSED_ROW_NOTE}</p>

      {tools}
    </>
  );
}
