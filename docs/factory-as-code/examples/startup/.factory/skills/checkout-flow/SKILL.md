---
name: checkout-flow
description: How to change and verify the Acme checkout flow. Use for any change under apps/web/checkout.
---
# Checkout flow

1. Read `apps/web/checkout/README.md` before editing.
2. Never call the live Stripe API. Test keys are added by the egress proxy; you never see them.
3. Verify with the `checkout.spec.ts` browser test and attach the recording to the PR.
