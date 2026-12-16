'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, FONT_MONO } from '@whiteroom/ui';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { LoadFailed } from '@/components/citadel/States';
import { alertsGet, alertsSetHealth, alertsSetSlack, alertsSetTeams, alertsTest, type AlertChannel, type AlertsStatus, type HealthAlertFrequency } from '@/lib/whiteroom/client';
import { useFleetAuth } from '@/hooks/useFleetAuth';

const CHANNELS: Record<AlertChannel, { name: string; short: string; label: string; placeholder: string; set: typeof alertsSetSlack }> = {
  slack: { name: 'Slack', short: 'Slack', label: 'Slack incoming webhook URL', placeholder: 'https://hooks.slack.com/services/…', set: alertsSetSlack },
  teams: { name: 'Microsoft Teams', short: 'Teams', label: 'Microsoft Teams webhook URL', placeholder: 'https://…logic.azure.com/workflows/…', set: alertsSetTeams },
};

/**
 * Settings › Alerts (README › Screen 7, P2.7; Teams: engine E5): the fleet's
 * Slack and Microsoft Teams webhooks. Each has to accept a test message
 * before it's saved; afterwards only its last four characters are shown.
 * Teams shows only on engines that have it. Hidden on engines without alerts
 * and when no fleet is signed in; a read that fails says so, with Try again.
 */
export function AlertsSection({ preview }: { preview?: AlertsStatus } = {}) {
  const auth = useFleetAuth();
  // /dev/settings: sample channels, nothing fetched.
  const fleetId = preview ? 'preview' : auth.fleetId;
  const authStatus = auth.status;
  const [status, setStatus] = useState<AlertsStatus | null>(preview ?? null);
  const [failed, setFailed] = useState(false);
  // Bumped by Try again to read once more. While that read runs the failed card
  // stays up with its button busy, rather than the card vanishing and coming back.
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retry = useRef(false);
  // A failed save, test or removal so far: each opens the row, even after it was closed.
  const [failures, setFailures] = useState(0);
  const addFailure = () => setFailures((n) => n + 1);

  useEffect(() => {
    if (preview) return;
    const again = retry.current;
    retry.current = false;
    if (!again) { setStatus(null); setFailed(false); }
    if (authStatus !== 'authenticated' || !fleetId) { setRetrying(false); return; }
    let live = true;
    alertsGet(fleetId).then(
      (s) => { if (live) { setStatus(s); setFailed(false); setRetrying(false); } },
      () => { if (live) { setFailed(true); setRetrying(false); } },
    );
    return () => { live = false; };
  }, [fleetId, authStatus, preview, attempt]);

  if (!fleetId) return null;
  if (failed) {
    return (
      <SettingsCard id="alerts" title="Alerts" sub="A Slack or Teams message when a rule alerts, pauses or stops an agent." row={{ note: 'Couldn’t load', warn: true, attention: true }}>
        <LoadFailed what="alert settings" busy={retrying} onRetry={() => { retry.current = true; setRetrying(true); setAttempt((n) => n + 1); }} />
      </SettingsCard>
    );
  }
  if (!status) return null;
  const channels: AlertChannel[] = status.teams === undefined ? ['slack'] : ['slack', 'teams'];

  return (
    // No channel connected opens it: Connect is inside.
    <SettingsCard id="alerts" title="Alerts" sub={`A ${channels.length > 1 ? 'Slack or Teams' : 'Slack'} message when a rule alerts, pauses or stops an agent, or blocks a call you asked about. Each links to the run.`}
      row={{ note: alertsLine(status), warn: !hasChannel(status), attention: [failures, !hasChannel(status)] }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* Each row takes only its own channel from a reply, so a late Slack reply can't undo a newer Teams change. */}
        {channels.map((c) => <ChannelRow key={`${fleetId}:${c}`} fleetId={fleetId} channel={c} ending={status[c]?.ending ?? null} onStatus={(s) => setStatus((prev) => (prev ? { ...prev, [c]: s[c] } : s))} preview={!!preview} onFail={addFailure} />)}
        {status.health && <HealthRow key={fleetId} fleetId={fleetId} frequency={status.health.frequency} onStatus={(s) => setStatus((prev) => (prev ? { ...prev, health: s.health } : s))} preview={!!preview} onFail={addFailure} />}
      </div>
    </SettingsCard>
  );
}

const HEALTH_LINE: Record<HealthAlertFrequency, string> = { daily: 'daily', weekly: 'weekly', live: 'as they happen', off: 'off' };

/** A Slack or Teams webhook is saved. */
export const hasChannel = (s: AlertsStatus) => !!(s.slack?.ending || s.teams?.ending);

/** The closed row's line: "Slack …x9Qa · Health check alerts once a day", or "No channel connected". */
export function alertsLine(s: AlertsStatus): string {
  const connected = (['slack', 'teams'] as const).filter((c) => s[c]?.ending).map((c) => `${CHANNELS[c].short} …${s[c]!.ending}`);
  if (connected.length === 0) return 'No channel connected';
  const health = s.health ? HEALTH_LINE[s.health.frequency] : undefined;
  return [...connected, ...(health ? [`Health check alerts ${health}`] : [])].join(' · ');
}

export const HEALTH_FREQUENCY_OPTIONS: Array<{ value: HealthAlertFrequency; label: string }> = [
  { value: 'daily', label: 'Once a day' },
  { value: 'weekly', label: 'Once a week (Mondays)' },
  { value: 'live', label: 'As they happen' },
  { value: 'off', label: 'Off' },
];

/** The browser's time zone: daily and weekly messages arrive at 9am there. */
const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

/**
 * Health check alerts (Agent Health item 1): how often new health check
 * problems go to the channels above. Shown only on engines that have them.
 * Saved as soon as it changes, with the browser's zone for the 9am message.
 */
function HealthRow({ fleetId, frequency, onStatus, preview = false, onFail }: { fleetId: string; frequency: HealthAlertFrequency; onStatus: (s: AlertsStatus) => void; preview?: boolean; onFail?: () => void }) {
  const [value, setValue] = useState(frequency);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const id = `health-alerts-${fleetId}`;

  async function change(next: HealthAlertFrequency) {
    const before = value;
    setValue(next);
    setNote(null);
    if (preview) { setNote({ ok: true, text: 'Preview: nothing was saved.' }); return; }
    setBusy(true);
    try {
      const s = await alertsSetHealth(fleetId, next, browserZone());
      // null: this engine doesn't have health check alerts, so nothing was saved.
      if (!s) throw new Error('Health check alerts aren’t available on this WhiteRoom version yet.');
      onStatus(s);
      setNote({ ok: true, text: 'Saved.' });
    } catch (e) {
      setValue(before);
      setNote({ ok: false, text: e instanceof Error ? e.message : 'That didn’t save. Try again.' });
      onFail?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wr-srow" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <label htmlFor={id} style={{ fontWeight: 600 }}>Health check alerts</label>
      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>New problems the health checks find, sent to the channels above. Daily and weekly messages arrive at 9am your time, and only when there is something new.</p>
      <select id={id} className="wr-input" style={{ maxWidth: 320 }} value={value} disabled={busy} onChange={(e) => void change(e.target.value as HealthAlertFrequency)}>
        {HEALTH_FREQUENCY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {note && <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: note.ok ? 'var(--ok)' : 'var(--bad)' }}>{note.text}</p>}
    </div>
  );
}

function ChannelRow({ fleetId, channel, ending, onStatus, preview = false, onFail }: { fleetId: string; channel: AlertChannel; ending: string | null; onStatus: (s: AlertsStatus) => void; preview?: boolean; onFail?: () => void }) {
  const c = CHANNELS[channel];
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(kind: 'save' | 'test' | 'remove', fn: () => Promise<unknown>, done: string) {
    // /dev/settings: nothing is sent.
    if (preview) { setNote({ ok: true, text: 'Preview: nothing was sent.' }); return; }
    setBusy(kind);
    setNote(null);
    try {
      await fn();
      setNote({ ok: true, text: done });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'That didn’t work. Try again.' });
      onFail?.();
    } finally {
      setBusy(null);
    }
  }
  const apply = async (u: string | null) => { const s = await c.set(fleetId, u); if (s) onStatus(s); };

  return (
    <div className="wr-srow" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <strong style={{ fontWeight: 600 }}>{c.name}</strong>
      {ending ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 'var(--fs-sm)' }}>Webhook ending <span style={{ fontFamily: FONT_MONO }}>…{ending}</span></span>
          <Button size={28} busy={busy === 'test'} busyLabel="Sending…" onClick={() => void run('test', async () => { if (!(await alertsTest(fleetId, channel))?.success) throw new Error(`${c.name} didn’t accept the test message.`); }, 'Test message sent. Check the channel.')}>Send a test</Button>
          <Button variant="ghost" size={28} busy={busy === 'remove'} busyLabel="Removing…" onClick={() => void run('remove', () => apply(null), `${c.name} alerts are off.`)}>Remove</Button>
        </div>
      ) : (
        <form
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', alignContent: 'flex-start' }}
          onSubmit={(e) => { e.preventDefault(); void run('save', async () => { await apply(url.trim()); setUrl(''); }, 'Connected. A test message is in the channel.'); }}
        >
          <input
            type="url" className="wr-input" style={{ flex: '1 1 320px' }} required
            aria-label={c.label} placeholder={c.placeholder}
            value={url} onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" variant="primary" busy={busy === 'save'} busyLabel="Checking…">Connect {c.short}</Button>
        </form>
      )}
      {note && <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: note.ok ? 'var(--ok)' : 'var(--bad)' }}>{note.text}</p>}
    </div>
  );
}
