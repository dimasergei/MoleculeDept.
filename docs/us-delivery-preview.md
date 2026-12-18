# U.S. delivery publication

Public: one delivery-support hub at `/delivery`; `/delivery/` and `/delivery.html` 301 to it. The hub and existing U.S. guide and shipping policy reflect the owner's confirmation that domestic U.S. orders ship within the U.S. without import charges. Shipping charges and applicable taxes are still shown at checkout. No order logic, rates, returns, Canadian routes or Canadian timing were changed.

The twelve requested states appear together in one public address reference at `/delivery#state-reference` using the official postal abbreviations. They are not a list of confirmed service areas, and the table does not imply any carrier partnership. No per-state routes, charges or transit ranges are published. Checkout determines availability and shipping charges by address. The Venice estimates were for transit from Waterloo and cannot establish U.S. domestic carrier timing.

Future release: require carrier/service-backed transit by ZIP and now-current origin, verified address coverage and up-to-date operator cutoffs, evidence of accepted PO-box combinations, and documented packaging or hold terms before adding corresponding details. Do not invent a city or promise a carrier, cutoff, PO-box coverage, cold-chain terms, refunds or arrival guarantees. This package adds no duty feature because these orders do not go through a buyer import process.

Run `node --test tests/us-delivery-preview.test.cjs`.
