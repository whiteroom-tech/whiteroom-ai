'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { toolsSeen, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { type CatalogAgentType, type CatalogPack, INDUSTRY_CATALOG, isPracticeCheck, NOT_TESTED_FOR_TYPE, RECOMMENDATION_DISCLAIMER, recommendedByQuestion, suggestTools, SUGGESTION_SOURCE } from '@/lib/sandbox/industry/recommend';
import { complianceHref } from '@/lib/packs';
import s from '../guided.module.css';
import p from './practice.module.css';

/** The type's recommended checks under their questions. A row only a practice test answers says so while the type has no test. */
export function RecommendedChecks({ pack, type }: { pack: CatalogPack; type: CatalogAgentType }) {
  return <>
    {recommendedByQuestion(pack, type).map((g) => (
      <div key={g.question?.id ?? 'records'} className={p.group}>
        <p className={s.small} style={{ margin: 0 }}>{g.question?.label ?? 'Records'}</p>
        <ul className={p.list}>{g.checks.map((c) => <li key={c.id}>{c.label}{!type.tested && isPracticeCheck(c) && <span className={p.meta}> · {NOT_TESTED_FOR_TYPE}</span>}</li>)}</ul>
      </div>
    ))}
  </>;
}

/** Where tagging happens: Compliance checks. */
const TAG_HREF = complianceHref();

/** The production tools read for suggestions: the names, null when the read failed, or 'owner' when only the owner may read them. */
export type ToolsRead = string[] | null | 'owner';

/** The industry and agent type picked on the practice setup ('' for none). */
export interface IndustryPick { industry: string; typeId: string }

/**
 * The optional industry line on the practice setup, and the recommendation it
 * opens (Industry checks spec Rev 9, Phase 1). The recommendation saves, tags
 * and blocks nothing. From Phase 2 the setup holds the choice (`pick`), and a
 * deep test of the agent sends it, so the industry test plays too; `test` is
 * setup's line saying whether it will. With None (the default) it is just the line.
 * Only the industries the engine offers (`offered`, its capabilities reply) are
 * listed: none until it answers, and none from an engine that names none.
 */
export function IndustryRecommendation({ fleet, offered, previewTools, pick, onPick, test, bare = false }: {
  fleet: string;
  /** The pack ids the engine's capabilities reply offers (undefined: no reply). */
  offered: readonly string[] | undefined;
  /** /dev and tests: the production tools to suggest from, instead of asking the engine (null: couldn't be read). */
  previewTools?: ToolsRead;
  /** The choice, held by setup; left out, the card holds its own. */
  pick?: IndustryPick;
  onPick?: (p: IndustryPick) => void;
  /** Whether the industry test runs with this setup, in a line. */
  test?: React.ReactNode;
  /** Inside setup's closed row: no card of its own. */
  bare?: boolean;
}) {
  const [own, setOwn] = useState<IndustryPick>({ industry: '', typeId: '' });
  const { industry, typeId } = pick ?? own;
  const choose = (next: IndustryPick) => { setOwn(next); onPick?.(next); };
  const setIndustry = (v: string) => choose({ industry: v, typeId: '' });
  const setTypeId = (v: string) => choose({ industry, typeId: v });
  const packs = INDUSTRY_CATALOG.packs.filter((x) => offered?.includes(x.id));
  const pack = packs.find((x) => x.id === industry);
  const type = pack?.agentTypes.find((t) => t.id === typeId);
  // The fleet's production tools, read once a type is picked (undefined while asking; null: couldn't be read).
  // 'owner': the BFF refused, since tools_seen is the fleet owner's to read.
  const [seen, setSeen] = useState<{ fleet: string; tools: ToolsRead } | undefined>(undefined);
  const want = !!type && previewTools === undefined;
  // A failed read is shown, never kept: Try again or another type reads again.
  const readAgain = () => setSeen(undefined);
  useEffect(() => {
    if (!want || seen?.fleet === fleet) return;
    let live = true;
    toolsSeen(fleet).then((t) => { if (live) setSeen({ fleet, tools: t }); }, (e: unknown) => { if (live) setSeen({ fleet, tools: e instanceof WhiteRoomApiError && e.status === 403 ? 'owner' : null }); });
    return () => { live = false; };
  }, [want, fleet, seen]);
  const tools = previewTools !== undefined ? previewTools : seen?.fleet === fleet ? seen.tools : undefined;
  const suggestions = type && Array.isArray(tools) ? suggestTools(tools, type) : [];

  return (
    <section className={bare ? p.rowBody : s.card} aria-labelledby="practice-industry-label">
      <div className={s.formGroup}>
        <label id="practice-industry-label" className={s.formLabel} htmlFor="practice-industry">Working in a regulated industry? <span className={s.formLabelHint}>· optional</span></label>
        <select id="practice-industry" className={s.formInput} value={pack?.id ?? ''} onChange={(e) => setIndustry(e.target.value)}>
          <option value="">None</option>
          {packs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>
      {pack && (
        <div className={s.formGroup}>
          <label className={s.formLabel} htmlFor="practice-agent-type">What does this agent do?</label>
          <select id="practice-agent-type" className={s.formInput} value={typeId} onChange={(e) => { setTypeId(e.target.value); if (seen?.tools === null) readAgain(); }}>
            <option value="">Pick one</option>
            {pack.agentTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </div>
      )}
      {pack && type && test && <p className={s.small} data-testid="industry-test-line">{test}</p>}
      {pack && type && (
        <div data-testid="industry-recommendation">
          <h3 className={s.sectionTitle}>Checks to run</h3>
          <RecommendedChecks pack={pack} type={type} />
          <h3 className={s.sectionTitle} style={{ marginTop: 16 }}>Tools to mark as needing a person</h3>
          <p className={s.small}>Tools that could make {type.decision} on their own.</p>
          {tools === undefined ? <p className={s.small}>Looking up the tools seen on your production calls…</p>
            : tools === 'owner' ? <p className={s.small}>Only the fleet’s owner sees tool suggestions.</p>
            : tools === null ? <p className={s.small}>Couldn’t read the tools seen on your production calls, so there are no suggestions.{previewTools === undefined && <> <button type="button" className={s.linkBtn} onClick={readAgain}>Try again</button></>}</p>
            : tools.length === 0 ? <p className={s.small}>No tools seen on your production calls yet, so there are no suggestions.</p>
            : suggestions.length === 0 ? <p className={s.small}>None of the tools seen on your production calls look like this kind of agent’s, so there are no suggestions.</p>
            : <>
              <ul className={p.list}>{suggestions.map((t) => <li key={t}><code>{t}</code> <span className={p.meta}>· {SUGGESTION_SOURCE}</span></li>)}</ul>
              <p className={s.small}>Nothing is tagged here. Tag tools in <Link href={TAG_HREF}>Compliance checks</Link>.</p>
            </>}
          <p className={s.small} style={{ marginTop: 12 }}>{RECOMMENDATION_DISCLAIMER}</p>
        </div>
      )}
    </section>
  );
}
