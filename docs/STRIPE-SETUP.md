# Stripe payments: switch-on checklist

Uses the SAME Stripe account as palma-permit. No products or prices need to be
created in Stripe: amounts come from `src/lib/orders.ts`.

| Product | Price | Fulfilment |
|---|---|---|
| Palma Lien Search | $99 | Office gets a PAID email with the staff link, delivers same business day |
| Palma Checked | $5.99 | Fully automatic: record issued by the webhook, link emailed to buyer |
| Palma Verified | $599 | Office gets a PAID email, reviewer completes /admin/verify |

Until `STRIPE_SECRET_KEY` is set, every buy button falls back to the existing
quote or lead email flow, so merging this changes nothing live.

## Steps (about 10 minutes)

1. Vercel, palma-permit project, Settings, Environment Variables: copy the value of `STRIPE_SECRET_KEY`.
2. Vercel, permit-check-mvp project, add `STRIPE_SECRET_KEY` with that same value (Production).
3. Stripe Dashboard, Developers, Webhooks, Add endpoint:
   `https://permit-check-mvp.vercel.app/api/stripe-webhook`
   (or the custom domain the tool is served on)
   Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`.
4. Copy the endpoint signing secret into permit-check-mvp as `STRIPE_WEBHOOK_SECRET`.
5. Confirm `RESEND_API_KEY`, `SUPABASE_*` and `RECORD_SIGNING_SECRET` are already set (they are used today).
6. Redeploy.

## Test before going live

Use a `sk_test_` key on a Preview deployment first, with a test mode webhook
pointing at the preview URL. Pay with card 4242 4242 4242 4242.

1. Run a report as a seller or owner, click Get checked. After paying, the success page shows "Open your Palma Checked record" within a few seconds.
2. Run a lien search, fill the order form, pay. office@palma.llc receives a PAID email with the staff link.
3. Turn on customer email receipts in Stripe (Settings, Customer emails) so buyers get a Stripe receipt too.
