# NEXUS AI Studio 2.1 — Grosh billing frontend

## Prices
- START: free, 2 requests/day, 3 agents
- GO: 399 RUB/month, 5 requests/day, 6 agents
- MAX: 899 RUB/month, 10 requests/day, 8 agents

Prices are editable in `index.html` and `script.js`.

## Grosh flow
The frontend calls:
- `POST /api/billing/checkout` with `{ plan: "go" | "max", intervalDays: 30 }`
  Expected response: `{ url: "https://..." }`. Redirect the customer to this Grosh URL.
- `GET /api/billing/me` returns `{ plan: "start" | "go" | "max" }` for the authenticated user.

The server must:
1. Keep `GROSH_API_TOKEN` secret in environment variables.
2. Create recurring plans with `POST https://pay.grosh.me/api/subscriptions`.
3. Send `amountRub` (399 or 899), `intervalDays: 30`, a stable `customerId` for the authenticated user, `payload`, `webhook`, and `success_url`.
4. Receive Grosh webhooks. Deduplicate using `paymentId` for charges and process `subscription.activated`, `subscription.cancelled`, `subscription.failed`, etc.
5. Verify the current payment/subscription state against Grosh before granting or revoking entitlements.
6. Persist subscription and plan state in a database linked to the authenticated user. Never trust a plan value sent by the browser.
7. Enforce daily quotas and agent access on the backend, not localStorage.

## Important Grosh requirements
- Recurring subscriptions in the documented API are charged through SBP 2 (CisPay) only.
- The Grosh application must have a CisPay store connected and autopayments enabled. Without that, subscription creation can return HTTP 403.
- For one-off payments, `POST /api/payments` supports `amountRub`; the payer gets a payment link. SBP method minimums are provider-configurable (the docs give 350 RUB as an example).
- Do not expose the Grosh API token in HTML or browser JavaScript.

## Backend endpoints required by this frontend
- `POST /api/billing/checkout`
- `GET /api/billing/me`
- `POST /api/webhooks/grosh` (configured as webhook URL in Grosh)

This ZIP contains the frontend only. A production backend must be integrated with the app's existing authentication and persistent database before accepting real payments.
