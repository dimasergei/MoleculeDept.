# PURE local-currency display

> **Earlier store.** Where this page describes checkout, payment, prices or
> programs, it describes PURE Labs before December 2026. The store is now
> Molecule Dept.: approved US lab accounts only, and payment through Stripe only.
> See [owner decisions](project-decisions.md).

## Customer experience

The storefront starts in **Automatic (CAD)** mode. CAD is the display default for every country except the United States. A same-origin request uses Vercel's country hint to suggest USD only when the visitor is detected in the US; Canadian, other international, unknown, and unmapped visitors receive CAD. Customers can choose Automatic or any supported currency under **More → Display currency**. Saved USD choices are reset to Automatic on load. USD is available only after the country response identifies the United States; a Canadian or unknown location cannot inherit a stale USD preference. Other explicit supported-currency choices remain available.

Product cards, product details, bulk-order prices, AUTO-STACK™ estimates, membership fees, and cart estimates share the same conversion layer. Changes update price fragments in place without resetting quantities, selected strengths, search filters, coupons, membership intervals, or saved selections.

Canadian amounts use Canadian number formatting and a plain **$** symbol. They have no CA$ prefix and do not repeat CAD beside each amount. The navigation drawer retains the selected currency and reference-rate date. Accessible price labels identify the displayed currency; Canadian labels and tooltips do not expose a second USD catalogue price. The footer has no currency selector or conversion caption; checkout identifies the actual payment currency. Currency formatting uses en-CA for CAD and en-US for other currencies, with each currency's normal minor units, including zero decimal places for JPY.

## Price and payment boundaries

- Catalog prices and program quotes remain canonical USD amounts. Marked prices store their original integer USD cents in `data-usd-cents`; conversions always derive from those cents.
- The country hint is used only for presentation. It does not change a customer's shipping address, shipping-country selection, payment eligibility, taxes, discounts, authentication, or account data.
- Cart and checkout requests retain their existing USD product amounts. Display-currency changes do not request new financial quotes.
- Actual payment totals, provider requests, historical account transactions, and wallet authorization amounts remain in their original payment currency. They are never selected by the display-price updater.
- Interac continues to use its separate validated, signed CAD quote based on Bank of Canada rates. A storefront CAD estimate is not a replacement for the exact Interac amount.
- Existing financial balances and contractual points/credit values retain their actual currency. Canadian checkout estimates appear first, with a clear exact USD charge disclosure when the selected payment method settles in USD.

This release does not connect recurring payments. Monthly AUTO-STACK™ enrollment remains unavailable until the payment provider's recurring mandate, billing, update, cancellation, and event flow can be verified. Current membership purchases retain their existing prepaid behavior.

## Supported currencies and country fallback

`config/display-currencies.json` is the shared server/build allowlist. It currently contains 30 currencies:

USD, CAD, EUR, GBP, AUD, BRL, CHF, CNY, CZK, DKK, HKD, HUF, IDR, ILS, INR, ISK, JPY, KRW, MXN, MYR, NOK, NZD, PHP, PLN, RON, SEK, SGD, THB, TRY, ZAR.

All non-US countries and missing or invalid country hints use CAD automatically. The supported-currency list remains available for manual selection, while automatic detection only chooses between CAD and USD. The configured display default is distinct from the canonical USD catalog basis. Automatic detection is approximate, so a manual selector is always available. No browser location permission, precise location, IP storage, or customer identity is required by this feature.

## API and rate lifecycle

The existing customer-config function dispatches two public, read-only routes:

| Route | Result | Cache behavior |
| --- | --- | --- |
| `/api/customer-config?display_locale=country` | Country hint, suggested currency, supported currencies | Private, no-store |
| `/api/customer-config?display_locale=rates` | Validated USD reference rates, source date, fetch/expiry timestamps | Fresh responses: up to 60 seconds browser / 1 hour shared, bounded by expiry; fallback responses: no-store |

Rates come from the European Central Bank feed through Frankfurter's provider-specific v2 endpoint. Country information and request identity are not forwarded to the rate provider. The backend validates the complete allowlist, USD base, unique currencies, finite positive rates, a single valid observation date, and bounded response size. Provider requests have an 8-second timeout and reject redirects.

An instance deduplicates concurrent rate requests and keeps verified rates for one hour. A provider failure may use the last verified snapshot for at most 24 hours from the original fetch, with short expiries and an explicit cached-rate date. Observation dates older than seven days are rejected, including during fallback. A cold failure, invalid payload, or expired snapshot retains CAD using the published Canadian reference in `display-pricing.js`. That reference was verified against the ECB feed on 2026-12-09 at 1 USD = 1.4238 CAD. The menu identifies the reference date. The published CAD reference stays consistent across the catalogue, initial HTML, maximum-price filters, and offer metadata. Live CAD rates are used only if the published reference is unavailable; other manually selected currencies continue to use live rates. No network failure turns Canadian prices into USD. Static product prices, catalogue filters, shipping tables, and offer metadata use the same reference. This reference is for display; exact signed checkout quotes remain authoritative.

Server-rendered query results carry their already-detected country into the locale initializer, preventing a US-to-CAD-to-US flash. A new automatic visit waits for the country suggestion before requesting conversion rates; known USD visitors do not need a rate request. A saved manual non-USD choice may fetch rates immediately. The browser checks rate metadata and expiry independently. An expiry timer replaces expired live conversions with the published Canadian reference and attempts a refresh; returning to a visible page retries if necessary. Late network responses cannot change a customer's manual choice. The DOM updater matches explicit `data-usd-cents` and `data-cad-cents` price markers, currency labels, and notes. It does not replace page roots or actual payment totals.

## Implementation and verification

Core files: `display-pricing.js`, `locale.js`, `pure-currency.css`, `lib/display-fx.js`, `lib/display-locale.js`, `config/display-currencies.json`. Build publication versions the core and all annotated storefront/program assets together.

Focused tests cover country mapping, private country caching, shared rate caching, provider validation, stale/failure behavior, manual-choice migration, delayed responses, expiry, dynamic price fragments, zero-minor-unit rounding, DOM/focus preservation, and the unchanged USD checkout boundary. Integration suites exercise product quantity/strength selection, bulk drafts, cart coupons and wallet totals, membership intervals, and AUTO-STACK™ selections and enrollment gates.

Release checks use `npm test`, `npm run build`, `npm run test:account-dom`, and `node tests/pure-customer-pages-audit.cjs`, followed by live desktop and narrow-layout checks. No payment is submitted during verification.

## Primary references

- [Frankfurter API documentation](https://frankfurter.dev/)
- [ECB reference exchange rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
- [ECB euro introduction and membership](https://www.ecb.europa.eu/euro/intro/html/index.en.html)
- [Unicode CLDR currency data](https://github.com/unicode-org/cldr-json/tree/main/cldr-json/cldr-core/supplemental)
