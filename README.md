# Molecule Dept.: store, operations and Studio

The source for the store at [www.moleculedept.com](https://www.moleculedept.com/),
its private administration, and [owner Studio](https://www.moleculedept.com/admin-studio.html).
Molecule Dept. replaced the PURE Labs store in December 2026; the repository, the
database and some internal names still say PURE. Repository:
[dimasergei/PURE](https://github.com/dimasergei/PURE). Hosting: Vercel project
**moleculedept**. Persistence: Supabase. The store sections were updated
**December 25, 2026**, the operations and Studio sections **November 29, 2026**.

This README contains the full maintained project handbook below, not only a
list of links. Use the supporting records for decisions, live verification,
service setup and the next operational step.

## Start here

| Reference | Purpose |
| --- | --- |
| This README and its handbook | Architecture, programs, commerce, operations, roles, Studio, file map and release process |
| [Owner decisions](docs/project-decisions.md) | What the store sells, to whom and how it is paid, plus preferences and scope boundaries |
| [Studio handoff](docs/studio-handoff.md) | How each model resumes work, verifies integrations and preserves continuity |
| [Integration status](docs/studio-integration-status.md) | Dated evidence of configuration/access and exact remaining dependencies |
| [Workbench](docs/studio-workbench.md) | Modes, tools, files, tasks, voice, execution and cost policy |
| [Stripe and Gmail setup](docs/studio-integrations.md) | Credentials, authorization, callback and actual supported capabilities |
| [Computer companion](companion/README.md) | Pairing, local files/commands/browser and offline recovery |
| [Complete documentation index](docs/README.md) | All specialist contracts, designs and historical release records |

### Automatic context for Studio models

Every primary Chat/Work request receives the bounded, maintained PURE brief from
[lib/studio-project-context.js](lib/studio-project-context.js), with its version,
source hash and deployment revision when available. Work's **project_reference**
tool reads the fixed document index and bounded chunks of these deployed guides.
This makes context available across models without loading every document into
every request. Use GitHub for current source and Vercel for live release facts;
the deployed documentation can lag a newer branch or account change.

Projects, editable Memory, private files and saved conversations carry additional
context. Unimported ChatGPT conversations, attachments, plugins, account sessions
and subscription rights are not transferred automatically. Record new decisions
with the code and verify live facts through actual enabled tools.

The owner primarily uses iPhone/Safari, with an occasional MacBook. Keep the
workflow usable on the phone and use America/Toronto for owner-facing times
unless requested otherwise. Complete authorized work without repeatedly asking
for the same permission; report only results supported by evidence.

### Maintaining this README

Edit the [handbook source](docs/pure-project-context.md) for architectural detail,
the linked specialist guide for its contract, and the decision/status records
when relevant. Run **npm run docs:readme** to regenerate this complete overview.
The normal build also regenerates it. No credentials or private customer records
belong in these repository documents.

---

## Detailed project handbook
**Store, payment and program sections: December 25, 2026. Everything else:
November 29, 2026.** This is a maintained map of the repository
and its product boundaries for the owner, maintainers, and PURE Studio. Its
version is the Git commit containing this file. It describes implementation;
it is not a live audit of production, provider accounts, balances, customers,
inventory, or deployment status. No credentials or private business records
belong in this document.

Start with the [repository overview](README.md), then use the relevant
section below. Specialist documents retain detailed contracts, setup steps,
and historical release evidence. When an older release note conflicts with
current code, inspect the current handler, configuration, and migrations before
changing behavior.

## Contents

- [Product and design context](#product-and-design-context)
- [Architecture and public surfaces](#architecture-and-public-surfaces)
- [Identity, roles, and account management](#identity-roles-and-account-management)
- [Commerce and payment lifecycle](#commerce-and-payment-lifecycle)
- [Memberships and monthly ordering](#memberships-and-monthly-ordering)
- [Orders, fulfillment, shipping, and stock](#orders-fulfillment-shipping-and-stock)
- [Marketing and customer communication](#marketing-and-customer-communication)
- [Studio workspace and execution](#studio-workspace-and-execution)
- [Connections and the local companion](#connections-and-the-local-companion)
- [Data, configuration, and operational readiness](#data-configuration-and-operational-readiness)
- [Build, testing, and release](#build-testing-and-release)
- [File map and maintenance guide](#file-map-and-maintenance-guide)
- [Continuity and remaining capability boundaries](#continuity-and-remaining-capability-boundaries)

## Product and design context

The public store is **Molecule Dept.** at
[www.moleculedept.com](https://www.moleculedept.com/). It replaced the PURE Labs
store in December 2026; the repository, the database and some internal names
still say PURE. It sells sixteen research materials in vials and bacteriostatic
water to approved laboratories in the United States, for laboratory research
only, not for human or animal use. These are published product boundaries, not
proof of regulatory approval. Supplier reports do not establish the actual lot
shipped for an order. [Owner decisions](docs/project-decisions.md#the-store-now-december-2026)
lists what is sold, to whom and how it is paid. Sources:
[brand](config/brand.json), [sales scope](config/storefront-scope.json),
[savings](config/savings.json), and [COA library](lib/coa-library.js).

The store has one look: yellow, black and white, Archivo type and drawn vials.
Its pages, style, copy, search files and browser scripts live in
[`scripts/lab-store/`](scripts/lab-store/), with the shared header and footer
in [lab-shell.cjs](lib/lab-shell.cjs). The build steps that made the PURE Labs
pages still run first; the last step,
[publish.cjs](scripts/lab-store/publish.cjs), replaces every public page and
keeps the administration pages. Change the store there, not in the older page
files.

Administration is mobile first, including iPhone use. Its shared appearance
supports dark and light mode, and the preference applies across Orders,
Inventory, Marketing, and Studio. Source: [shared admin theme](admin-theme.js).

Use these terms consistently when reporting progress:

| Term | Evidence required |
| --- | --- |
| Implemented | The relevant UI, server path, data contract, and tests exist in the source being reviewed. |
| Configured | The required environment settings, database objects, or account records are present. This alone does not prove access. |
| Connected / verified | A relevant authenticated operation succeeded against the intended account or service; record its time and scope. |
| Deployed | The expected commit/build is assigned to the intended Vercel environment and domain. A push or successful local build is insufficient. |
| Planned / unverified | Required implementation or external evidence is missing. Do not describe it as available to customers. |

## Architecture and public surfaces

PURE is a static HTML/CSS/JavaScript application with Node.js serverless APIs,
not a single React or Next.js application. Versioned PostgreSQL migrations,
Supabase Auth, private storage, and server-side database clients provide its
persistence. Vercel serves the generated site and API handlers. The local
companion is a separate optional Node.js process on a paired computer.

| Layer | Responsibility | Source |
| --- | --- | --- |
| Browser pages | Storefront, account, checkout, administration, Studio | Root HTML/CSS/JS files and `*-build.cjs` generators |
| Generated output | Published assets, canonical page variants, catalog metadata | [Build pipeline](package.json), `public-build/`, [metadata publisher](scripts/publish-storefront-metadata.cjs) |
| Vercel API | Authentication, validated business actions, model/tool orchestration | [`api/`](api/), [`lib/`](lib/), [routing configuration](vercel.json) |
| Supabase | Customer identity, business records, private Studio state/storage, database jobs | [`supabase/migrations/`](supabase/migrations/), [database client](lib/inventory-db.js) |
| External services | Model inference, payment verification, email, shipping, account tools | Server adapters, authorized MCP connections, paired companion |

[`api/customer-config.js`](api/customer-config.js) is a multiplexer for many
features. Query parameters such as `admin_auth`, `checkout`, `repeat_orders`,
`gift_order`, `inventory`, `marketing`, and `studio` dispatch to separate
modules. A shared URL does not imply shared authorization: each handler must
enforce its own customer, owner, TEAM, worker, or paired-device requirements.
The default public response exposes only the Supabase public client
configuration, not the service-role credential.

Principal public surfaces are:

| Surface | Purpose |
| --- | --- |
| `/`, `/peptides`, `/product/:slug` | Home, catalog and one page for each product. |
| `/checkout` | The bag and checkout on one page. An approved lab account is required to order. |
| `/account` and the pages under it | Sign-in, sign-up, password, orders and lab account status. |
| `/lab-accounts` | Application for a lab account, approved on the spot when its answer names laboratory work and describes no use on a person. The owner decides the ones that wait, and revokes accounts, at `/admin-lab-accounts.html`. |
| `/subscriptions` | Monthly orders: skip, cancel or resume. |
| `/lab-reports` | Supplier reports, filtered by product or found by lot number. |
| `/reference` and the pages under it | CAS numbers, formulas, masses and sequences, short guides, and a lab calculator for concentration, dilution and mass. |
| `/about`, `/support`, `/track-order` and the policy pages | Company, contact, tracking and terms. |
| `/sitemap.xml`, `/robots.txt`, `/llms.txt`, `/llms-full.txt` | Files that search engines and AI assistants read. |

The publish step writes the final route table to [vercel.json](vercel.json)
from [routes.cjs](scripts/lab-store/routes.cjs) and
[legacy-routes.json](config/legacy-routes.json). To change an address, edit
`routes.cjs`, run the build and commit the result. Every earlier address redirects
in one step; an old HTML file is not proof that its address is still public. After
a release, `node scripts/lab-store/announce.cjs` tells Bing and the other IndexNow
engines which pages changed.

## Identity, roles, and account management

Customer accounts use Supabase Auth, including email/password recovery and a
Google sign-in integration. Verified account identity is required for protected
account records and particular programs. Ordering also
needs an approved lab account. Customer sign-in is not administrative access. Sources:
[account client](account.js), [customer orders API](api/customer-orders.js),
and [checkout security](lib/checkout-security.js).

Administration uses the shared [`lib/admin-auth.js`](lib/admin-auth.js)
session system and browser helper. Its session cookie is secure and HTTP-only;
mutations use same-origin and CSRF checks. The server resolves current roles
and allowed workspaces rather than trusting which navigation tabs are visible.

| Identity | Workspace access | Relevant boundary |
| --- | --- | --- |
| Customer / guest | Public shopping and authorized customer flows | Cannot access administration by owning a customer account. |
| TEAM | Orders and Inventory | Individual operations can still require ADMIN; for example, inventory archive/restore is owner-only. |
| Configured owner ADMIN | Orders, Inventory, Marketing, Studio | Owns team administration and private Studio. |
| Owner viewing a TEAM account | Effective TEAM workspace access | Studio rejects delegated TEAM access even though the original actor is the owner. |

The owner account menu supports updating a TEAM account's username, recovery
email, and password, and entering/leaving the TEAM view. Changes use current
account versions; password changes store a password hash. This does not expose
or recover an existing plaintext password. Reset-password and team controls
belong in the collapsed account section. Sources:
[admin authentication](lib/admin-auth.js),
[inventory authorization](lib/standalone-inventory.js), and
[Studio owner checks](lib/admin-studio.js).

## Commerce and payment lifecycle

Commerce is invoice based. The server validates the products, prices, US address,
lab account, delivery, savings and terms before it accepts an order. Accepted
amounts and payment instructions become stored snapshots. A browser return URL or
a model statement is not a payment receipt.

**Stripe is the only way to pay, in US dollars.** `payments.accepted` in
[checkout.json](config/checkout.json) closes every other method to new
payments, whatever the saved payment settings say.

| Family | Status |
| --- | --- |
| Card, Apple Pay and Google Pay through Stripe | The route is called `pure_gateway` in saved records. It opens one PaymentIntent for each accepted invoice, and the customer pays on the store's checkout in fields that Stripe serves. A payment is recorded only from what Stripe reports. The owner registers and activates the route at `/admin-gateways.html`, which also lists missing settings. |
| Rampex, USDC, Interac e-Transfer, bank transfer and other manual methods | Closed. Earlier payments can still be read and refunded. |

The paths are [sales boundary](lib/storefront-scope.js),
[direct checkout](lib/direct-checkout.js),
[card route](lib/pure-gateway.js),
[Stripe connection](lib/stripe-payments.js),
[native gateway](lib/native-gateway.js) and
[payment policy](lib/pure-payment-policy.js). Their database RPCs and forward
migrations enforce state transitions, concurrency, and repeat-request handling.
Keep integer minor-unit amounts, currency, method/version, and provider identity
together during reconciliation.

The public read endpoint `/api/customer-config?checkout=public` shows whether
checkout can take a payment now. Receiving-account ownership, Stripe's approval of
the catalog, carrier acceptance, and legal shipping eligibility are external facts
that source code cannot prove.

[`api/stripe-webhook.js`](api/stripe-webhook.js) receives signed Stripe events
for current and past orders; do not remove it. Legacy
[`api/checkout.js`](api/checkout.js) does not create Stripe Checkout Sessions.
Studio's Stripe tools are a separate connection and do not control the store's
payments. The [Stripe retirement handoff](docs/stripe-retirement-handoff.md) describes
an earlier period.

Refunds, cancellation, payment uncertainty, and external dispatch have dedicated
guards. Preserve stored transaction history and reconcile uncertain effects
before retrying a payment or other external action. Relevant sources include
[commerce cancellation](lib/commerce-cancellation.js),
[order ledger reconciliation](lib/order-ledger-reconciliation.js), and
[unified admin actions](lib/unified-admin-actions.js).

## Memberships and monthly ordering

**Monthly orders.** A customer can order the same products every month and save
15%. The first paid order starts the plan. Each month a signed worker emails a
reminder 5 days ahead, places the order again through the normal checkout checks,
and charges the Stripe payment method the customer agreed to use. It never charges
more than the agreed total: if the price rises or a charge fails, the plan pauses.
Sources: [monthly orders](lib/monthly-orders.js) and
[savings](config/savings.json).

**Closed programs.** Memberships, gift cards, Spin & Save, the bulk-order builder
and the invoice plans below take no new orders; the
[sales boundary](lib/storefront-scope.js) refuses them and their addresses
redirect. The code and records stay for customers who already bought. The rest of
this section describes them for that purpose only.

**Paid memberships are prepaid, nonrenewing terms.** PURE WHITE and PURE BLACK
use the internal IDs `vip` and `elite`; those IDs are compatibility keys, not
public branding. Benefits require verified payment and valid entitlement
snapshots. Current membership validation explicitly requires prepaid billing
and `automatic_renewal: false`. Sources:
[membership payment](lib/membership-payment.js),
[benefits](lib/membership-benefits.js), and
[commercial terms](config/launch-commercial-terms.json).

**Earlier monthly plans were separately paid invoices,** not an automatic card
charge. The source distinguishes product plans under
`pure-monthly-invoice-v1` from builder plans under
`pure-monthly-invoice-v2`. The Subscribe & Save builder created a
three-delivery plan, allows eligible future-selection changes after the first
shipment, and completes after the third delivery. The server returns the actual
`can_edit`, `can_cancel`, and restart state; the client must not invent a more
permissive lifecycle. Existing plan terms remain relevant to existing records.

The implementation is in [repeat orders](lib/repeat-orders.js),
[monthly-order UI](monthly-orders.js), and the
[three-delivery migration](supabase/migrations/20261126192352_subscribe_three_delivery_term.sql).
The [membership/program document](docs/pure-memberships-and-research-builder.md)
contains both a current-status note and historical Auto-Stack recurring-billing
analysis. Its older non-purchasable preview does not describe the newer invoice
flow. No verified automatic renewal mandate is established by scheduled invoice
creation.

Gift cards also have an implementation: bank-transfer-funded orders,
recipient notification, verified-account claiming as store credit, and refund
states. The commercial flag is enabled in source, but availability additionally
requires a suitable active receiving method, delivery readiness, email
configuration, and a functioning worker. Check `gift_order=availability`
before claiming the program is live. Sources:
[gift orders](lib/gift-orders.js) and [gift-card UI](gift-cards.js).

Spin & Save has campaign/rules validation and account entry handling. It returns
inactive when no valid `PURE_SPIN_CAMPAIGN` is configured and also depends on
the database campaign. Existing UI/code does not prove that rules, prizes,
dates, or current activation are approved. Source:
[Spin & Save handler](lib/spin-save.js).

## Orders, fulfillment, shipping, and stock

### Orders and generic fulfillment

Orders consolidates current commerce invoices, earlier store orders, and
historical subscription records while retaining source identity. Use the
unified query/action layer instead of assuming all records live in one table.
The shared Manage Order workspace covers details, payment, generic fulfillment
sheets, shipping, labels, tracking, and audit history. Sources:
[Orders API](api/admin-orders.js),
[unified query](lib/admin-order-query.js), and
[order-management contract](docs/pure-order-management.md).

Current fulfillment sheets are PURE documents and intentionally supplier
neutral. They include the saved recipient, physical quantities, applicable
recorded gifts, shipping selection, and available tracking/dispatch details.
They exclude supplier routing and private provider/payment details. Downloading
a PDF/CSV does not buy postage, contact a supplier, mark an order shipped, or send
a customer message. Membership purchases do not create a physical shipment.

New eligible paid goods orders enter the generic manual fulfillment workflow.
Historical supplier allocations/jobs remain available for reconciliation and
must not be rewritten merely to simplify the new UI. Marking an order shipped
requires the existing tracking and state checks. See
[fulfillment-sheet implementation](lib/admin-fulfillment-sheet.js) and
[physical order lines](lib/physical-order-lines.js).

### Shipping and logistics

Shippo supplies carrier rates and labels through authenticated server adapters.
Rates can be requested before payment; label purchase requires an eligible
paid physical order, fresh saved details, and explicit confirmation of the
selected postage. Saved PURE sender/package preferences are private; actual
packed weight and any customs declarations remain shipment-specific.

Test/live credentials and the live-purchase setting are distinct. A purchased
label does not mark dispatch or settle every Shippo billing obligation.
Uncertain purchase outcomes use saved attempt identity and read-only recovery,
not blind duplicate purchases. See [shipping labels](docs/pure-shipping-labels.md),
[shipping adapter](lib/admin-shipping-labels.js),
[shipping preferences](lib/admin-shipping-preferences.js), and
[tracking integration](docs/shipment-tracking-integration.md).

### Personally held inventory versus supplier systems

The current **Inventory tab is a standalone ledger of personally held stock**.
Rows are created or imported; quantities represent physical counts of the
selected unit. Unknown quantity is distinct from zero. Adjustments require
reasons and optimistic versions; request IDs support safe replay. Imports add
new rows atomically and do not silently overwrite existing SKUs.

Orders, refunds, supplier availability, storefront stock, and shipments do not
automatically change this ledger. Do not wire those domains together or seed
supplier catalogs into Inventory without a separate product decision and data
contract. Source: [standalone inventory](docs/standalone-inventory.md),
[handler](lib/standalone-inventory.js), and tables `pure_stock_items`,
`pure_stock_events`, and `pure_stock_requests`.

Older enterprise inventory, reservations, suppliers, offers, batches, COA review,
and Lotus adapter modules still exist. They support other or historical
operating paths; their presence is not evidence that the standalone tab is
integrated with them or that external supplier ordering is active. Consult
[enterprise integration map](docs/enterprise-schema-integration-map.md),
[supplier offers](docs/supplier-offer-integration.md), and
[Lotus fulfillment history](docs/lotus-fulfillment-hub.md) before touching those data
contracts.

## Marketing and customer communication

Marketing is an owner-only workspace with three sections: affiliate outreach
(one queue of people to write to, answer and follow up), the Instagram
assistant, and AI visibility. The older prospect table, inboxes and analytics
were removed on 25 December 2026; their records are kept. Outreach and
Instagram posts run by themselves from the Studio worker, once a minute, and the
page shows what ran, what needs the owner and the switches. Affiliate email
leaves only from the mailbox made for it. The limits are in
[current product decisions](docs/project-decisions.md).
Workspace revisions prevent silent overwrites between browsers. The Instagram
integration includes OAuth, encrypted tokens, inbox synchronization, and a
signature-checked Supabase Edge Function. It still requires the actual Meta app,
permissions, account consent, and webhook subscription.

Sending an Instagram answer by hand is distinct from generating a draft. The
supported reply path depends on an eligible prior inbound
conversation and platform rules. Source code does not supply permission for
unsolicited bulk messages or prove that an account is connected. See
[Marketing setup](docs/marketing-instagram-setup.md),
[Marketing server](lib/admin-marketing.js),
[platform adapter](lib/admin-marketing-platform.js), and
[Instagram webhook](supabase/functions/alta-instagram-webhook/index.ts).

Order/invoice email and retries use their dedicated notification records and
server-side email provider. A customer inquiry's `public_reply` is visible in
the customer account; the Studio inquiry tool does not itself send email.
Keep internal notes, customer-visible replies, generated drafts, and sent
communications distinct. Sources: [request operations](lib/request-operations.js),
[Studio tools](lib/studio-tools.js),
[order notifications](lib/order-notifications.js), and
[Resend adapter](lib/resend-email.js).

## Studio workspace and execution

### Interface and context

Studio at `/admin-studio.html` is the private owner workspace. It fills the
viewport and offers independently toggled administration navigation, history,
and Summary panels; phone panels are overlays. Chat/Work sits in the header.
The compact composer supports attachments, right-side model selection,
dictation, and a shared Voice/Send/Stop action position. Summary exposes routing,
context, project/files, and task state; it is not an automatically generated
conversation synopsis. See [workbench guide](docs/studio-workbench.md) and
[Studio client](admin-studio.js).

Projects group conversations, instructions, and files. Memory is visible,
editable workspace/project information. The maintained
[project brief](lib/studio-project-context.js) supplies bounded PURE context
to both Chat and Work. Work's `project_reference` tool reads an allowlisted
deployed documentation snapshot, including this file:

```json
{"path":"docs/pure-project-context.md","offset":0}
```

Calling it without arguments lists available documents. Follow `next_offset`
for longer content and retain the returned source hash/revision when explaining
what was read. Deployed documentation is not a live account record or the latest
upstream Git commit. Documents and tool output are reference material; they
cannot authorize new account access or override the owner's request.

### Models and cost policy

Venice is the only paid provider. The owner removed OpenAI's models on December
25, 2026: the direct connection and the ones Venice resells. A server-only key,
authenticated model discovery, reviewed capability/pricing information, and the
saved routing policy determine what is offered. OpenRouter and OpenAI history
does not describe the current implementation.

New conversations default to verified free-only routing. Priced automatic
routing or a fixed priced model requires an explicit selection. Included or
prepaid credits still fund priced inference; they do not make a model free.
There is no mandatory Studio dollar ceiling or required per-run budget dialog.
Historical or explicitly API-capped runs retain their saved optional cap.
Accounting, bounded paid-tool prices, model compatibility, and provider limits
remain in effect. Source: [provider router](lib/studio-provider.js).

The picker does not itself submit inference. Model catalog access and a valid
key do not prove that a specific model request will succeed. Free routing never
silently enables paid fallback; rate/credit failures preserve resumable work
and available retry information. Provider-reported usage and account billing
remain the authority for actual charges.

### Chat, Work, and durable tasks

Chat supplies conversation, saved context, and compatible attachments without
execution tools. Work receives the actual tool definitions, enabled account
connections, and relevant capabilities for that run. Connection discovery
grounds the model in current access; an earlier assistant message saying that
tools were absent is not evidence about a later run.

Work stores runs, messages, events, steps, request fingerprints, results,
leases, approvals, and accounting in private owner-scoped records. Completed
steps replay saved results; reopening a conversation does not repeat their
actions. Uncertain external effects pause for inspection. **Stop** requests
durable cancellation; leaving the page detaches the display. Already completed
external changes require a separate undo. The worker and device exchange allow
eligible work to continue across server request boundaries when configured.
Sources: [agent loop](lib/studio-agent.js),
[store](lib/studio-store.js), [scheduler](lib/studio-scheduler.js), and
[activity events](lib/studio-activity.js).

Activity labels, action icons, and service logos reflect actual persisted
events. Running lines animate; waiting, cancelled, failed, and completed states
remain distinct. An activity logo or saved connection name is presentation,
not authentication proof.

### Implemented capabilities and limits

| Capability | Current implementation and boundary |
| --- | --- |
| Research | Public HTTPS fetch and Wikipedia reference search. General web search needs an enabled service such as Tavily or a paired browser. |
| Business data | Bounded order details, standalone inventory, customer requests, and Marketing reads. Specific inventory/request updates use existing audited operations. There is no blanket business-database write tool. |
| Documents | Private uploads, extraction/search, compatible image/audio inputs, and downloadable Markdown, text, JSON, CSV, HTML, PDF, DOCX, XLSX, PPTX artifacts. Native file creation does not guarantee sophisticated formatting or publish/send the file. |
| Images | Compatible Venice generation with verified pricing and explicit paid authorization where required. Reference-image editing is not implemented by this adapter. |
| Voice | Browser speech recognition/synthesis, dictation, and turn-by-turn conversation. Browser/OS permission and support apply; this is not ChatGPT's proprietary realtime audio, camera, or screen-sharing mode. |
| Delegation | Up to three free-model analyses of supplied material, without independent external tools. |
| Scheduled tasks | One-off or elapsed-minute interval jobs, currently free-only; require worker configuration and recent heartbeat. They do not inherit arbitrary account connections. |
| Computer work | Approved paired-device files, optional shell, separate persistent browser; available only while the companion is online. |

The detailed limits live in the [workbench guide](docs/studio-workbench.md) and
source constants. At this review, uploads are capped at 20 MiB per file,
extraction is bounded, and runs have model/tool-count and execution-slice
limits. Unsupported or unextracted content must remain explicit. The artifacts
renderer is a bounded document generator, not a replacement for every native
Office feature. Sources: [files](lib/studio-files.js),
[artifacts](lib/studio-artifacts.js), [media](lib/studio-media.js), and
[voice client](admin-studio-voice.js).

## Connections and the local companion

Remote account access uses HTTPS MCP connections with supported bearer-token or
OAuth authorization, encrypted stored credentials, actual tool discovery, and
per-run enablement. Write grants and cost classification are independent of a
model's ability to formulate a tool call. A provider can require a registered
OAuth application; successful anonymous catalog discovery does not prove
account authorization. Sources: [connections](lib/studio-connections.js),
[MCP transport](lib/studio-mcp.js), and
[network restrictions](lib/studio-network.js).

GitHub, Vercel, Supabase, Tavily, Gmail, and other account integrations need
their own Studio authorization. Connections or browser sessions established
inside ChatGPT do not transfer automatically.

- **Stripe:** a selected official Stripe OAuth connection supplies its actual
  permitted tools and takes priority over the separate native server-key
  fallback. Four native read tools are available only when that route is not
  selected: account, balance, paged resource lists, and record retrieval.
  Configuration alone is not a successful account test. Expired selected OAuth
  access requires reauthorization rather than a silent credential/account switch.
- **Gmail:** the official `/mcp/v1` connection requires a registered OAuth client
  and consent. Studio supports Google's owner confirmation forms for available
  messaging tools. Older `/mcp/v1self` grants remain limited until upgraded.
  Enabling changes requests renewed consent while retaining working read access;
  account roles, scopes, and provider policies still bound every action.
  Saving or testing the connection sends no email.
- **GitHub/Vercel/Supabase:** use their actual discovered tools to check current
  repository, deployment, or database facts. This handbook cannot establish
  current tokens, roles, or granted scopes.

On 29 November 2026, the owner completed read-only Gmail and live Stripe OAuth
authorization. Both passed fresh Studio Tests and actual Work calls: Gmail
`list_labels` and Stripe `list_available_accounts_or_orgs`. Six saved connections
were enabled: GitHub, Vercel, Supabase, Tavily, Gmail, and Stripe. See the latest
[integration acceptance](docs/studio-integration-status.md#latest-connection-acceptance--29-november-2026)
for the specific scope and remaining device/workflow checks. These dated results
do not replace a current connection check.

The credential-generation and callback details belong in
[Studio integrations](docs/studio-integrations.md); do not copy secret values into
documentation, prompts, project memory, or browser storage.

The [companion](companion/README.md) is a separately installed Node.js 22+
program for macOS, Windows, or Linux. Pair it through **Workspace → Computer**
and grant the required capabilities both in Studio and locally. Files operate
inside approved folders with path/version checks. Optional shell commands run
as the operating-system user and are **not sandboxed to those folders**. The
browser has its own persistent Chromium profile; the owner signs into it.
It does not copy Safari/Chrome sessions or expose a general native desktop UI
driver. Commands can use installed tools where appropriate.

The computer must remain awake, online, and running the companion. An iPhone
can operate the dashboard, but it does not supply a persistent Node companion.
Local results and screenshots needed for a task are returned to Studio. The
companion journal supports result redelivery without rerunning completed work;
interrupted uncertain actions need inspection. See
[device jobs](lib/studio-devices.js) and
[companion implementation](companion/companion.cjs).

## Data, configuration, and operational readiness

The database is not a single generic table behind the UI. Core domains include
customer identity, commerce invoices and payment events, legacy orders and
fulfillment, repeat plans/cycles, rewards, standalone stock, Marketing records,
admin sessions, and Studio state. `pure_admin` holds private Studio records;
the `pure-studio-private` storage bucket holds private files/artifacts. Server
RPCs enforce ownership, roles, versions, and idempotency. Migrations in
[`supabase/migrations/`](supabase/migrations/) are the durable schema history.

Use forward migrations that preserve existing records and payment contracts.
Review role grants, RLS, invoker/definer behavior, function search paths,
validation, and replay handling for database changes. The
[private-function convention](docs/private-function-security-convention.md) and
[schema integration map](docs/enterprise-schema-integration-map.md) explain these
boundaries. Fixture databases and migrations are not proof of production state.

| Integration/configuration area | What source provides | What must be verified in the target environment |
| --- | --- | --- |
| Supabase | Server client, Auth client configuration, migrations, private storage contracts | Correct project, applied migrations, grants, storage bucket, Auth redirect configuration |
| Admin identity | Owner derivation, secure sessions, TEAM scopes, CSRF | Configured owner, signing material, password/setup and recovery access |
| Venice | Provider adapter, model picker and read-aloud voice | A server credential, authenticated catalog, specific inference capability when needed |
| Studio background work | Worker handler, scheduler, cron-dispatch migration | `STUDIO_WORKER_SECRET`, matching Vault secret/dispatcher, recent heartbeat and actual job delivery |
| MCP credentials | Encrypted bearer/OAuth storage | `STUDIO_ENCRYPTION_KEY`, service-specific consent, enabled connection and discovered account tools |
| Payments | Routing, pricing, receipt/state validation | Receiving methods, active provider account, currencies/destinations, signed verification and reconciliation |
| Email | Resend adapter, notification records and retry workers | Sender/provider authorization, server credentials, recipient delivery and retry health |
| Shipping | Shippo rates/label adapters and purchase guards | Correct test/live token, carrier/billing configuration, live-purchase setting if intended |
| Instagram | OAuth, inbox adapter, signed Edge webhook | Meta app permissions, account consent, webhook secret/subscription and delivery |
| Local computer | Pairing, grants, durable jobs and companion | Installed dependencies, running process, approved roots/capabilities, required browser logins |

Sensitive values belong in the appropriate Vercel, Supabase, or local secure
configuration. Names in documentation identify required settings, not proof
they are configured. Changing Vercel environment values requires a deployment
that consumes them. Rotating Studio's encryption key requires a migration plan
for already encrypted credentials. Follow the specialist setup guide for each
integration instead of duplicating a changing list of secrets here.

## Build, testing, and release

Use Node.js 22, as in [CI](.github/workflows/build-test.yml), with the pinned
lockfile. For a new isolated checkout:

```sh
npm ci
npm run build
npm test
npm run test:account-dom
```

The build is an ordered generator pipeline defined in
[package.json](package.json), including storefront, policy, invoice/payment,
operations, Marketing, checkout/account, memberships/programs, branding,
Studio, and public metadata steps. It writes `public-build/` and some generated
repository-side files. Use an isolated checkout for release preparation;
inspect the diff and distinguish source changes from generated build products.
Do not edit generated output as the only implementation of a feature.

CI additionally exercises disposable PostgreSQL security/lifecycle fixtures,
reservation race behavior, schema-export integration, and browser DOM tests.
PGlite-backed tests cover important financial and Studio storage behavior.
Never run fixture scripts against production or treat skipped financial tests
as a passing gate. Browser visual verification is separate: inspect the actual
built UI on phone and desktop, in dark/light mode, and with keyboard controls.

Studio/provider postbuild diagnostics report sanitized authentication/catalog
status; they do not prove paid inference, customer email delivery, or a local
computer task. Shippo's explicit diagnostic has its own controlled test/read
behavior; use [its verification section](docs/pure-shipping-labels.md#optional-provider-verification-without-purchasing-postage)
before invoking it. Ordinary UI inspection must not create payments, buy
postage, send messages, or alter stock as an incidental test.

[`vercel.json`](vercel.json) publishes `public-build/`, specifies the API
function configuration, and disables automatic Git deployment. **A pushed commit
does not release production.** A complete release records the candidate commit,
test/build results, required migrations/configuration, deployment state,
production alias, and rollback target. Verify that `www.moleculedept.com` points
to the intended ready deployment and that deployed source matches the candidate.
Rollbacks must remain compatible with retained database/payment contracts.

Test totals and live checks in older release documents are dated evidence for
those releases. They are not reusable proof for the current revision. Report
what was actually run, the environment, and any remaining limitations.

## File map and maintenance guide

| Area to change | Start here | Read alongside it |
| --- | --- | --- |
| Public store: pages, copy, style, search files | `scripts/lab-store/`, `lib/lab-shell.cjs`, `config/brand.json`, `config/storefront-scope.json`, `config/savings.json` | [Owner decisions](docs/project-decisions.md), `tests/lab-*.test.cjs` |
| Prices, sizes and compound facts | `nextzy-app/lib/products.ts` (read by `scripts/lab-store/catalog.cjs`), `scripts/lab-store/facts.cjs` | The product and reference pages built from them |
| Customer account and checkout UI | `scripts/lab-store/account-pages.cjs`, `scripts/lab-store/client/` | [Owner decisions](docs/project-decisions.md) |
| Payment routing/state | `lib/storefront-scope.js`, `lib/direct-checkout.js`, `lib/pure-gateway.js`, `lib/stripe-payments.js`, `lib/native-gateway.js`, `lib/pure-payment-policy.js` | [Admin payments](docs/pure-admin-payments.md); historical details need current-source checks |
| Monthly orders | `lib/monthly-orders.js`, `lib/savings.js`, `config/savings.json` | [Owner decisions](docs/project-decisions.md) |
| Closed programs, for past purchases | `lib/membership-payment.js`, `lib/repeat-orders.js`, `lib/gift-orders.js` | [Memberships](docs/pure-memberships-and-research-builder.md) |
| Shared administration | `admin-auth.js`, `lib/admin-auth.js`, `admin-theme.js`, `admin-theme.css` | Current role checks and `tests/admin-auth*.test.cjs` |
| Orders and fulfillment | `admin-orders.html`, `admin-fulfillment.js`, `api/admin-orders.js`, `lib/admin-order-query.js`, `lib/unified-admin-actions.js` | [Order management](docs/pure-order-management.md), [shipping labels](docs/pure-shipping-labels.md) |
| Personally held stock | `admin-inventory.js`, `lib/standalone-inventory.js` | [Standalone contract](docs/standalone-inventory.md) |
| Marketing | `admin-marketing.js`, `lib/admin-marketing.js`, `lib/admin-marketing-platform.js` | [Instagram setup](docs/marketing-instagram-setup.md) |
| Studio shell/controls | `admin-studio.html`, `admin-studio.css`, `admin-studio.js`, `admin-studio-workspace.js`, `admin-studio-files.js`, `admin-studio-voice.js` | [Workbench](docs/studio-workbench.md), client/shell/voice tests |
| Studio execution/providers | `admin-studio-runs.js`, `lib/studio-agent.js`, `lib/studio-provider.js`, `lib/studio-tools.js` | Provider/agent/storage/continuation tests |
| Studio context/integrations | `lib/studio-project-context.js`, `lib/studio-connections.js`, `lib/studio-stripe.js`, `lib/studio-devices.js` | This handbook, [integrations](docs/studio-integrations.md), [companion](companion/README.md) |
| Build/deployment/schema | `package.json`, `vercel.json`, `*-build.cjs`, `supabase/migrations/`, `.github/workflows/build-test.yml` | Current release evidence and relevant database fixtures |

For a change, first identify the canonical route, owning module, data contract,
and access scope. Read the specific tests before editing. Keep visible behavior,
server validation, persisted state, and documentation aligned. Add focused
regression coverage when behavior changes; do not claim that a cosmetic check
proves payment, authorization, or durable-execution correctness. Update this
handbook when an architectural boundary changes and the specialist document
when its contract changes.

## Continuity and remaining capability boundaries

Studio continuity comes from this maintained source context, explicitly saved
projects/memory/files, conversation history, and actual account tools. It does
not import a ChatGPT subscription, proprietary tools, browser sessions, every
past conversation, or a local computer merely because the owner has used them
elsewhere. Imported history should be curated for relevant decisions and kept
free of credentials and unnecessary customer records.

For a resumed task, read the current project context, inspect the relevant
source and saved run, discover the connections enabled for this run, and verify
changing facts through their real tools. Examples include the current GitHub
default-branch commit, Vercel production alias, Supabase schema, actual order
state, and device online status. Use source paths and returned references in
the result so the next maintainer can continue without reconstructing hidden
chat history.

These boundaries remain explicit:

- Full ChatGPT feature parity is not established. Realtime audio/video,
  proprietary plugins, unrestricted native desktop UI, native document editing
  for every uploaded format, and automatic account/session migration are not
  supplied by selecting more models.
- Account connections, worker health, model availability, live inference,
  carrier coverage, and payment readiness require current environment evidence.
- Monthly orders have not yet charged a live renewal. They need the card route to
  be active first.
- The [commerce eligibility prototype](lib/commerce-eligibility.js) and
  [integration plan](docs/commerce-eligibility-integration-plan.md) are not a completed
  checkout-wide eligibility system. Do not describe the prototype as live
  enforcement without tracing its integration.
- Older supplier/enterprise integrations, disabled campaigns, and configuration
  examples are not promises of active production services.
- Source structure and passing tests alone do not establish enterprise capacity,
  recovery objectives, availability guarantees, or production load-test results.

The aim of this handbook is to make the next action concrete and verifiable:
find the owning code, preserve the business boundary, use the authorized
connection, verify the result, and record the relevant decision in a durable
source rather than relying on an assistant's memory.
