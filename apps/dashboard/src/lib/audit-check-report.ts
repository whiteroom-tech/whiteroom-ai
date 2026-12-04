import { saveBlob } from '@/lib/download';
import type { AuditIntegrity, VerifyAuditResult } from '@/lib/whiteroom/types';

/**
 * The audit check report (Audit › Audit trail): the check's result and the
 * integrity summary read after it (null when that read failed), the file Runs'
 * old "Check audit trail" dialog saved. A different file from the signed
 * history, never named as one.
 */
export function saveAuditCheckReport({ fleetId, at, result, info }: { fleetId: string; at: number; result: VerifyAuditResult; info: AuditIntegrity | null }) {
  const checkedAt = new Date(at).toISOString();
  const report = { fleetId, checkedAt, result, integrity: info };
  saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `whiteroom-audit-check-${checkedAt.slice(0, 10)}.json`);
}
