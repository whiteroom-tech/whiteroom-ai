// @vitest-environment happy-dom
// The org console's account line: a department's manager reads as that, not as
// their org role (department managers MVP §3.2).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('next/navigation', () => ({ usePathname: () => '/organization', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams('') }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { name: 'Dana' } } }) }));

vi.mock('@/components/SidebarPreferences', () => ({ SidebarPreferences: () => null }));
vi.mock('@/components/AccountClosingBanner', () => ({ AccountClosingBanner: () => null }));

const { ConsoleShell } = await import('@/components/ConsoleShell');

let root: Root | null = null;
let el: HTMLElement;
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

const account = (props: { role: 'member' | 'admin'; department?: string | null }) => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root!.render(h(ConsoleShell, { orgName: 'Acme', ...props, children: 'page' })));
  return el.querySelector('.wr-sidebar__account')!.textContent;
};

describe('ConsoleShell account line', () => {
  it('names the department a manager runs', () => {
    expect(account({ role: 'member', department: 'Claims' })).toBe('DDanaClaims manager');
  });

  it('otherwise the org role, as before', () => {
    expect(account({ role: 'admin' })).toBe('DDanaAdmin');
  });
});
