'use client';

// A rule set by the fleet's organization (org baseline spec §3.3), or by its
// owner's department (department managers MVP §3.3), opened from its row:
// everything it holds, who sets it and how to get it changed. Read only: no
// Save, Remove or mode switch; only the org console changes it.

import { Button, FONT_MONO, Icon, Tag } from '@whiteroom/ui';
import type { ControlActor } from '@/lib/control-actors';
import type { RuleSource } from '@/lib/org-baseline-view';
import { isMarker, markerShort, ruleSentenceText, suspended, SUSPENDED_TAG } from '@/lib/controls-view';
import { RULE_LABELS } from '@/lib/governance';
import { modeTagText } from '@/lib/vocab';
import type { GovernanceHistoryEntry, GovernanceRule, KeywordParams, ModelAllowlistParams } from '@/lib/whiteroom/types';
import { HistoryLine } from './HistoryLine';
import { RuleCategory } from './RuleCategory';

/** Who set it, for the lock: "Set by Northwind Mutual", "Set by Claims (Dana Lee)". */
export const setBy = (orgName: string | null, source?: RuleSource) =>
  `Set by ${source?.kind === 'department' ? `${source.name}${source.manager ? ` (${source.manager})` : ''}` : orgName ?? 'your organization'}`;

/** "Set by Northwind Mutual. Ask an org admin to change it.", "Set by Claims (Dana Lee). Ask them to change it." */
export function setByLine(orgName: string | null, source?: RuleSource): string {
  if (source?.kind !== 'department') return `${setBy(orgName)}. Ask an org admin to change it.`;
  return source.manager ? `${setBy(orgName, source)}. Ask them to change it.` : `${setBy(orgName, source)}. ${source.name} has no manager, so ask your org admin.`;
}

/** Its tag: Org, or the department's name. */
export const SourceTag = ({ source }: { source?: RuleSource }) => (source?.kind === 'department' ? <Tag tone="brand">{source.name}</Tag> : <Tag tone="org">Org</Tag>);

/** A rule's list, one chip each: an allowlist's models, a Keywords rule's words and markers. Empty for any other rule. */
export function orgRuleValues(rule: Pick<GovernanceRule, 'ruleType' | 'params'>): string[] {
  if (rule.ruleType === 'model_allowlist') return (rule.params as ModelAllowlistParams).allowedModels;
  if (rule.ruleType === 'keyword') return (rule.params as KeywordParams).keywords.map((k) => (isMarker(k) ? `Marker ${markerShort(k)}` : k));
  return [];
}

export function OrgRulePanel({ rule, orgName, source, note = null, updating = null, status, history, actors, onClose }: {
  rule: GovernanceRule;
  orgName: string | null;
  /** Departments on: who set it, when it isn't the org. */
  source?: RuleSource;
  /** Which spend cap applies (controls-view orgCapNote). */
  note?: string | null;
  /** The owner's department while a change of its is still being applied. */
  updating?: string | null;
  /** The rule's status line, as the editor shows it. */
  status: string;
  /** This rule's changes, newest first. */
  history: GovernanceHistoryEntry[];
  actors: ControlActor[];
  onClose: () => void;
}) {
  const values = orgRuleValues(rule);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, flex: '1 0 auto' }}>
      <div className="gov-edhead">
        <button type="button" className="gov-edhead__back" onClick={onClose}>‹ Controls</button>
        <RuleCategory type={rule.ruleType} />
        <Button variant="ghost" size={28} onClick={onClose} className="gov-edhead__close">Close</Button>
        <h2 id="ctl-ed-title" tabIndex={-1} className="gov-edhead__title ctl-ed-title"><span className="ctl-org-name">{RULE_LABELS[rule.ruleType]} <SourceTag source={source} /></span></h2>
        <span className={`gov-edhead__mode${rule.mode === 'enforce' && rule.response !== 'notify' ? ' is-on' : ''}`}>{suspended(rule) ? SUSPENDED_TAG : modeTagText(rule)}</span>
      </div>
      <p className="gov-edhead__full"><RuleCategory type={rule.ruleType} /><span aria-hidden="true">{RULE_LABELS[rule.ruleType]}</span></p>
      <p style={{ margin: '-8px 0 0' }}><span className={`ctl-mtag${rule.mode === 'off' ? ' is-off' : rule.mode === 'enforce' && rule.response !== 'notify' ? ' is-block' : ''}`}>{suspended(rule) ? SUSPENDED_TAG : modeTagText(rule)}</span></p>
      <p className="ctl-status">{status}</p>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <p className="gov-eyebrow ctl-q">When</p>
        <p style={{ margin: 0, fontSize: 'var(--fs-md)' }}>{ruleSentenceText(rule)}</p>
        {values.length > 0 && (
          <ul aria-label={rule.ruleType === 'keyword' ? 'Words and markers' : 'Allowed models'} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {values.map((v) => <li key={v}><Tag tone="muted"><span style={{ fontFamily: FONT_MONO }}>{v}</span></Tag></li>)}
          </ul>
        )}
      </section>
      <p className="ctl-org-set" style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--tx2)' }}>
        <span style={{ flex: 'none', paddingTop: 2 }}><Icon name="lock" size={14} /></span>
        <span>{setByLine(orgName, source)}</span>
      </p>
      {note && <p className="ctl-row__note" style={{ margin: 0 }}>{note}</p>}
      {updating && <p style={{ margin: 0, color: 'var(--tx2)' }}>{updating} is updating a rule; this page shows what is on the fleet now.</p>}
      {history.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p className="gov-eyebrow">Changes</p>
          {/* No Undo: the org's rule is the org's to change. */}
          {history.map((h) => <HistoryLine key={h.id} entry={h} actors={actors} compact undo={null} onUndo={() => {}} />)}
        </section>
      )}
    </div>
  );
}
