import { NextResponse } from 'next/server';
import { PRICING_TIERS } from '@/lib/orders';
import { stripeCheckoutEnabled } from '@/lib/stripe-flag';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public catalog. checkoutEnabled is false unless the host flag is on, so the
// pricing UI stays hidden and no buy button can start a live charge.
export async function GET() {
  return NextResponse.json({
    checkoutEnabled: stripeCheckoutEnabled(),
    tiers: PRICING_TIERS.map((t) => ({
      key: t.key,
      name: t.name,
      label: t.label,
      description: t.description,
      turnaround: t.turnaround,
      paid: t.paid,
    })),
  });
}
