# PURE Studio operational handoff

**Maintained baseline: November 29, 2026.** The owner intends to continue PURE's
ongoing operations in Studio after the current ChatGPT subscription ends. This
handoff is a maintained project record and working tool environment, not a claim
that selecting a model transfers another application's features or accounts.

Read the [complete README](../README.md), [decisions](project-decisions.md),
[handbook](pure-project-context.md), and [integration register](studio-integration-status.md).
Use the actual current owner request to decide what to do next.

## December 1 mobile and browser candidate

The 1.0.6 (7) candidate adds the centered persistent voice orb and main X,
compact model/reasoning controls, and an owner-scoped cloud browser with in-app
takeover and return. See [the cloud browser contract](studio-cloud-browser.md)
for current behavior, setup, limits and release acceptance. Browserbase was not
configured during implementation; source and mock tests do not establish live
cloud browsing. Verify the deployed commit, TestFlight build and provider setup
before reporting availability. The earlier baseline sections below remain dated
records and do not override the owner's selected paid model defaults.

## How a new Studio model gets oriented

Every primary model request receives the maintained brief from
`lib/studio-project-context.js`: repository/domain, architecture, role and stock
boundaries, routing policy, phone-first workflow and continuity limits. Its
source/version/hash identifies which brief was supplied. A model change does
not require the owner to paste it again.

In **Work**, call `project_reference` with `{}` for the document index. Read a
path using `{ "path": "README.md", "offset": 0 }`, then each returned
`next_offset` when more detail is needed. Responses identify the deployed
revision when available, file hash, total size and source-material status.
Missing references report unavailable; that is not evidence a feature is absent.

Do not read every page for every short task. Start with the brief and current
conversation, then the relevant contract. Use live GitHub tools for current
source files and changes after deployment. Check live facts when they matter.

**Chat has no execution tools.** It can explain/draft from the brief and supplied
context. Use Work for retrieval or actions. Do not repeat an old assistant's
claim that tools are unavailable when the current run supplies them.

## First useful Work check

When asked to verify the working environment, return actual values with a time:

1. `list_connections`: see connections enabled for this run.
2. `find_connection_tools`: discover relevant names and argument schemas.
3. `call_connection_tool`: use the discovered schema rather than guessing.
4. GitHub: read the default branch/latest commit of `dimasergei/PURE`.
5. Vercel: inspect project `moleculedept` and production for `www.moleculedept.com`; compare
   its source commit with GitHub.
6. Supabase: run read-only `SELECT 1 AS studio_connection_ok;` on PURE. Inspect
   the actual schema before writing SQL for a later task.
7. Tavily: perform a relevant basic read query when search is needed and return
   its actual sources.
8. `list_computers`: check online state and grants before a local task.
9. `list_scheduled_tasks`: check worker health before scheduling.

This sequence does not create an order, send a message, buy postage, charge a
customer, change stock or enable a connection. Account authentication and a
successful external business effect are separate results.

## Continuing business work

| Task | Context and checks |
| --- | --- |
| Order/fulfillment | Read current ID, source/type, payment and fulfillment state; consult order/label guides. Not every order is a Stripe record. |
| Stock | Use the held-stock contract, current item/version and requested reason. Supplier and checkout stock are separate. |
| Suppliers/logistics | Use actual quotes/current sources; label dates, currency, assumptions and unverified availability. Old costing is not a supplier commitment. |
| Payments | Read current provider/receipt state; separate historical Stripe from checkout. Inspect uncertain effects before retrying. |
| Marketing | Distinguish notes, drafts, follow-ups and sent messages. Instagram/Gmail have their own grants and tool limits. |
| Code | Read current source/tests, relevant handbook section and recent commits. Preserve unrelated work; verify candidate and deployed SHA. |
| Local work | Confirm the machine is online with grants and the companion browser is signed into the required account. |
| Documents | Use actual source files; create a private artifact and return its download reference. Creating is not publishing or sending. |

Use existing owner authorization without repeatedly asking for the same approved
reversible action. When a credential, consent, device or material fact blocks
work, finish what is possible and explain the exact remaining step. Do not
invent access or silently change routing to make a task run.

## Preserve context after meaningful changes

- **Repository:** architecture, contracts, operations, decisions and verification.
  Update the handbook/specialist guide with code and run `npm run docs:readme`.
- **Project:** instructions, deliverables and files for a body of work; retain the
  selected project when adding project context.
- **Visible Memory:** concise stable preferences/decisions with scope/date, not
  entire tool transcripts treated as permanent facts.
- **Conversation/run:** current task details, actual results, progress and
  uncertainty; resume saved work without repeating completed effects.
- **Private files:** original quotes, workbooks and correspondence needed by the
  task. Repository docs should not publish private commercial data or credentials.

Use this compact record:

```text
Date and scope:
Owner request / decision:
Implementation and source paths:
Verification and result:
Remaining dependency or uncertainty:
Next action and references:
```

Models do not share unlimited hidden memory. Earlier ChatGPT files/history not
imported into Studio remain unavailable. The decisions document captures the
relevant recovered requests and reconciles them with current source.

## Transition acceptance record

Use the dated integration register. Do not report partial checks as full passes.

| Area | Acceptance evidence |
| --- | --- |
| Context | New Chat/Work receives the brief; Work reads hashed README/handbook chunks. |
| Models | Authentication/catalog succeeds and a real owner task receives a reply on its selected route. Free-only never silently becomes paid. |
| GitHub/Vercel/Supabase | Intended repo/deployment/project reads, exact production SHA and successful DB probe. |
| Search | Real Tavily results with usable sources, not just a saved label. |
| Stripe | The selected official OAuth connection passes Test and an actual authorized account read; use the native key fallback only when deliberately selected instead. Financial mutations have separate verification. |
| Gmail | Client/callback/consent completed; Test shows actual supported tools. `/mcp/v1` supports owner confirmation for available messaging tools; an older `/mcp/v1self` grant remains limited until renewed consent completes. |
| Files | A private synthetic file uploads, extracts/retrieves and downloads correctly. |
| Voice | Owner's Safari/device permission, recognition, editable transcript, spoken reply and Stop verified. |
| Computer | Companion online, roots/grants correct, independent browser session and harmless read complete. Recovery avoids duplicate effects. |
| Background | Fresh worker heartbeat and a requested schedule actually completes using its saved model routing, provider scope, and optional per-run budget. |
| UI/access | Phone/desktop, themes, menus and ADMIN/TEAM boundaries verified. |
| Release | Candidate CI passes; explicit deployment READY on production; live changed assets/behavior checked. |
| Business outcomes | Settlement, delivery, messaging, fulfillment and load/availability verified separately where needed and authorized. |

Fixture tests establish implementation behavior; provider metadata establishes
authentication/catalog access. Neither replaces the owner's real end-to-end
workflow. Do not send incidental email, transact or change stock to test layout.

## Dependencies requiring attention

The initial November 29 audit's missing Gmail grant and offline Mac were
superseded later that day: Gmail and Stripe OAuth passed real Studio Work reads,
and the Mac reported online with files/shell/browser grants. See the latest
[integration acceptance](studio-integration-status.md#latest-connection-acceptance--29-november-2026)
for exact evidence. The local companion still needs a harmless operation for
device acceptance, and actual iPhone voice/file behavior remains a device check.
Use [connection recovery](studio-integrations.md) and
[companion recovery](../companion/README.md) when a live check requires them.
Cloud Work remains usable from the phone while the Mac is unavailable.

Scheduled runs preserve the routing, provider scope, and optional per-run budget
selected when saved. Tasks created during Work inherit that run's routing; existing
free-only schedules remain free until their routing is explicitly changed.
Delegated analyses still require compatible free capacity. Browser speech is
turn-based, not proprietary realtime audio/video. Text-to-image does not support
reference editing. Monthly invoices are not automatic recurring charges. Keep
these boundaries clear and resolve the specific needed workflow rather than
claiming identical features from a larger model catalog.

## New-conversation entry point

The owner can start a new Work conversation without re-explaining PURE:

> Continue the PURE project. Read the maintained project brief and use
> project_reference for the handoff, decisions and relevant handbook sections.
> Inspect the connections enabled for this run and verify current repository,
> production and account facts where needed. Preserve the product, role,
> inventory and routing boundaries. Complete my task, verify its result, and
> save new durable decisions so the next conversation can continue.

This is an optional entry point. The bounded brief is supplied automatically.
