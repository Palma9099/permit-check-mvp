// What can be bought on the tool, and for how much. Shared by the browser,
// the checkout route and the webhook (no Node imports here). Amounts are in
// cents and are the only prices Stripe ever sees: the browser sends a product
// key, never an amount.

import { LIEN_SEARCH_PRICE } from './lien-search-config';
import { TIERS } from './verified-checks';

export type ProductKey = 'lien_search' | 'checked' | 'verified';

export interface Product {
  key: ProductKey;
  name: string;
  label: string; // price as shown on the page
  cents: number;
  description: string;
  needsRecord: boolean; // must come with a signed report record
}

const cents = (label: string) => Math.round(Number(label.replace(/[^0-9.]/g, '')) * 100);

export const PRODUCTS: Record<ProductKey, Product> = {
  lien_search: {
    key: 'lien_search',
    name: 'Palma Lien Search',
    label: LIEN_SEARCH_PRICE,
    cents: cents(LIEN_SEARCH_PRICE),
    description: 'Full Florida lien search: code liens, taxes, Official Records and utilities.',
    needsRecord: false,
  },
  checked: {
    key: 'checked',
    name: TIERS.instant.name,
    label: TIERS.instant.price,
    cents: cents(TIERS.instant.price),
    description: TIERS.instant.blurb,
    needsRecord: true,
  },
  verified: {
    key: 'verified',
    name: TIERS.premium.name,
    label: TIERS.premium.price,
    cents: cents(TIERS.premium.price),
    description: TIERS.premium.blurb,
    needsRecord: true,
  },
};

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
