import { toneFromCode, verifyRecordToken, type RecordPayload } from '@/lib/record-token';
import { publishVerified, type VerifiedCheck } from '@/lib/verified';
import { LATEST_COUNTY_SERVICE, countyExportUrl } from '@/lib/images/county-aerials';
import { displayBboxFor } from '@/lib/images/historical-aerial';
import { lotCenterByFolio } from '@/lib/miami-dade-raw';
import type { Tier } from '@/lib/verified-checks';

// The report a reviewer is verifying, read from its signed record link (the
// full URL or just the token). Address, folio and score come from the signed
// record, never from what the browser sends.
export function recordFrom(linkOrToken: unknown): RecordPayload | null {
  const s = typeof linkOrToken === 'string' ? linkOrToken.trim() : '';
  if (!s) return null;
  const token = decodeURIComponent(s.includes('/record/') ? s.split('/record/')[1].split(/[?#]/)[0] : s);
  const v = verifyRecordToken(token);
  return v ? v.payload : null;
}

export const itemValue = (p: RecordPayload, label: RegExp) => p.i.find((x) => label.test(x[0]))?.[2] ?? null;

// Instant tier: what the signed report shows, item by item. No sign-off.
export const instantChecks = (p: RecordPayload): VerifiedCheck[] =>
  p.i.map(([label, tone, value, detail], n) => ({ key: `r${n}`, label, value, tone: toneFromCode(tone), ok: tone === 'g', note: detail }));

// Save a Checked or Verified record for this report. Used by the staff page
// and by the paid Stripe order (instant tier).
export async function publishFromRecord(
  p: RecordPayload,
  o: { tier: Tier; reviewer: string; checks: VerifiedCheck[]; roofYear?: number; notes?: string | null },
) {
  const center = await lotCenterByFolio(p.f).catch(() => null);
  const hero = center ? countyExportUrl(LATEST_COUNTY_SERVICE, displayBboxFor(center.lat, center.lng, null)) : null;
  const roofYear = Number(o.roofYear);
  return publishVerified({
    folio: p.f.replace(/\D+/g, ''),
    tier: o.tier,
    address: p.a,
    reviewer: o.reviewer,
    checks: o.checks,
    summary: {
      score: p.s,
      band: p.b,
      roofYear: Number.isFinite(roofYear) && roofYear > 1900 && roofYear <= new Date().getFullYear() ? roofYear : null,
      floodZone: itemValue(p, /flood/i),
    },
    notes: o.notes ?? null,
    hero_image: hero,
  });
}
