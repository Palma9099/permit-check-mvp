# Stripe payments: switch-on checklist

Checkout is wired and **off**. Set `STRIPE_CHECKOUT_ENABLED=true` only after Adrian turns live payments on.

Approved prices (Dec 27, 2026):

| Product | Price | Delivery |
|---|---|---|
| Free Check | $0 | Instant summary; email unlocks full detail and PDF |
| Buyer Report | $29 | Instant |
| Pro Report | $149 | 1 business day |
| Lien Search | $99 | Same business day |
| Realtor / investor pack | $199 for 10 | Instant reports, staff sets alerts |
| Palma Verified | $599 | Staff |

Buyer Report replaces Palma Checked at $5.99.

Until the flag is on, buy buttons stay hidden and `/api/checkout` returns 503.
