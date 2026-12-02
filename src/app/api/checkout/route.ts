import { NextRequest, NextResponse } from 'next/server';
import { PRODUCTS, isProductKey, type ProductKey } from '@/lib/orders';
import { createCheckoutSession, splitMeta, stripeConfigured } from '@/lib/stripe';
import { recordFrom } from '../verified/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (v: unknown, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Start a one-time Stripe Checkout for a product on the tool. The price comes
// from the server catalog, never from the browser. Order details ride along
// as metadata so the webhook can fulfil the order.
export async function POST(req: NextRequest) {
  if (!stripeConfigured()) {
    return NextResponse.json({ error: 'notconfigured', message: 'Online payment is not switched on yet.' }, { status: 503 });
  }
  const body = await req.json().catch(() => ({}));
  if (!isProductKey(body?.product)) return NextResponse.json({ error: 'Unknown product.' }, { status: 400 });
  const product = PRODUCTS[body.product as ProductKey];

  // Checked and Verified are tied to a signed report record. The address and
  // folio come from that signature, not from what the browser typed.
  let address = clean(body.address);
  let folio = clean(body.folio, 40);
  let recordToken = '';
  if (product.needsRecord) {
    const rec = recordFrom(body.record);
    if (!rec || !rec.f) return NextResponse.json({ error: 'Run a report for this property first.' }, { status: 400 });
    address = rec.a;
    folio = rec.f;
    const raw = String(body.record);
    recordToken = decodeURIComponent(raw.includes('/record/') ? raw.split('/record/')[1].split(/[?#]/)[0] : raw);
  }

  const email = clean(body.email, 200);
  const origin = req.headers.get('origin') || `https://${req.headers.get('host')}`;
  const metadata: Record<string, string> = {
    product: product.key,
    address,
    folio,
    county: clean(body.county, 40),
    name: clean(body.name, 120),
    company: clean(body.company, 120),
    phone: clean(body.phone, 40),
    closing: clean(body.closing, 40),
    ...(recordToken ? splitMeta('rec', recordToken) : {}),
  };
  for (const k of Object.keys(metadata)) if (!metadata[k]) delete metadata[k];

  try {
    const session = await createCheckoutSession({
      mode: 'payment',
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: product.cents,
            product_data: { name: product.name, description: address ? `${product.description} ${address}` : product.description },
          },
        },
      ],
      ...(/.+@.+\..+/.test(email) ? { customer_email: email } : {}),
      customer_creation: 'always',
      phone_number_collection: { enabled: true },
      allow_promotion_codes: true,
      metadata,
      payment_intent_data: { metadata: { product: product.key, folio } },
      success_url: `${origin}/order/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}${clean(body.returnPath, 300).startsWith('/') ? clean(body.returnPath, 300) : '/'}`,
    });
    return NextResponse.json({ url: session.url });
  } catch (e: any) {
    console.error('[api/checkout]', String(e?.message ?? e));
    return NextResponse.json({ error: 'stripe_error', message: 'Could not start checkout. Please call 305-393-0690.' }, { status: 502 });
  }
}
