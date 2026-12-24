# Stripe card payments

The store takes card payments itself. The customer places an order, then enters a card on `/pay`, in fields that Stripe serves. Card numbers never reach the store. The separate payment site at getpureskin.co is not used.

## Before the first order

1. In Stripe, make sure the account names this store, its web address and these products, and that Stripe has approved them in writing.
2. Add these settings to the hosting project, for Production, and deploy again. Never put them in the repository, an email or a chat.

| Setting | Value |
| --- | --- |
| `STRIPE_ACCOUNT_ID` | `acct_…` |
| `STRIPE_PUBLISHABLE_KEY` | `pk_live_…` |
| `STRIPE_SECRET_KEY` | `rk_live_…` or `sk_live_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…`, from the endpoint in step 3 |
| `STRIPE_PAYMENTS_ENABLED` | `true` |

A restricted key needs write access to Payment Intents and Refunds, and read access to Charges and Accounts.

3. In Stripe, add a webhook endpoint at `https://www.moleculedept.com/api/stripe-webhook` with these events: `payment_intent.succeeded`, `payment_intent.canceled`, `charge.refunded`, `refund.created`, `refund.updated`, `refund.failed`.
4. For Apple Pay and Google Pay, turn both on under Payment methods in Stripe, then add `www.moleculedept.com` under Payment method domains. Stripe handles Apple's merchant check, so no Apple account or file is needed. Until this is done, `/pay` shows only the card form.
5. Open `/admin-gateways.html` and register the route: Cards through Stripe, USD, US, products only, active. The store checks that the key belongs to `STRIPE_ACCOUNT_ID` and that Stripe has enabled charges.
6. Place one small real order by card and one with each wallet, then refund them from the orders. Apple Pay needs Safari on an Apple device with a saved card. Google Pay needs Chrome with a saved card.

Until all of this is done, checkout shows that card payment is unavailable and takes no money.

## Wallet rules

Google Pay bars unapproved drugs and Apple Pay has its own usage rules. Ask Stripe to confirm in writing that these products may be sold through both. To leave a wallet out, turn it off under Payment methods in Stripe. No release is needed.

## How it works

- One order has one open payment. A retry uses the same payment, so a customer cannot be charged twice.
- An order is marked paid only from what Stripe reports: after a signed event, when the customer finishes the form, or when an administrator syncs the order.
- Refunds and cancellations are made from the order in the admin and use the same keys.
- Stripe shows each payment as this store's order number and "research peptides and laboratory solutions". The card statement carries `statement` from `config/brand.json`.
- To test, use a preview deployment with test keys and `STRIPE_ALLOW_TEST_PAYMENTS=true`. Production ignores that setting and refuses test keys.
- To stop new card payments, set `STRIPE_PAYMENTS_ENABLED` to `false` and deploy.

## Payments made through the earlier site

They stay in the Stripe account that took them. Refund those orders there. The store refuses to touch them, because they were made under a different connection.
