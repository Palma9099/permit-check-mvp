// Live checkout stays off until STRIPE_CHECKOUT_ENABLED=true is set in the
// host environment. Adrian approved the prices; this flag still keeps charges
// off. The pricing UI and the checkout routes both read this.
export function stripeCheckoutEnabled(): boolean {
  return process.env.STRIPE_CHECKOUT_ENABLED === 'true';
}
