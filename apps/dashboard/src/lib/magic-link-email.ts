import { blockedMessage, SUPPORT_EMAIL, type CloseReason } from '@/lib/closing-shared';
import { AUDIT_KEPT } from '@/lib/plans';

// Table-based and fully inline-styled on purpose: the major email clients drop
// <style> blocks and have no flexbox, so the layout has to survive on
// attributes and inline CSS alone.

interface TransactionalEmail {
  heading: string;
  /** One or two sentences under the heading. Plain text, no markup. */
  body: string;
  /** Label on the button. */
  cta: string;
  url: string;
  /** Small print under the button. */
  footer: string;
}

/** Escapes text for interpolation into email HTML (element and attribute contexts). */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Shared shell for every transactional email the dashboard sends. */
function transactionalEmail({ heading, body, cta, url, footer }: TransactionalEmail): { html: string; text: string } {
  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#070B14;">
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#070B14;padding:40px 16px;">
      <tr>
        <td align="center">
          <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:440px;background:#0A1020;border:1px solid #1B2740;border-radius:12px;padding:40px 32px;">
            <tr>
              <td align="center" style="font-family:Helvetica,Arial,sans-serif;color:#EAF1FF;font-size:20px;font-weight:700;padding-bottom:8px;">
                ${escapeHtml(heading)}
              </td>
            </tr>
            <tr>
              <td align="center" style="font-family:Helvetica,Arial,sans-serif;color:#6B7C9E;font-size:14px;line-height:20px;padding-bottom:28px;">
                ${escapeHtml(body)}
              </td>
            </tr>
            <tr>
              <td align="center" style="padding-bottom:28px;">
                <a href="${escapeHtml(url)}" style="display:inline-block;background:#38E1FF;color:#04222B;font-family:Helvetica,Arial,sans-serif;font-size:14px;font-weight:600;text-decoration:none;padding:14px 32px;border-radius:8px;">
                  ${escapeHtml(cta)}
                </a>
              </td>
            </tr>
            <tr>
              <td align="center" style="font-family:Helvetica,Arial,sans-serif;color:#6B7C9E;font-size:12px;line-height:18px;">
                ${escapeHtml(footer)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = `${heading}\n\n${body}\n\n${url}\n\n${footer}\n`;

  return { html, text };
}

export function magicLinkEmail(url: string): { html: string; text: string } {
  return transactionalEmail({
    heading: 'Sign in to WhiteRoom',
    body: 'Click below to finish signing in. This link expires in 24 hours and can only be used once.',
    cta: 'Confirm sign-in',
    url,
    footer: "If you didn't request this, you can ignore this email.",
  });
}

export function emailChangeEmail(url: string, currentEmail: string): { html: string; text: string } {
  return transactionalEmail({
    heading: 'Confirm your new email',
    body: `Confirm this address to move your WhiteRoom account from ${currentEmail}. The link expires in 1 hour and can only be used once. Until you confirm, sign-in stays on your current address.`,
    cta: 'Confirm new email',
    url,
    footer: "If you didn't request this, you can ignore this email — nothing will change.",
  });
}

/**
 * To the current address when someone asks to move the account to another
 * one: a borrowed session could otherwise move it without the owner hearing.
 */
export function emailChangeRequestedNotice(newEmail: string, settingsUrl: string): { subject: string; html: string; text: string } {
  return {
    subject: 'A change to your WhiteRoom sign-in email',
    ...transactionalEmail({
      heading: 'Someone asked to change your sign-in email',
      body: `A request was made to move your WhiteRoom account to ${newEmail}. Nothing changes unless that address confirms it.`,
      cta: 'Open Settings',
      url: settingsUrl,
      footer: "If this wasn't you, cancel the change in Settings and sign out everywhere.",
    }),
  };
}

/**
 * To an address that already has an account, when another account asks to
 * move to it. Sent where the confirmation link would have gone, so the
 * request takes as long and fails the same way whoever owns the address.
 */
export function emailChangeInUseNotice(settingsUrl: string): { subject: string; html: string; text: string } {
  return {
    subject: 'Someone tried to use this email on WhiteRoom',
    ...transactionalEmail({
      heading: 'This email already has a WhiteRoom account',
      body: 'Someone asked to move another WhiteRoom account to this address. It already has an account, so nothing changed.',
      cta: 'Open Settings',
      url: settingsUrl,
      footer: "If this wasn't you, you can ignore this email.",
    }),
  };
}

/** To the old address once the change is confirmed. */
export function emailChangedNotice(newEmail: string, settingsUrl: string): { subject: string; html: string; text: string } {
  return {
    subject: 'Your WhiteRoom sign-in email changed',
    ...transactionalEmail({
      heading: 'Your sign-in email changed',
      body: `Your WhiteRoom account now signs in with ${newEmail}, and every device was signed out.`,
      cta: 'Open Settings',
      url: settingsUrl,
      footer: `If this wasn't you, email ${SUPPORT_EMAIL} right away.`,
    }),
  };
}

/**
 * The email that starts a 14-day closing window (account deleted, or plan
 * lapsed). Says what happens and when, never how WhiteRoom does it.
 */
export function accountClosingEmail(
  reason: CloseReason,
  date: string,
  settingsUrl: string,
  /** A deletion whose account goes later than its fleet closes: that later date. */
  removedOn?: string,
  /** The fleet had already closed when the deletion started. */
  fleetClosed = false,
): { subject: string; html: string; text: string } {
  const email = reason === 'deleted'
    ? transactionalEmail({
        heading: 'Your account will be deleted',
        body: fleetClosed && removedOn
          ? `Your fleet is already closed and your WhiteRoom fleet key no longer works. Your account is deleted on ${removedOn}. Until then you can download your data in Settings. The audit trail is kept for ${AUDIT_KEPT}.`
          : removedOn
          ? `Your fleet keeps working until ${date}. Then it closes and your WhiteRoom fleet key stops working. Your account is deleted on ${removedOn}. Until then you can download your data or cancel in Settings. The audit trail is kept for ${AUDIT_KEPT}.`
          : `Your fleet keeps working until ${date}. Then it closes: your WhiteRoom fleet key stops working and your account is deleted. Until then you can download your data or cancel in Settings. The audit trail is kept for ${AUDIT_KEPT}.`,
        cta: 'Open Settings',
        url: settingsUrl,
        footer: "If you didn't ask for this, cancel the deletion in Settings and sign out everywhere.",
      })
    : transactionalEmail({
        heading: 'Your WhiteRoom plan has ended',
        body: `Your fleet keeps working until ${date}. Then it closes and your WhiteRoom fleet key stops working. Choose a plan before then to keep it, or download your data in Settings. The audit trail is kept for ${AUDIT_KEPT}.`,
        cta: 'Choose a plan',
        url: settingsUrl,
        footer: 'Choosing a plan before that date keeps everything as it is.',
      });
  return { subject: reason === 'deleted' ? 'Your WhiteRoom account will be deleted' : 'Your WhiteRoom plan has ended', ...email };
}

/**
 * Sent once, TRIAL_ENDING_DAYS before the free period ends, to an account
 * that hasn't chosen a plan. Says what happens and when.
 */
export function trialEndingEmail(endsOn: string, settingsUrl: string): { subject: string; html: string; text: string } {
  return {
    subject: `Your WhiteRoom free period ends on ${endsOn}`,
    ...transactionalEmail({
      heading: 'Your free period is ending',
      body: `Your free period ends on ${endsOn}. Choose a plan before then to keep your agents running. You won't be charged until your free period is over.`,
      cta: 'Choose a plan',
      url: settingsUrl,
      footer: 'Without a plan, your agents stop on that date. Your fleets and keys are kept.',
    }),
  };
}

/**
 * Sent once, TRIAL_ENDING_DAYS before the free period ends, to an account
 * that subscribed with a card during it: a notice that billing starts, with
 * nothing to choose.
 */
export function billingStartsEmail(planName: string, endsOn: string, settingsUrl: string): { subject: string; html: string; text: string } {
  return {
    subject: `Your WhiteRoom ${planName} plan starts billing on ${endsOn}`,
    ...transactionalEmail({
      heading: 'Your free period is ending',
      body: `Your free period ends on ${endsOn}. From then, your ${planName} plan is billed to the card you added. Your agents keep running as they are.`,
      cta: 'Manage billing',
      url: settingsUrl,
      footer: 'To change your card, open Settings before that date.',
    }),
  };
}

/** Sent once when an account's deletion window ends but something stops the deletion. */
export function deletionBlockedEmail(why: string, settingsUrl: string): { subject: string; html: string; text: string } {
  return {
    subject: "Your WhiteRoom account wasn't deleted yet",
    ...transactionalEmail({
      heading: "Your account wasn't deleted yet",
      body: blockedMessage(why),
      cta: 'Open Settings',
      url: settingsUrl,
      footer: 'Fix it or keep your account from Settings.',
    }),
  };
}
