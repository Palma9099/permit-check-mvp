// Send an email through Resend (same account and verified sender domain as the
// lead form). Returns false instead of throwing, so a mail hiccup never fails
// a paid order.

export const OFFICE_EMAIL = process.env.LEAD_TO || 'office@palma.llc';

export async function sendMail(m: { to: string; subject: string; text: string; html?: string; replyTo?: string }): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const from = process.env.RESEND_FROM || 'Palma Building Solutions <notifications@send.palma.llc>';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: m.to, subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
    });
    if (!res.ok) console.error('[mail] Resend failed:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e: any) {
    console.error('[mail] error:', String(e?.message ?? e));
    return false;
  }
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
