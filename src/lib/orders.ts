// What can be bought on the tool, and for how much. Shared by the browser,
// the checkout route and the webhook (no Node imports here). Amounts are in
// cents and are the only prices Stripe ever sees: the browser sends a product
// key, never an amount.
//
// Adrian approved these prices on Dec 27, 2026. Checkout stays behind
// STRIPE_CHECKOUT_ENABLED, which is off until he turns live payments on.
// Free Check is $0 and is not a Stripe product: email unlocks the full
// detail and PDF.

export type ProductKey =
  | 'buyer_report'
  | 'pro_report'
  | 'lien_search'
  | 'realtor_pack'
  | 'verified';

export interface Product {
  key: ProductKey;
  name: string;
  label: string;
  cents: number;
  description: string;
  turnaround: string;
  needsRecord: boolean;
  paid: boolean;
}

export const PRODUCTS: Record<ProductKey, Product> = {
  buyer_report: {
    key: 'buyer_report',
    name: 'Buyer Report',
    label: '$29',
    cents: 2900,
    description: 'Full permit list with open, expired and closed status, inspections, code cases, recorded liens in Miami-Dade, aerial change flags, unpermitted-work flags, plain-English fix path, questions to ask the seller, and PDF.',
    turnaround: 'Instant',
    needsRecord: true,
    paid: true,
  },
  pro_report: {
    key: 'pro_report',
    name: 'Pro Report',
    label: '$149',
    cents: 14900,
    description: 'Buyer Report plus a PBS staff check of the county portal and city records, a written fix plan with PBS price ranges, and a 15-minute call.',
    turnaround: '1 business day',
    needsRecord: true,
    paid: true,
  },
  lien_search: {
    key: 'lien_search',
    name: 'Lien Search',
    label: '$99',
    cents: 9900,
    description: 'Staff lien search including taxes and Official Records read by staff.',
    turnaround: 'Same business day',
    needsRecord: false,
    paid: true,
  },
  realtor_pack: {
    key: 'realtor_pack',
    name: 'Realtor / investor pack',
    label: '$199',
    cents: 19900,
    description: '10 Buyer Reports, co-branded, with monitoring alerts on saved properties.',
    turnaround: 'Instant',
    needsRecord: false,
    paid: true,
  },
  verified: {
    key: 'verified',
    name: 'Palma Verified',
    label: '$599',
    cents: 59900,
    description: 'Reviewer-confirmed listing badge.',
    turnaround: 'Staff',
    needsRecord: true,
    paid: true,
  },
};

export const FREE_CHECK = {
  key: 'free_check' as const,
  name: 'Free Check',
  label: '$0',
  cents: 0,
  description: 'Instant summary. Email unlocks the full detail and PDF.',
  turnaround: 'Instant',
  paid: false,
};

export const PRICING_TIERS = [FREE_CHECK, PRODUCTS.buyer_report, PRODUCTS.pro_report, PRODUCTS.lien_search, PRODUCTS.realtor_pack, PRODUCTS.verified];

export const isProductKey = (k: unknown): k is ProductKey => typeof k === 'string' && k in PRODUCTS;

// Browser helper: start a Stripe checkout. Returns false when payments are not
// switched on (or fail), so the caller can fall back to the quote form.
export async function startCheckout(body: { product: ProductKey } & Record<string, string | null | undefined>): Promise<boolean> {
  try {
    const res = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok && typeof j.url === 'string') {
      window.location.href = j.url;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
