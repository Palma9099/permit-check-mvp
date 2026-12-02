import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { formEncode, joinMeta, splitMeta, verifyStripeSignature } from '../src/lib/stripe';
import { PRODUCTS } from '../src/lib/orders';

describe('stripe helpers', () => {
  it('form encodes nested objects and arrays the way Stripe expects', () => {
    const s = formEncode({ mode: 'payment', line_items: [{ quantity: 1, price_data: { unit_amount: 9900 } }], expand: ['payment_intent'] });
    expect(decodeURIComponent(s)).toBe('mode=payment&line_items[0][quantity]=1&line_items[0][price_data][unit_amount]=9900&expand[0]=payment_intent');
  });

  it('splits and rejoins a long record token through metadata', () => {
    const token = 'x'.repeat(1300);
    const meta = splitMeta('rec', token);
    expect(Object.keys(meta)).toEqual(['rec0', 'rec1', 'rec2']);
    expect(Object.values(meta).every((v) => v.length <= 500)).toBe(true);
    expect(joinMeta('rec', { product: 'checked', ...meta })).toBe(token);
  });

  it('accepts a valid webhook signature and rejects tampered or stale ones', () => {
    const secret = 'whsec_test';
    const raw = '{"id":"evt_1"}';
    const t = 1_700_000_000;
    const sig = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
    const header = `t=${t},v1=${sig}`;
    expect(verifyStripeSignature(raw, header, secret, t + 10)).toBe(true);
    expect(verifyStripeSignature(raw + ' ', header, secret, t + 10)).toBe(false);
    expect(verifyStripeSignature(raw, header, secret, t + 1000)).toBe(false);
    expect(verifyStripeSignature(raw, null, secret, t)).toBe(false);
  });

  it('prices come from the catalog in cents', () => {
    expect(PRODUCTS.lien_search.cents).toBe(9900);
    expect(PRODUCTS.checked.cents).toBe(599);
    expect(PRODUCTS.verified.cents).toBe(59900);
  });
});
