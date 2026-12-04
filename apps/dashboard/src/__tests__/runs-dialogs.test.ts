// @vitest-environment happy-dom
// Runs' dialogs: Export runs handing back the chosen days and agent, and the
// audit check report file (now saved from Audit › Audit trail).
import './support/dialog';
import { describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import type { AuditIntegrity, VerifyAuditResult } from '@/lib/whiteroom/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const api = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@/lib/download', () => ({ saveBlob: api.save }));
const { ExportRunsDialog } = await import('@/components/runs/RunsDialogs');
const { saveAuditCheckReport } = await import('@/lib/audit-check-report');
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

const info = (x: Partial<AuditIntegrity> = {}): AuditIntegrity => ({
  fleetId: 'f', mode: 'sequenced', headSeq: 2045, verifiedThroughSeq: 939, verifiedAt: null, prunedBeforeTracking: true, legacyEvents: 0,
  gaps: { count: 0, recent: [] }, anchoring: { enabled: false }, ...x,
});

async function mount(node: React.ReactElement) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(node); });
  await flush();
  return { el, root, render: (n: React.ReactElement) => act(async () => { root.render(n); }) };
}

describe('Audit check report', () => {
  it('saves the check’s result and integrity summary under the check-report name, not the signed history’s', async () => {
    api.save.mockClear();
    const result: VerifyAuditResult = { valid: true, complete: true, eventsVerified: 2045, message: '' };
    saveAuditCheckReport({ fleetId: 'f1', at: Date.UTC(2026, 0, 2, 3, 4), result, info: info({ verifiedThroughSeq: 2045 }) });
    expect(api.save).toHaveBeenCalledTimes(1);
    const [blob, name] = api.save.mock.calls[0] as [Blob, string];
    expect(name).toBe('whiteroom-audit-check-2026-01-02.json');
    expect(JSON.parse(await blob.text())).toEqual({ fleetId: 'f1', checkedAt: '2026-01-02T03:04:00.000Z', result, integrity: info({ verifiedThroughSeq: 2045 }) });
  });
});

describe('Export runs dialog', () => {
  it('offers what’s shown first when given, else the last 7 days, and hands back days and agent', async () => {
    const onDownload = vi.fn();
    const props = { agents: ['lead-agent', 'scout'], initialAgent: 'all', busy: false, error: null, onDownload, onCancel: () => {} };
    const m = await mount(h(ExportRunsDialog, { ...props, open: false }));
    await m.render(h(ExportRunsDialog, { ...props, open: true }));
    expect((m.el.querySelector('input[value="7d"]') as HTMLInputElement).checked).toBe(true);
    expect(m.el.textContent).not.toContain('What’s shown now');
    await act(async () => { (m.el.querySelector('input[value="yesterday"]') as HTMLInputElement).click(); });
    const select = m.el.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'scout');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { ([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Download .xlsx') as HTMLElement).click(); });
    expect(onDownload).toHaveBeenCalledWith({ span: 'yesterday', agent: 'scout' });
    await m.render(h(ExportRunsDialog, { ...props, open: false }));
    await m.render(h(ExportRunsDialog, { ...props, open: true, shown: 'Sat, Oct 24' }));
    expect((m.el.querySelector('input[value="shown"]') as HTMLInputElement).checked).toBe(true);
    expect(m.el.textContent).toContain('Sat, Oct 24');
    m.root.unmount();
  });
});
