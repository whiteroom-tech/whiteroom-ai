'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Banner, Button, Tag } from '@whiteroom/ui';
import { PageHeader } from '@/components/citadel/PageChrome';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import { money } from '@/lib/roi/format';
import { MAX_PLANS_PER_USER, PLAN_SCHEMA, planFromFile, TITLE_MAX, WORKFLOW_LABEL, type PlanDoc } from '@/lib/roi/plan';
import { TAG_LABEL, type PlanSummary } from '@/lib/roi/results';
import { createPlanApi, deletePlanApi, failureText, planFile, planFileName, type PlanWire } from '@/lib/roi/client';
import { saveBlob } from '@/lib/download';
import { ROUTES } from '@/lib/routes';
import { BusinessCaseCrumbs } from './Crumbs';
import css from './business-case.module.css';

/** `summary` is null for a plan whose stored inputs can't be read: it can only be deleted. */
export type ListedPlan = PlanWire & { summary: PlanSummary | null; unreadable?: true };

/** A file is read as JSON, at most this size; a plan file is well under it. */
const FILE_MAX_BYTES = 64 * 1024;

const docOf = (p: Pick<PlanWire, 'title' | 'scenarios'>): PlanDoc => ({ schemaVersion: PLAN_SCHEMA, title: p.title, scenarios: p.scenarios });

/** Reads an imported file as a plan: the calculator's estimate or a downloaded business case. */
export async function readPlanFile(file: File): Promise<PlanDoc | null> {
  if (file.size > FILE_MAX_BYTES) return null;
  try {
    const r = planFromFile(JSON.parse(await file.text()));
    return r.ok ? r.value : null;
  } catch {
    return null;
  }
}

/** The file picker behind an "Import file" button. */
export function ImportFileButton({ label, onFile, disabled }: { label: string; onFile: (f: File) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} type="file" accept="application/json,.json" className={css.fileInput} tabIndex={-1} aria-hidden="true"
      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    <Button size={32} onClick={() => input.current?.click()} disabled={disabled}>{label}</Button>
  </>;
}

// UTC, so the server's markup and the browser's agree whatever the zone (as Actuals' shortDate).
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** /business-case: the signed-in person's business cases, newest first (MVP spec §5 List). */
export function PlanList({ plans, preview = false }: { plans: ListedPlan[]; preview?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<ListedPlan | null>(null);
  const full = plans.length >= MAX_PLANS_PER_USER;

  async function create(doc: PlanDoc, key: string) {
    if (preview) return;
    setBusy(key); setError('');
    const res = await createPlanApi(doc);
    setBusy(null);
    if (!res.ok) { setError(failureText(res)); return; }
    router.push(`${ROUTES.businessCase}/${res.value.id}`);
  }

  async function importFile(f: File) {
    const doc = await readPlanFile(f);
    if (!doc) { setError('That file is not a WhiteRoom estimate or business case. Use a file downloaded from the calculator or this page.'); return; }
    await create(doc, 'import');
  }

  async function remove(p: ListedPlan) {
    if (preview) { setDeleting(null); return; }
    setBusy(`delete:${p.id}`); setError('');
    const res = await deletePlanApi(p.id);
    setBusy(null); setDeleting(null);
    if (!res.ok && res.status !== 404) { setError(failureText(res)); return; }
    router.refresh();
  }

  return <>
    <PageHeader title={<BusinessCaseCrumbs />}>
      <ImportFileButton label="Import file" onFile={(f) => void importFile(f)} disabled={full || busy !== null} />
      <Link href={ROUTES.businessCaseNew} className="wr-btn wr-btn--primary wr-btn--h32" aria-disabled={full || undefined} onClick={(e) => { if (full) e.preventDefault(); }}>New</Link>
    </PageHeader>
    <div className={`${css.scroll} wr-page-body wr-page-body--pad`}>
      <div className={css.page}>
        <p className={css.lead}>Private to you. Will an agent pay for itself? Plan it here: hours released, year-one cash and when it pays back.</p>
        {full && <Banner variant="info">You have {MAX_PLANS_PER_USER} business cases, the most you can keep. Delete one to add another; you can still download any of them.</Banner>}
        {error && <Banner variant="error">{error}</Banner>}
        <section className="wr-panel" aria-label="Business cases">
          {plans.length === 0 ? (
            <div className={css.empty}>
              <p className={css.lead}>No business cases yet. Start one, or import a file from the WhiteRoom ROI calculator.</p>
              <div className={css.actions}>
                <Link href={ROUTES.businessCaseNew} className="wr-btn wr-btn--primary wr-btn--h32">New business case</Link>
              </div>
            </div>
          ) : (
            <ul className={css.list}>
              {plans.map((p) => {
                const s = p.summary;
                if (!s || p.unreadable) {
                  return (
                    <li key={p.id} className={css.listRow}>
                      <div className={css.listMain}>
                        <span className={css.listName}>{p.title}</span>
                        <span className={css.listSub}>This business case can&rsquo;t be read any more. Delete it to free its place.</span>
                      </div>
                      <div className={css.actions}>
                        <Button size={28} variant="danger" aria-label={`Delete ${p.title}`} disabled={busy !== null} onClick={() => setDeleting(p)}>Delete</Button>
                      </div>
                    </li>
                  );
                }
                const cash = s.yearOneCashCents === null ? 'Cash unknown' : `${money(BigInt(s.yearOneCashCents), true)} year one`;
                const tagTone = s.tag === 'pays_back' ? 'brand' : s.tag === 'plan_only' ? 'muted' : 'warn';
                const href = `${ROUTES.businessCase}/${p.id}`;
                return (
                  <li key={p.id} className={css.listRow}>
                    <div className={css.listMain}>
                      <Link href={href} className={css.listName}>{p.title}</Link>
                      <span className={css.listSub}>{WORKFLOW_LABEL[p.workflow as keyof typeof WORKFLOW_LABEL] ?? 'Custom'} · {cash} · saved {fmtDay(p.updatedAt)}</span>
                    </div>
                    <Tag tone={tagTone}>{TAG_LABEL[s.tag]}</Tag>
                    <div className={css.actions}>
                      <Link href={href} className="wr-btn wr-btn--ghost wr-btn--h28" aria-label={`Open ${p.title}`}>Open</Link>
                      <Button size={28} variant="ghost" aria-label={`Duplicate ${p.title}`} disabled={full || busy !== null} busy={busy === `copy:${p.id}`} busyLabel="Copying…"
                        onClick={() => void create({ ...docOf(p), title: `Copy of ${p.title}`.slice(0, TITLE_MAX) }, `copy:${p.id}`)}>Duplicate</Button>
                      <Button size={28} variant="ghost" aria-label={`Download ${p.title}`} onClick={() => saveBlob(planFile(docOf(p)), planFileName(p.title))}>Download</Button>
                      <Button size={28} variant="danger" aria-label={`Delete ${p.title}`} disabled={busy !== null} onClick={() => setDeleting(p)}>Delete</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <p className={css.meta}>{plans.length} of {MAX_PLANS_PER_USER} business cases. Downloads hold your financial assumptions; keep them somewhere private.</p>
      </div>
    </div>
    <ConfirmDialog open={deleting !== null} title="Delete this business case?" confirmLabel="Delete"
      body={deleting ? `“${deleting.title}” and all its scenarios are deleted for good. Download it first if you may need it.` : ''}
      busy={busy?.startsWith('delete:')} onConfirm={() => deleting && void remove(deleting)} onCancel={() => setDeleting(null)} />
  </>;
}
