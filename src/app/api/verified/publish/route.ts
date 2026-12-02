import { NextRequest, NextResponse } from 'next/server';
import { VERIFIED_CHECKS, adminKeyOk, type VerifiedCheck } from '@/lib/verified';
import { SITE_ORIGIN } from '@/lib/record-token';
import type { Tier } from '@/lib/verified-checks';
import { instantChecks, publishFromRecord, recordFrom } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff only: publish a Palma Verified record. Every check must be confirmed;
// the reviewer's name goes on the record.
export async function POST(req: NextRequest) {
  if (!adminKeyOk(req.headers.get('x-admin-key'))) return NextResponse.json({ error: 'Staff key required.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const p = recordFrom(body?.record);
  if (!p || !p.f) return NextResponse.json({ error: 'That record link is not valid.' }, { status: 400 });

  const tier: Tier = body?.tier === 'instant' ? 'instant' : 'premium';
  let reviewer: string;
  let checks: VerifiedCheck[];
  if (tier === 'instant') {
    // Automated: what the signed report shows, item by item. No sign-off.
    reviewer = 'Automated records check';
    checks = instantChecks(p);
  } else {
    reviewer = String(body?.reviewer ?? '').trim().slice(0, 80);
    if (!reviewer) return NextResponse.json({ error: 'Add the reviewer name.' }, { status: 400 });
    const given = (body?.checks ?? {}) as Record<string, { ok?: boolean; note?: string }>;
    checks = VERIFIED_CHECKS.map((c) => ({
      key: c.key,
      label: c.label,
      ok: given[c.key]?.ok === true,
      note: String(given[c.key]?.note ?? '').trim().slice(0, 240) || undefined,
    }));
    const missing = checks.filter((c) => !c.ok).map((c) => c.label);
    if (missing.length) return NextResponse.json({ error: `Not every check is confirmed: ${missing.join('; ')}.` }, { status: 400 });
  }

  try {
    const rec = await publishFromRecord(p, {
      tier,
      reviewer,
      checks,
      roofYear: Number(body?.roofYear),
      notes: String(body?.notes ?? '').trim().slice(0, 600) || null,
    });
    return NextResponse.json({ id: rec.id, url: `${SITE_ORIGIN}/verified/${rec.id}`, expiresAt: rec.expires_at });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 });
  }
}
