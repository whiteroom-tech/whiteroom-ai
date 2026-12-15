// @vitest-environment happy-dom
// The org console's Membership activity names department changes (department managers MVP §3.1):
// the Departments chip and wording show only when the log has department entries.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { OrgAuditEntry } from '@/lib/organizations';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/organization-actions', () => ({ leaveOrg: vi.fn() }));

const { ActivityRow } = await import('@/components/organization/OrgRows');

let root: Root | null = null;
let el: HTMLElement;
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

function render(audit: OrgAuditEntry[]) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root!.render(h(ActivityRow, { audit, members: [] })));
  act(() => (el.querySelector('#org-activity-button') as HTMLButtonElement).click());
}
const entry = (id: string, action: string, details: Record<string, unknown> | null, targetEmail: string | null = null): OrgAuditEntry =>
  ({ id, actorEmail: 'adm@acme.test', action, targetEmail, details, createdAt: '2026-12-14T10:00:00.000Z' });
const chips = () => [...el.querySelectorAll('[role="group"] button')].map((b) => b.textContent);

describe('Membership activity, departments', () => {
  it('reads each department change in words, filters them, and keeps role changes apart', () => {
    render([
      entry('1', 'department.create', { name: 'Claims' }),
      entry('2', 'department.rename', { from: 'Claims', to: 'Claims West' }),
      entry('3', 'department.member', { toName: 'Claims West' }, 'ana@acme.test'),
      entry('4', 'department.member', { toName: null }, 'bo@acme.test'),
      entry('5', 'department.manager', { isManager: true }, 'ana@acme.test'),
      entry('6', 'department.delete', { name: 'Sales' }),
      entry('7', 'member.role', { to: 'admin' }, 'cy@acme.test'),
    ]);
    const t = el.textContent!;
    expect(t).toContain('created department ‘Claims’');
    expect(t).toContain('renamed department ‘Claims’ → ‘Claims West’');
    expect(t).toContain('moved ana@acme.test to ‘Claims West’');
    expect(t).toContain('moved bo@acme.test out of their department');
    expect(t).toContain('changed manager status of ana@acme.test → manager');
    expect(t).toContain('deleted department ‘Sales’');
    expect(t).toContain('cy@acme.test → admin');
    expect(el.querySelector('[aria-label*="changed role or department"]')).not.toBeNull();
    expect(chips()).toContain('Departments');
    act(() => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Departments')!.click());
    expect(el.textContent).not.toContain('cy@acme.test');
    expect(el.textContent).toContain('deleted department');
  });

  it('without department entries: no Departments chip and no mention of departments', () => {
    render([entry('7', 'member.role', { to: 'admin' }, 'cy@acme.test')]);
    expect(chips()).not.toContain('Departments');
    expect(el.textContent).not.toMatch(/department/i);
    expect(el.querySelector('[aria-label*="department"]')).toBeNull();
  });

  it('a Departments pick falls back to All when a refreshed log has no department entries', () => {
    const role = entry('7', 'member.role', { to: 'admin' }, 'cy@acme.test');
    render([entry('1', 'department.create', { name: 'Claims' }), role]);
    act(() => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Departments')!.click());
    act(() => root!.render(h(ActivityRow, { audit: [role], members: [] })));
    expect(el.querySelector('[aria-pressed="true"]')!.textContent).toBe('All');
    expect(el.textContent).toContain('cy@acme.test');
  });
});

describe('Membership activity, hydration', () => {
  it('the server leaves the date out and hydration matches; the date appears once the zone is known', async () => {
    const { renderToString } = await import('react-dom/server');
    const { hydrateRoot } = await import('react-dom/client');
    const audit = [entry('1', 'member.role', { to: 'admin' }, 'cy@acme.test')];
    const html = renderToString(h(ActivityRow, { audit, members: [] }));
    expect(html).not.toContain('Dec');
    el = document.createElement('div');
    el.innerHTML = html;
    document.body.appendChild(el);
    const recoverable = vi.fn();
    await act(async () => { root = hydrateRoot(el, h(ActivityRow, { audit, members: [] }), { onRecoverableError: recoverable }); });
    expect(recoverable).not.toHaveBeenCalled();
    expect(el.querySelector('#org-activity-button')!.textContent).toBe('›Membership activityLast change Dec 14');
  });
});
