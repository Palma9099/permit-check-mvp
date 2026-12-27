// Persist every permit-check run, and the email that unlocks the full report.
// Failures never block the reader: a missing database is logged and the
// check still returns.

import type { DiagnosticReport } from './types';

const SUPA_URL = process.env.SUPABASE_URL;
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY;

export function leadsConfigured(): boolean {
  return !!(SUPA_URL && SUPA_KEY);
}

function headers(extra: Record<string, string> = {}) {
  return {
    apikey: SUPA_KEY as string,
    Authorization: `Bearer ${SUPA_KEY}`,
    'content-type': 'application/json',
    ...extra,
  };
}

function base(): string | null {
  return SUPA_URL && SUPA_KEY ? `${SUPA_URL.replace(/\/$/, '')}/rest/v1/check_leads` : null;
}

export function findingsFromReport(r: DiagnosticReport) {
  return {
    score: r.readiness?.score ?? null,
    band: r.readiness?.bandLabel ?? null,
    permits: r.permitHistory.totalSubjectPermits,
    openCode: r.codeEnforcement.openCount,
    siteAddress: r.property.siteAddress,
    owner: r.property.owner,
  };
}

export async function saveCheckLead(opts: {
  report: DiagnosticReport;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  unlocked?: boolean;
}): Promise<string | null> {
  const b = base();
  if (!b) return null;
  try {
    const res = await fetch(b, {
      method: 'POST',
      cache: 'no-store',
      headers: headers({ Prefer: 'return=representation' }),
      body: JSON.stringify({
        email: opts.email ?? null,
        phone: opts.phone ?? null,
        role: opts.role ?? null,
        address: opts.report.property.siteAddress ?? opts.report.query.address,
        folio: opts.report.property.folio,
        county: opts.report.county?.slug ?? null,
        score: opts.report.readiness?.score ?? null,
        findings: findingsFromReport(opts.report),
        unlocked: opts.unlocked === true,
        report: opts.report,
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      console.error('[leads] save failed', res.status, (await res.text()).slice(0, 160));
      return null;
    }
    const rows = await res.json();
    return Array.isArray(rows) && rows[0]?.id ? String(rows[0].id) : null;
  } catch (err: any) {
    console.error('[leads] save error', String(err?.message ?? err).slice(0, 160));
    return null;
  }
}

export async function unlockCheckLead(opts: {
  checkId: string;
  email: string;
  phone?: string | null;
  role?: string | null;
}): Promise<DiagnosticReport | null> {
  const b = base();
  if (!b) return null;
  try {
    const res = await fetch(
      `${b}?id=eq.${encodeURIComponent(opts.checkId)}`,
      {
        method: 'PATCH',
        cache: 'no-store',
        headers: headers({ Prefer: 'return=representation' }),
        body: JSON.stringify({
          email: opts.email,
          phone: opts.phone ?? null,
          role: opts.role ?? null,
          unlocked: true,
        }),
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0]?.report ? (rows[0].report as DiagnosticReport) : null;
  } catch {
    return null;
  }
}

export async function loadCheckReport(checkId: string): Promise<{ report: DiagnosticReport; unlocked: boolean } | null> {
  const b = base();
  if (!b) return null;
  try {
    const res = await fetch(
      `${b}?id=eq.${encodeURIComponent(checkId)}&select=report,unlocked&limit=1`,
      { cache: 'no-store', headers: headers(), signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows[0]?.report) return null;
    return { report: rows[0].report as DiagnosticReport, unlocked: rows[0].unlocked === true };
  } catch {
    return null;
  }
}
