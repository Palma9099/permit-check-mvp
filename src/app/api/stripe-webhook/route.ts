import { NextRequest, NextResponse } from 'next/server';
import { PRODUCTS, isProductKey } from '@/lib/orders';
import { getCheckoutSession, joinMeta, setPaymentIntentMetadata, verifyStripeSignature, type CheckoutSession } from '@/lib/stripe';
import { OFFICE_EMAIL, escapeHtml, sendMail } from '@/lib/mail';
import { SITE_ORIGIN } from '@/lib/record-token';
import { instantChecks, publishFromRecord, recordFrom } from '../verified/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Stripe webhook: fulfils paid orders.
//   Palma Checked: issued on the spot from the signed report, link emailed.
//   Palma Verified and Lien Search: office is emailed a PAID order to work.
// Add the endpoint in Stripe (same account as palma-permit) and subscribe to
// checkout.session.completed and checkout.session.async_payment_succeeded.
// Env: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY.
export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) return new NextResponse('not_configured', { status: 503 });

  const raw = await req.text();
  if (!verifyStripeSignature(raw, req.headers.get('stripe-signature'), secret)) {
    return new NextResponse('bad signature', { status: 400 });
  }
  const event = JSON.parse(raw);
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
    return NextResponse.json({ received: true });
  }

  try {
    // Re-read from Stripe: the event body is a snapshot, the API is the truth.
    const s = await getCheckoutSession(event.data.object.id);
    if (s.payment_status !== 'paid') return NextResponse.json({ received: true, pending: true });
    const pi = typeof s.payment_intent === 'object' && s.payment_intent ? s.payment_intent : null;
    if (pi?.metadata?.fulfilled === '1') return NextResponse.json({ received: true, duplicate: true });

    const result = await fulfil(s);
    if (pi) await setPaymentIntentMetadata(pi.id, { fulfilled: '1', ...(result.verifiedId ? { verified_id: result.verifiedId } : {}) });
    return NextResponse.json({ received: true });
  } catch (e: any) {
    // 500 makes Stripe retry, which is what we want for a paid order.
    console.error('[stripe-webhook]', String(e?.message ?? e));
    return new NextResponse('handler_error', { status: 500 });
  }
}

async function fulfil(s: CheckoutSession): Promise<{ verifiedId?: string }> {
  const m = s.metadata ?? {};
  const product = isProductKey(m.product) ? PRODUCTS[m.product] : null;
  const buyer = s.customer_details ?? {};
  const email = buyer.email ?? '';
  const paid = `$${((s.amount_total ?? 0) / 100).toFixed(2)}`;
  const recordToken = joinMeta('rec', m);
  const recordUrl = recordToken ? `${SITE_ORIGIN}/record/${recordToken}` : '';

  let verifiedId: string | undefined;
  let verifiedUrl = '';
  if (product?.key === 'checked') {
    const p = recordFrom(recordToken);
    if (!p || !p.f) throw new Error('Paid Checked order has no valid record.');
    const rec = await publishFromRecord(p, { tier: 'instant', reviewer: 'Automated records check', checks: instantChecks(p) });
    verifiedId = rec.id;
    verifiedUrl = `${SITE_ORIGIN}/verified/${rec.id}`;
  }

  const staffLink =
    product?.key === 'lien_search'
      ? `${SITE_ORIGIN}/admin/lien?folio=${encodeURIComponent(m.folio ?? '')}&county=${encodeURIComponent(m.county ?? '')}`
      : product?.key === 'verified'
        ? `${SITE_ORIGIN}/admin/verify (paste the record link below)`
        : '';

  const rows: Array<[string, string]> = [
    ['Product', `${product?.name ?? m.product} (${paid} PAID)`],
    ['Name', [buyer.name || m.name, m.company].filter(Boolean).join(', ')],
    ['Email', email],
    ['Phone', buyer.phone || m.phone || ''],
    ['Address', m.address ?? ''],
    ['Folio', m.folio ?? ''],
    ['Closing date', m.closing ?? ''],
    ['Stripe session', s.id],
    ...(verifiedUrl ? ([['Issued record', verifiedUrl]] as Array<[string, string]>) : []),
    ...(recordUrl ? ([['Report record', recordUrl]] as Array<[string, string]>) : []),
    ...(staffLink ? ([['Work it', staffLink]] as Array<[string, string]>) : []),
  ].filter(([, v]) => v) as Array<[string, string]>;

  await sendMail({
    to: OFFICE_EMAIL,
    subject: `PAID ${paid}: ${product?.name ?? 'order'}${m.address ? ` (${m.address})` : ''}`,
    text: rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
    html: `<table cellpadding="4">${rows.map(([k, v]) => `<tr><td><strong>${escapeHtml(k)}</strong></td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>`,
    ...(email ? { replyTo: email } : {}),
  });

  if (email && product) {
    const next =
      product.key === 'checked'
        ? `Your ${product.name} record is live: ${verifiedUrl}\nShare it with buyers or add it to your listing.`
        : product.key === 'lien_search'
          ? 'We are running the full lien search now. It is delivered the same business day.'
          : 'A Palma reviewer will contact you within one business day to pull the full permit history and confirm every item.';
    await sendMail({
      to: email,
      subject: `Your ${product.name} order${m.address ? `: ${m.address}` : ''}`,
      text: `Thank you, payment of ${paid} received.\n\n${next}\n\nQuestions: 305-393-0690 or ${OFFICE_EMAIL}\nPalma Building Solutions`,
      replyTo: OFFICE_EMAIL,
    });
  }
  return { verifiedId };
}
