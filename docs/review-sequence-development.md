# Development-only review sequence

This isolated code has no production imports, runner, customer access, mail transport, environment changes, scheduled sends or migration. It does not change the existing invitation trigger. The switch `PURE_REVIEW_SEQUENCE_V2=true` would only enable the pure policy/controller if a future adapter imported it; the default is off. Do not set it or wire worker calls until release approval.

## Deterministic stages

First order: +168/+336/+672 hours after an authoritative paid goods delivery. Repeat buyer: +336/+672 hours. Only one active sequence per customer. Every later stage waits for an accepted outcome from the prior available stage. A reserved provider attempt is not auto-retried. A phase that misses its 24-hour processing window is held for reconciliation, never sent in a catch-up burst. A verified review submission (including pending moderation), previous review for the same SKU, customer-wide opt-out, bounce/complaint, refund/reversal/replacement, or expired consent/pass closes the sequence. An open dispute or incomplete facts holds it. A replacement needs a distinct paid/delivered eligible record. No compensation, promotion, claim or customer copy is emitted by the code.

## Atomic storage and dispatch preconditions — not implemented here

- Build a real, server-only adapter for `withCustomerLock(customerKey, fn)`. Use one database transaction and lock a canonical buyer row or a keyed guest identity; do not substitute independent remote reads/writes. Enforce a partial unique active-sequence index per customer, a permanent unique sequence ID, and unique phase idempotency keys. `insertSequence` must insert all intended phases in that same transaction; `reservePhase` and `acceptPhase` require a compare-and-set update.
- Resolve consent, paid/delivered status, review history, product eligibility and customer-wide suppression from existing live records inside the lock. Persist an approved opt-out across orders. Derive guest identity from an approved keyed mapping of a verified mailbox; never store or emit raw mailbox/codes in new keys. The draft controller must not receive client-provided facts.
- Integrate the current outbox at its claim boundary, rechecking suppression immediately before provider delivery. Link the reserved phase to a durable attempt key. Record acceptance only using an authentic provider outcome; preserve the same idempotency key or reconcile uncertain attempts instead of retrying blindly. Neither the controller nor the current serialized fixture is an actual persistence guarantee.
- Replace or suppress the existing day-7/day-21 timers when enabled to prevent duplicate sequences; do not change the independent private order survey. Set a valid verified mailing address, approved sender/consent basis, and a tested no-login customer-wide opt-out. Prepare one fresh private product link per phase using the independently staged signed-link flow; never reuse day-7 links at day 14 or 28. Use approved neutral email drafts, no incentives.
- QA with synthetic invoices: simultaneous orders, missed acknowledgments, consent revocation, timing across daylight savings, refunds and duplicate delivery updates. Run a dry mode that never sends, then obtain scope approval before activation.

Run `node --test tests/review-sequence-policy.test.cjs` for the pure policy and transactional-contract fixtures.
