import { NextRequest, NextResponse } from 'next/server';
import { saveCheckLead, unlockCheckLead } from '@/lib/leads';
import { OFFICE_EMAIL, sendMail } from '@/lib/mail';
import type { DiagnosticReport } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (v: unknown, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const email = clean(body.email, 200);
  const phone = clean(body.phone, 40);
  const role = clean(body.role, 40);
  const checkId = clean(body.checkId, 80);
  if (!/.+@.+\..+/.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email to unlock the full report and PDF.' }, { status: 400 });
  }

  let report: DiagnosticReport | null = null;
  if (checkId) report = await unlockCheckLead({ checkId, email, phone, role });

  // If the row was not stored (no database), accept the report the browser
  // already holds only after a valid email, and still try to save the lead.
  if (!report && body.report?.property) {
    report = body.report as DiagnosticReport;
    await saveCheckLead({ report, email, phone, role, unlocked: true });
  }

  if (!report) {
    return NextResponse.json({ error: 'That check could not be unlocked. Run the check again.' }, { status: 404 });
  }

  await sendMail({
    to: OFFICE_EMAIL,
    subject: `Permit-check unlock${report.property.siteAddress ? ` (${report.property.siteAddress})` : ''}`,
    text: [
      'A visitor unlocked the full permit-check report.',
      `Email: ${email}`,
      `Phone: ${phone || '—'}`,
      `Role: ${role || '—'}`,
      `Address: ${report.property.siteAddress ?? report.query.address}`,
      `Folio: ${report.property.folio ?? '—'}`,
      `Score: ${report.readiness?.score ?? '—'}`,
    ].join('\n'),
    replyTo: email,
  }).catch(() => false);

  return NextResponse.json({ ok: true, report });
}
