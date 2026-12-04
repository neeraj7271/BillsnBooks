/**
 * Minimal, inline-styled email layouts (email clients ignore <style> blocks
 * unevenly). Every value inserted here is escaped.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px">
<tr><td>
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(title)}</h1>
${bodyHtml}
<p style="font-size:12px;color:#78716c;margin-top:28px">Sent by BillsnBooks.</p>
</td></tr></table></body></html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="background:#1c1917;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${escapeHtml(label)}</a></p>`;
}

export function teamInviteEmail(p: {
  inviterName: string | null;
  organisationName: string;
  role: string;
  acceptUrl: string;
  expiresAt: Date;
}) {
  const who = p.inviterName ? `${escapeHtml(p.inviterName)} has invited you` : 'You have been invited';
  return {
    subject: `You're invited to join ${p.organisationName} on BillsnBooks`,
    html: layout(
      `Join ${p.organisationName}`,
      `<p>${who} to join <strong>${escapeHtml(p.organisationName)}</strong> as <strong>${escapeHtml(p.role)}</strong>.</p>
${button(p.acceptUrl, 'Accept invitation')}
<p style="font-size:13px;color:#57534e">This link expires on ${escapeHtml(p.expiresAt.toDateString())}. If you weren't expecting it, you can ignore this email.</p>`,
    ),
  };
}

export function reportShareEmail(p: {
  companyName: string;
  reportTitle: string;
  shareUrl: string;
  days: number;
  personalMessage?: string | null;
}) {
  return {
    subject: `${p.reportTitle} from ${p.companyName}`,
    html: layout(
      p.reportTitle,
      `<p><strong>${escapeHtml(p.companyName)}</strong> has shared the ${escapeHtml(p.reportTitle)} with you.</p>
${p.personalMessage ? `<p style="border-left:3px solid #d6d3d1;padding-left:12px;color:#44403c">${escapeHtml(p.personalMessage)}</p>` : ''}
${button(p.shareUrl, 'View report')}
<p style="font-size:13px;color:#57534e">The secure link is valid for ${p.days} days.</p>`,
    ),
  };
}

function formatInr(amount: number): string {
  return amount.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
}

/** Plain text (already composed by the user or system) shown as paragraphs. */
function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

export type InvoiceReminderKind = 'UPCOMING' | 'DUE_TODAY' | 'OVERDUE';

export function invoiceReminderEmail(p: {
  kind: InvoiceReminderKind;
  days: number;
  companyName: string;
  partyName: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  amount: number;
}) {
  const when =
    p.kind === 'UPCOMING'
      ? `is due in ${p.days} day${p.days === 1 ? '' : 's'}, on ${p.dueDate}`
      : p.kind === 'DUE_TODAY'
        ? `is due today (${p.dueDate})`
        : `was due on ${p.dueDate} and is now ${p.days} day${p.days === 1 ? '' : 's'} overdue`;
  const subject =
    p.kind === 'OVERDUE'
      ? `Overdue: invoice ${p.invoiceNumber} from ${p.companyName}`
      : `Payment reminder: invoice ${p.invoiceNumber} from ${p.companyName}`;
  return {
    subject,
    html: layout(
      `Invoice ${p.invoiceNumber}`,
      `<p>Dear ${escapeHtml(p.partyName)},</p>
<p>This is a reminder that invoice <strong>${escapeHtml(p.invoiceNumber)}</strong> dated ${escapeHtml(p.invoiceDate)}
for <strong>${escapeHtml(formatInr(p.amount))}</strong> ${escapeHtml(when)}.</p>
<p>If you have already paid, please ignore this message.</p>
<p>Regards,<br>${escapeHtml(p.companyName)}</p>`,
    ),
  };
}

export function collectionReminderEmail(p: { companyName: string; invoiceNumber: string; messageBody: string }) {
  return {
    subject: `Payment reminder: invoice ${p.invoiceNumber} from ${p.companyName}`,
    html: layout(`Invoice ${p.invoiceNumber}`, `${textToHtml(p.messageBody)}\n<p>Regards,<br>${escapeHtml(p.companyName)}</p>`),
  };
}

export function testNotificationEmail(p: { companyName: string }) {
  return {
    subject: 'BillsnBooks test email',
    html: layout(
      'Email delivery works',
      `<p>This test email was sent from the notification settings of <strong>${escapeHtml(p.companyName)}</strong>.</p>
<p>If you received it, email delivery is set up correctly.</p>`,
    ),
  };
}

export function genericNotificationEmail(p: { title: string; message: string }) {
  return { subject: p.title, html: layout(p.title, textToHtml(p.message)) };
}
