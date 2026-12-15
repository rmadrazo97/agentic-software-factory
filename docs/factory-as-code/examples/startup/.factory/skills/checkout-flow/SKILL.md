---
name: checkout-flow
description: How the storefront's checkout works and what must never change in it.
---
# Checkout flow

- The cart, address, payment and confirmation steps live in `apps/web/src/checkout/`.
- Prices come from the API in cents. Never round or format them before the confirmation step.
- Every change to a checkout step needs a test in `apps/web/src/checkout/__tests__/`.
