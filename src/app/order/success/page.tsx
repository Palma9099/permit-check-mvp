import { PRODUCTS, isProductKey } from '@/lib/orders';
import { getCheckoutSession, stripeConfigured } from '@/lib/stripe';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Order received | Palma Tools', robots: { index: false } };

// After Stripe Checkout. Reads the session from Stripe (never trusts the URL)
// and, for Palma Checked, shows the issued record once the webhook has made it.
export default async function OrderSuccess({ searchParams }: { searchParams: Promise<{ session_id?: string }> }) {
  const { session_id } = await searchParams;
  let s: Awaited<ReturnType<typeof getCheckoutSession>> | null = null;
  if (session_id && stripeConfigured()) s = await getCheckoutSession(session_id).catch(() => null);

  const product = s && isProductKey(s.metadata?.product) ? PRODUCTS[s.metadata.product] : null;
  const paid = s?.payment_status === 'paid';
  const pi = s && typeof s.payment_intent === 'object' ? s.payment_intent : null;
  const verifiedId = pi?.metadata?.verified_id;
  const waiting = paid && product?.key === 'checked' && !verifiedId;

  return (
    <main className="min-h-screen bg-[#f6f4ef] px-4 py-16">
      {waiting && <meta httpEquiv="refresh" content="4" />}
      <div className="mx-auto max-w-xl rounded-2xl bg-white p-8 shadow-[0_20px_60px_rgba(16,36,71,0.12)] ring-1 ring-black/5">
        <a href="/" className="text-xs font-semibold uppercase tracking-[0.22em] text-[#b8892f]">Palma Tools</a>
        {!s ? (
          <>
            <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">We could not find that order</h1>
            <p className="mt-3 text-ink-soft">If you were charged, call 305-393-0690 or email office@palma.llc and we will sort it out.</p>
          </>
        ) : !paid ? (
          <>
            <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">Payment is processing</h1>
            <p className="mt-3 text-ink-soft">We will email you as soon as it clears.</p>
          </>
        ) : (
          <>
            <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">Thank you, payment received</h1>
            <p className="mt-2 text-sm text-ink-muted">
              {product?.name ?? 'Order'} · ${((s.amount_total ?? 0) / 100).toFixed(2)}
              {s.metadata?.address ? ` · ${s.metadata.address}` : ''}
            </p>
            {product?.key === 'checked' &&
              (verifiedId ? (
                <a href={`/verified/${verifiedId}`} className="mt-6 inline-block rounded-full bg-[#1f3864] px-6 py-3 font-semibold text-white hover:bg-[#102447]">
                  Open your Palma Checked record
                </a>
              ) : (
                <p className="mt-6 text-ink-soft">Issuing your record now. This page refreshes on its own.</p>
              ))}
            {product?.key === 'lien_search' && <p className="mt-6 text-ink-soft">We are running the full lien search. It is delivered to your email the same business day.</p>}
            {product?.key === 'verified' && (
              <p className="mt-6 text-ink-soft">A Palma reviewer will contact you within one business day to pull the full permit history and confirm every item.</p>
            )}
            <p className="mt-6 text-sm text-ink-muted">A receipt is on its way to {s.customer_details?.email ?? 'your email'}. Questions: 305-393-0690.</p>
          </>
        )}
      </div>
    </main>
  );
}
