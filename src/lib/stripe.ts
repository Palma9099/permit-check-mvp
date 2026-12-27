// Minimal Stripe client over fetch (no SDK). Same Stripe account as the
// palma-permit site: set STRIPE_SECRET_KEY to that account's key.
//
// Env: STRIPE_SECRET_KEY (sk_live_ or sk_test_), STRIPE_WEBHOOK_SECRET (whsec_).
// Checkout also requires STRIPE_CHECKOUT_ENABLED=true. With the flag off, the
// checkout route answers 503 and the pages fall back to the quote form.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { stripeCheckoutEnabled } from './stripe-flag';

const API = 'https://api.stripe.com/v1';

export const stripeConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);

export const stripePaymentsOpen = () => stripeCheckoutEnabled() && stripeConfigured();

// Stripe wants form encoding with bracketed keys: a[b][0][c]=x.
export function formEncode(obj: unknown, prefix = '', out: string[] = []): string {
  if (obj === undefined || obj === null) return out.join('&');
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => formEncode(v, `${prefix}[${i}]`, out));
  } else if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v === undefined || v === null) continue;
      formEncode(v, prefix ? `${prefix}[${k}]` : k, out);
    }
  } else {
    out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(obj))}`);
  }
  return out.join('&');
}

async function call<T>(method: 'GET' | 'POST', path: string, params?: unknown): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('Stripe is not configured.');
  const body = params ? formEncode(params) : '';
  const url = method === 'GET' && body ? `${API}${path}?${body}` : `${API}${path}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'POST' ? body : undefined,
    cache: 'no-store',
  });
  const j = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new Error(j?.error?.message ?? `Stripe error ${res.status}`);
  return j as T;
}

export interface CheckoutSession {
  id: string;
  url: string | null;
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  status: 'open' | 'complete' | 'expired';
  amount_total: number | null;
  customer_details?: { email?: string | null; name?: string | null; phone?: string | null } | null;
  metadata: Record<string, string>;
  payment_intent: string | { id: string; metadata: Record<string, string> } | null;
}

export const createCheckoutSession = (params: unknown) => call<CheckoutSession>('POST', '/checkout/sessions', params);

export const getCheckoutSession = (id: string) =>
  call<CheckoutSession>('GET', `/checkout/sessions/${encodeURIComponent(id)}`, { expand: ['payment_intent'] });

export const setPaymentIntentMetadata = (id: string, metadata: Record<string, string>) =>
  call('POST', `/payment_intents/${encodeURIComponent(id)}`, { metadata });

// Stripe metadata values are capped at 500 characters, and a signed record
// token can be longer, so it travels in numbered pieces.
export function splitMeta(prefix: string, value: string, size = 480): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0, n = 0; i < value.length; i += size, n++) out[`${prefix}${n}`] = value.slice(i, i + size);
  return out;
}
export function joinMeta(prefix: string, meta: Record<string, string>): string {
  let s = '';
  for (let n = 0; meta[`${prefix}${n}`] !== undefined; n++) s += meta[`${prefix}${n}`];
  return s;
}

// Webhook signature check (Stripe-Signature: t=...,v1=...). Five minute window.
export function verifyStripeSignature(raw: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300) return false;
  const want = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  const given = header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .map((p) => p.slice(3));
  return given.some((g) => g.length === want.length && timingSafeEqual(Buffer.from(g), Buffer.from(want)));
}
