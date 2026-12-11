'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { deactivateUser, deleteUser, reactivateUser } from '@/lib/admin-actions';

/**
 * Deactivate, reactivate and delete. As with UserControls, nothing here is
 * trusted: each action re-checks the caller's role and the account's state.
 */
export function AccessControls({
  userId,
  email,
  fleetCount,
  isSelf,
  deactivatedAt,
  deletion,
}: {
  userId: string;
  email: string | null;
  fleetCount: number;
  isSelf: boolean;
  deactivatedAt: string | null;
  deletion: { closesAt: string; deleteAfter: string | null } | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const confirmWith = email ?? userId;
  const day = (iso: string) => iso.slice(0, 10);

  function toggleActive() {
    setMessage(null);
    startTransition(async () => {
      const res = deactivatedAt ? await reactivateUser(userId) : await deactivateUser(userId);
      if (res.ok) {
        setMessage({ tone: 'ok', text: deactivatedAt ? 'Reactivated. They can sign in again.' : 'Deactivated. They are signed out within 5 minutes.' });
        router.refresh();
      } else {
        setMessage({ tone: 'bad', text: res.error });
      }
    });
  }

  function remove() {
    setMessage(null);
    startTransition(async () => {
      const res = await deleteUser(userId, typed);
      if (!res.ok) {
        setMessage({ tone: 'bad', text: res.error });
        return;
      }
      if (res.mode === 'removed') {
        router.push('/');
        return;
      }
      setConfirming(false);
      setTyped('');
      setMessage({
        tone: 'ok',
        text: res.mode === 'scheduled' ? 'Deletion started. The user has been emailed.' : 'A deletion is already running for this account.',
      });
      router.refresh();
    });
  }

  const status = deletion
    ? `Deletion running. Fleets close ${day(deletion.closesAt)}; the account is removed ${day(deletion.deleteAfter ?? deletion.closesAt)}. ${
        deactivatedAt ? 'They are deactivated, so they can\u2019t sign in to cancel.' : 'The user can cancel in Settings.'
      }`
    : deactivatedAt
    ? `Deactivated since ${day(deactivatedAt)}. They can't sign in. Their fleets keep running.`
    : 'Active.';

  return (
    <div>
      <p style={{ fontSize: 'var(--fs-md)', color: deactivatedAt || deletion ? 'var(--warn)' : 'var(--tx)', margin: 0 }}>{status}</p>

      {isSelf ? (
        <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx3)', margin: '10px 0 0' }}>This is your own account.</p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
            <button disabled={pending} onClick={toggleActive} style={btn('ghost', pending)}>
              {deactivatedAt ? 'Reactivate' : 'Deactivate'}
            </button>
            {!confirming && !deletion && (
              <button disabled={pending} onClick={() => { setConfirming(true); setMessage(null); }} style={btn('danger', pending)}>
                Delete user
              </button>
            )}
          </div>

          {confirming && (
            <div style={{ marginTop: 14, padding: '14px 16px', border: '1px solid var(--bad)', borderRadius: 8, background: 'var(--sunk)' }}>
              <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: 0, maxWidth: '62ch' }}>
                {fleetCount === 0
                  ? 'No fleets, so the account is removed right away. This can’t be undone.'
                  : `This account has ${fleetCount} fleet${fleetCount === 1 ? '' : 's'}, so it starts the 14-day deletion. The user is emailed and can cancel. Then the fleets close and the account is removed.`}
              </p>
              <label htmlFor="confirm-delete" style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: '12px 0 6px' }}>
                Type <strong style={{ color: 'var(--tx)' }}>{confirmWith}</strong> to confirm
              </label>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <input
                  id="confirm-delete"
                  value={typed}
                  autoComplete="off"
                  onChange={(e) => setTyped(e.target.value)}
                  style={{
                    flex: '1 1 240px', background: 'var(--card)', border: '1px solid var(--line)',
                    borderRadius: 7, padding: '9px 11px', color: 'var(--tx)', fontSize: 'var(--fs-md)', fontFamily: 'inherit',
                  }}
                />
                <button
                  disabled={pending || typed.trim().toLowerCase() !== confirmWith.toLowerCase()}
                  onClick={remove}
                  style={btn('danger', pending || typed.trim().toLowerCase() !== confirmWith.toLowerCase())}
                >
                  {pending ? 'Deleting…' : 'Delete user'}
                </button>
                <button disabled={pending} onClick={() => { setConfirming(false); setTyped(''); }} style={btn('ghost', pending)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {message && (
        <p role="status" style={{ fontSize: 'var(--fs-sm)', margin: '12px 0 0', color: message.tone === 'ok' ? 'var(--ok)' : 'var(--bad)' }}>
          {message.text}
        </p>
      )}
    </div>
  );
}

function btn(variant: 'danger' | 'ghost', disabled: boolean): React.CSSProperties {
  return {
    fontSize: 'var(--fs-md)',
    fontWeight: 600,
    padding: '9px 16px',
    borderRadius: 7,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    fontFamily: 'inherit',
    whiteSpace: 'nowrap',
    background: variant === 'danger' ? 'var(--bad)' : 'transparent',
    color: variant === 'danger' ? 'var(--bg)' : 'var(--tx2)',
    border: `1px solid ${variant === 'danger' ? 'var(--bad)' : 'var(--line2)'}`,
  };
}
