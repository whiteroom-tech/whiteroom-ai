import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The planner's pages and its two touches elsewhere (Agent ROI MVP spec Rev 2.0 §4, §5, §6):
// every page is 404 with the flag off; signed out, the business case pages go to sign-in but
// the import page opens; the import page offers sign-up only where it is public Free; the
// sign-in page's subtitle changes only for the import callback; the Sandbox's link shows only
// with the flag on.

const who = vi.hoisted(() => ({ userId: 'u1' as string | null }));
vi.mock('@/auth', () => ({ auth: async () => (who.userId ? { user: { id: who.userId } } : null) }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/business-case',
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }));
vi.mock('@/lib/roi/store', async (orig) => ({ ...(await orig<typeof import('@/lib/roi/store')>()), listPlans: vi.fn(async () => ({ plans: [], next: null })), getPlan: vi.fn(async () => null) }));

const { default: ListPage } = await import('@/app/business-case/page');
const { default: NewPage } = await import('@/app/business-case/new/page');
const { default: PlanPage } = await import('@/app/business-case/[id]/page');
const { default: ImportPage } = await import('@/app/business-case/import/page');
const { default: SignInPage } = await import('@/app/sign-in/page');
const { BUSINESS_CASE_SUBHEADING } = await import('@/app/sign-in/sign-in-view');
const { SandboxSecondary } = await import('@/components/sandbox/SandboxEntry');

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const FREE = 'New here? Signing in creates your Free account and opens your Sandbox.';
const TODAY = 'New here? Signing in creates your account and provisions your fleet.';

/** The ImportView element inside the page's shell. */
function importProps(el: ReactElement): { signedIn: boolean; signUpOpen: boolean } {
  let found: { signedIn: boolean; signUpOpen: boolean } | null = null;
  const walk = (n: unknown) => {
    if (!isValidElement(n)) return;
    const p = n.props as Record<string, unknown>;
    if ('signUpOpen' in p) { found = p as unknown as { signedIn: boolean; signUpOpen: boolean }; return; }
    const c = p.children;
    (Array.isArray(c) ? c : [c]).forEach(walk);
  };
  walk(el);
  return found!;
}

beforeEach(() => { who.userId = 'u1'; vi.stubEnv('WR_ROI_PLANNER', 'on'); vi.stubEnv('FREE_PLAN', 'public'); });
afterEach(() => vi.unstubAllEnvs());

describe('planner pages', () => {
  it('flag off: every planner page is 404, signed in or not', async () => {
    vi.stubEnv('WR_ROI_PLANNER', '');
    for (const page of [() => ListPage(), () => NewPage(), () => PlanPage(params('x')), () => ImportPage()]) {
      await expect(page()).rejects.toThrow('NEXT_NOT_FOUND');
    }
  });
  it('signed out: the list, new and plan pages go to sign-in and come back', async () => {
    who.userId = null;
    await expect(ListPage()).rejects.toThrow('NEXT_REDIRECT /sign-in?callbackUrl=%2Fbusiness-case');
    await expect(NewPage()).rejects.toThrow('NEXT_REDIRECT /sign-in?callbackUrl=%2Fbusiness-case%2Fnew');
    await expect(PlanPage(params('00000000-0000-4000-8000-000000000001'))).rejects.toThrow('NEXT_REDIRECT /sign-in?callbackUrl=%2Fbusiness-case%2F00000000-0000-4000-8000-000000000001');
    // Anything that isn't a plan id stays out of the sign-in URL.
    await expect(PlanPage(params('x/../../evil'))).rejects.toThrow(/NEXT_REDIRECT \/sign-in\?callbackUrl=%2Fbusiness-case$/);
  });
  it("another person's plan, or no plan, is 404", async () => {
    await expect(PlanPage(params('00000000-0000-4000-8000-000000000001'))).rejects.toThrow('NEXT_NOT_FOUND');
  });
  it('import opens without a session; the planner is off where sign-up is not public Free (T5)', async () => {
    who.userId = null;
    expect(importProps(await ImportPage())).toEqual({ signedIn: false, signUpOpen: true });
    for (const mode of ['invite', 'off', '']) {
      vi.stubEnv('FREE_PLAN', mode);
      await expect(ImportPage()).rejects.toThrow('NEXT_NOT_FOUND');
    }
    vi.stubEnv('FREE_PLAN', 'public');
    who.userId = 'u1';
    expect(importProps(await ImportPage()).signedIn).toBe(true);
  });
});

describe('sign-in subtitle for the import (§4.5)', () => {
  const page = async (callbackUrl?: string) =>
    renderToStaticMarkup(await SignInPage(callbackUrl === undefined ? undefined : { searchParams: Promise.resolve({ callbackUrl }) }));
  it('says the business case line instead of the Free line', async () => {
    vi.stubEnv('FREE_PLAN', 'public');
    expect(await page('/business-case/import')).toContain(BUSINESS_CASE_SUBHEADING);
    expect(await page('/business-case/import')).not.toContain(FREE);
    expect(await page('/home')).toContain(FREE);
    expect(await page()).toContain(FREE);
  });
  it('only with the planner on: with FREE_PLAN off the planner is off, so the usual line stays', async () => {
    vi.stubEnv('FREE_PLAN', 'off');
    expect(await page('/business-case/import')).toContain(TODAY);
    vi.stubEnv('FREE_PLAN', 'public');
    vi.stubEnv('WR_ROI_PLANNER', '');
    expect(await page('/business-case/import')).not.toContain(BUSINESS_CASE_SUBHEADING);
  });
  it('an encoded or look-alike callback keeps the usual line', async () => {
    vi.stubEnv('FREE_PLAN', 'public');
    expect(await page('/business-case/import/../home')).toContain(FREE);
    expect(await page('https://evil.test/business-case/import')).toContain(FREE);
  });
});

describe('Sandbox link (§6)', () => {
  it('one quiet link with the planner on, nothing with it off', () => {
    const on = renderToStaticMarkup(createElement(SandboxSecondary, { businessCases: true }));
    expect(on).toContain('href="/business-case"');
    expect(on).toContain('My business cases');
    expect(renderToStaticMarkup(createElement(SandboxSecondary, { businessCases: false }))).toBe('');
  });
});
