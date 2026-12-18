# U.S. delivery preview

Thirteen neutral delivery-support pages: `/delivery` and 12 state routes. They are rendered only when both `VERCEL_ENV=preview` and `PURE_DELIVERY_PREVIEW=1` are set, always with `noindex`. Nothing changes the production sitemap, existing US/Canada guides, checkout, order records, or shipping charges. Run `node --test tests/us-delivery-preview.test.cjs` for the routing, safety gate and metadata fixture.

The geographic ranges are the owner-confirmed planning estimates from the Venice brief, not address-specific carrier quotes. The displayed figures exclude preparation. Do not use these routes to infer fulfillment eligibility or as Product offer shipping metadata.

Before a public release, reconcile the following with the current shipping policy, live checkout and operational evidence:

- Importer/broker and seller-paid duties per eligible lane. Verify a paid/accepted shipment quote and customer checkout presentation before saying nothing can be due upon delivery. Distinguish sales taxes, import duties and brokerage. Existing invoice logic explicitly reviews these case by case.
- Carrier and PO-box support, ZIP-based estimates, cutoff and handoff day. Public site facts have no cutoff, timezone, or named carrier. Existing checkout publishes confirmed services at checkout and the carrier at dispatch.
- Approved packing and damage/hold policy. Current policy calls for separate temperature-controlled arrangements and case-by-case claims; no promise of double-gel, thermal hold time, or unconditional replacement is published.
- Once the preceding evidence and policies align, separately approve removing `noindex`, adding sitemap/internal navigation and a single permanent redirect from the existing US catch-all. Do not change checkout rates through this publication.
