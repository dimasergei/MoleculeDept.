# PURE Studio integration status and owner handoff

**Audit date:** 29 November 2026. The initial metadata audit ran between approximately **12:01 and 12:05 UTC**. Later owner-authorized connection setup and live Work acceptance are recorded immediately below and supersede the earlier Gmail, Stripe, companion, and model-readiness entries. These are dated observations, not a continuous health check. Final source, deployment and provider-check evidence is recorded in [release PR #144](https://github.com/dimasergei/PURE/pull/144); consult that record and the current production tools for release status.

## December 1 mobile and browser candidate

The 1.0.6 (7) candidate adds the centered persistent voice orb and main X,
compact model/reasoning controls, and an owner-scoped cloud browser with in-app
takeover and return. See [the cloud browser contract](studio-cloud-browser.md)
for current behavior, setup, limits and release acceptance. Browserbase was not
configured during implementation; source and mock tests do not establish live
cloud browsing. Verify the deployed commit, TestFlight build and provider setup
before reporting availability. The earlier baseline sections below remain dated
records and do not override the owner's selected paid model defaults.

## Latest connection acceptance — 29 November 2026

The owner approved Google client creation and read-only Gmail/Stripe authorization. Google's personal-mode **PURE Studio Gmail** web client uses the exact PURE callback documented in [Studio integrations](studio-integrations.md). Its generated credentials were transferred directly into Studio's encrypted connection configuration; no credential values are included in source, documentation, project memory, or this evidence record.

| Integration | Latest observed acceptance |
| --- | --- |
| Gmail | Official `gmailmcp.googleapis.com/mcp/v1self` OAuth connection saved, consent completed, fresh Test passed, and enabled for Work. The provider advertised 25 tools; Studio filters execution according to the read-only grant. A real Venice Work run executed `list_labels` successfully. No message subjects/bodies were read and no mail was sent. |
| Stripe | Official `https://mcp.stripe.com/` OAuth connection authorized for the intended live account with **Read** permissions, fresh Test passed, and enabled for Work. The provider advertised 11 tools. A real Venice Work run executed `list_available_accounts_or_orgs` successfully and returned the intended live account identity. No balance, customer list, transaction, payment or refund operation was needed. |
| Legacy Stripe server key | The native account probe rejected the configured key or its read permissions. The working route is the separately authorized official Stripe OAuth connection. The key was not replaced and no checkout setting changed. Current source prefers the selected official OAuth connection, suppresses the duplicate native fallback, and requires reauthorization if the selected connection becomes unavailable rather than switching account credentials silently. |
| GitHub / Vercel / Supabase / Tavily | All four passed fresh Test actions inside the signed-in production Studio after the initial audit, using Studio's own saved credentials. They remain enabled alongside Gmail and Stripe. |
| Venice and project context | Real Work inference completed using automatically selected Mistral Small 3.2 24B Instruct. `project_reference` retrieved the deployed handoff document and its SHA256 matched the source file. Additional Work calls performed the actual Gmail and Stripe reads above. These small acceptance runs used the owner's selected Venice credits. |
| OpenAI | Catalog/access diagnostics connected and listed seven models; direct OpenAI inference was not exercised. |
| Mac companion | Fresh metadata at **12:24:41 UTC** showed the paired Mac online with files, shell and browser grants, with a heartbeat four seconds earlier. This supersedes the initial offline snapshot. A local command/file/browser operation was not executed during these connection checks. |

Live testing also exposed two client/runtime reliability issues: an indefinitely pending preparation request could leave the composer on **Saving…**, and literal phrase matching could miss existing tools for queries such as “read label.” The repair bounds preparation requests, preserves unsent drafts, reconciles uncertain preference saves, and ranks real tool-name/description matches without inventing capabilities. The release record identifies the deployed revision and tests for these repairs.

Those tested Gmail `/mcp/v1self` and Stripe Read grants do not authorize account mutations; the limited Gmail endpoint omits send/reply/forward. Current source adds an explicit upgrade to Gmail `/mcp/v1`, Google's request-bound owner confirmation forms, and renewed Stripe authorization for Read + write. Existing grants remain active until replacement consent succeeds. This implementation record does not claim that production reauthorization has happened; check the connection and provider consent before claiming write access. Stripe's official OAuth documentation currently describes a maximum 14-day session from initial authorization; reconnect when Stripe requests it. See [Stripe MCP authentication](https://docs.stripe.com/mcp) and [Google confirmations](https://developers.google.com/workspace/guides/mcp-elicitation). Provider tool counts are catalog snapshots, not a promise that every advertised tool is enabled by the current grant.

## Original metadata audit

**Initial scope:** Read-only account, deployment, database, configuration-name, connection, worker, and device metadata. No secret values were inspected, decrypted, or saved during the initial audit; no customer records were exported; no payments, emails, inventory changes, model inference, image generation, or local computer commands were executed for that initial snapshot. A saved connection's previous successful test is recorded separately from a fresh check through that connection.

### What the initial audit verified

- The GitHub account connection can read repository metadata for `dimasergei/PURE`, whose default branch is `main`. A fresh `git ls-remote` resolved `main` to `3ad6c567152f130b20facfaa845b3de4050640f3` at audit time.
- Vercel project `pure` has a **READY production deployment** at that same commit, with `getpurelabs.com` among its aliases. This was the existing production release, **not verification of the forthcoming handoff release**.
- Supabase project `PURE` (`mqtitxfsdphqbsxhwdma`) reports **ACTIVE_HEALTHY**. A fresh read-only `SELECT 1` returned `studio_connection_ok = 1`.
- Studio has four saved, enabled connections: GitHub, Vercel, Supabase, and Tavily. All four store `connected` state and a nonzero discovered tool count. Their Studio tests occurred earlier that morning; no fresh Studio OAuth renewal or connector tool invocation was performed during this metadata audit.
- There is **no saved Gmail connection**. Production configuration contains the Stripe server-key name; that proves configuration presence, not successful authentication or a working payment workflow.
- The private file bucket exists with a **20 MiB file-size limit**. The worker's minute cron is active and its heartbeat is current. There are **zero saved schedules**.
- One Mac companion is paired, but it was **offline** at audit time. Phone-based cloud Work does not depend on this Mac; local files, commands, and its browser do.

## How to read these statuses

| Status | Meaning |
| --- | --- |
| Implemented | The current source includes the integration or feature. This alone does not prove deployment or live access. |
| Configured | An appropriate saved record or production environment-variable name exists. Values and enable flags were not inspected. |
| Verified metadata | A fresh read confirmed the specific account, service, configuration, or health fact described. |
| Verified operation | The named operation itself succeeded. This audit's operations were limited to metadata reads and the database probe. |
| Owner action | A consent, account setup, browser permission, or device step remains necessary. |
| Pending release check | The final deployed build still needs the indicated validation. |

## Saved Studio connections

These rows were read from owner-scoped Studio records. No access tokens, refresh tokens, OAuth client secrets, or encrypted credential contents were selected. Each connection has a stored credential and is enabled in the owner's Work preferences.

| Integration | Authorized endpoint host | Auth | Saved state | Discovered tools | Writes allowed in Studio | Last Studio test (UTC) |
| --- | --- | --- | --- | ---: | --- | --- |
| GitHub | `api.githubcopilot.com` | Bearer token | Connected; enabled | 46 | Yes | 2026-11-29 05:11:00.933 |
| Vercel | `mcp.vercel.com` | OAuth | Connected; enabled | 287 | Yes | 2026-11-29 05:10:55.852 |
| Supabase | `mcp.supabase.com` | OAuth | Connected; enabled | 27 | Yes | 2026-11-29 05:10:58.351 |
| Tavily | `mcp.tavily.com` | OAuth | Connected; enabled | 5 | No | 2026-11-29 05:52:26.492 |

`Writes allowed` is an application permission, not evidence that the remote token has every write scope or that an action was executed. `Free` is the saved connection cost classification; it does not promise unlimited provider quotas or free account usage. Tool counts are discovery snapshots and can change.

The audit also read GitHub, Vercel, and Supabase through the tools available to this ChatGPT session. **Those are separate authenticated connections from Studio's saved MCP grants.** They establish that the accounts and infrastructure exist and are reachable through this session; they do not establish that Studio's own token can make a fresh call. To verify the latter, use the connection's **Test** action or a narrow read in a new Studio Work run after release.

## Studio capability and integration matrix

| Capability | Implemented behavior and configuration | Evidence and remaining work |
| --- | --- | --- |
| Venice models | Server-side `VENICE_API_KEY`; account access/rate-limit check, text-model discovery, capability-aware routing, model/tool requests, and eligible image generation. | Production key name exists. **Final deployment diagnostics pending**: key access, catalog eligibility, and current account readiness. No inference was purchased in this audit. A valid catalog does not prove a generation will succeed. |
| Direct OpenAI models | Server-side `OPENAI_API_KEY`; reviewed compatible model profiles, Responses API, supported text/image input and function tools. Paid routing can select Venice, OpenAI, or both as configured. | Production key name exists. **Final catalog/readiness diagnostics pending.** Catalog visibility is not proof of inference credits or model execution. See [OpenAI integration](studio-openai.md). |
| Automatic routing and cost | Auto Free uses models whose pricing is verified as zero. Paid routing requires the owner's paid choice. New paid runs do not require the former per-run spending ceiling; previously explicit saved caps remain meaningful. | Source implemented. Provider rate limits and insufficient credits can still pause a run. There is no automatic escalation from free to paid solely to bypass a limit. |
| Legacy OpenRouter configuration | An `OPENROUTER_API_KEY` production variable name remains present. The current provider implementation uses Venice and direct OpenAI; no active runtime reference to that key was found in `lib`, `api`, or `scripts`. | Treat as legacy configuration, not an active model provider or proof that earlier OpenRouter conversations use the current routing behavior. |
| GitHub / Vercel / Supabase / Tavily in Work | Saved MCP connections, tool discovery, owner-selected enabled connections, permissions, and tool dispatch. | Saved connected metadata verified above. Fresh Studio-side connection tests or safe reads remain a release acceptance step. |
| Native Stripe in Studio | Owner-only read tools reuse `STRIPE_SECRET_KEY` for narrowly scoped Stripe reads; native status distinguishes configured from successfully checked. This native route does not add payment, refund, or customer-edit tools. | Production key name exists. **Final native Stripe readiness check pending.** The audit did not query balances, customers, invoices, or transactions. Source: [native Stripe adapter](../lib/studio-stripe.js). |
| Optional Stripe MCP | A separate MCP connection can expose the tools authorized by that connection. It is distinct from native Stripe reads and checkout configuration. | No saved Stripe MCP row was found. Only needed if the owner wants additional supported Stripe tools beyond native reads. |
| Gmail | Custom OAuth application credentials, saved consent, scope-aware tools, refresh, and selected mailbox operations are implemented. The supported Google v1self fallback exposes a limited tool set without send/reply/forward. | **Owner action required:** no Gmail record or consent exists. Saving a Google app elsewhere or having Gmail connected in ChatGPT does not connect Studio. See the setup checklist below and [integration guide](studio-integrations.md). |
| Public research | Built-in bounded web fetch/reference search plus the enabled Tavily MCP connection. | Tavily discovery metadata is present. No new live search was needed for this audit. Search quality, availability, and provider quotas are not guaranteed by the connected badge. |
| Uploads and artifacts | Private signed uploads/downloads; file ownership checks; bounded extraction for supported text, PDF, Word, spreadsheet, and presentation files; generated text and document artifacts. | Private bucket `pure-studio-private` exists, `public=false`, limit `20971520` bytes. **Fresh iPhone upload/open/download acceptance remains pending.** Scanned PDFs do not automatically imply OCR; extraction can be empty or partial. |
| Image/audio attachments | Inputs are sent only to a model compatible with the relevant modality. Audio support and browser recording formats require a compatible path. | Implemented, not a claim that every model reads every file. The current model audio bundling supports WAV/MP3; a browser recording format alone does not prove it can be sent directly to a model. |
| Image generation and editing | Venice text-to-image generation supports eligible models and checks published price before dispatch. | **No live image call made.** Reference-image editing is explicitly unsupported in the current adapter. A separate **$0.50 per-image tool limit remains**; removing the general per-run ceiling did not remove this tool-specific bound. Direct OpenAI native image generation/editing is not implemented. |
| Delegated analysis / image inspection | Separate tools select compatible free models. | Availability depends on the current eligible free catalog. Buying paid credits does not by itself make these free-only auxiliary paths available. A paid primary model accepting an image is a separate capability. |
| Voice and dictation | Browser speech recognition and speech synthesis; dictation can populate a draft. Voice conversation uses successive listening, submission, reply, and read-aloud turns. | **Actual iPhone microphone/read-aloud acceptance pending.** Browser support, a user gesture, permissions, and foreground state matter. This is not a native realtime audio model, simultaneous speech interaction, or screen-sharing voice session. |
| Projects, memory, context | Persistent Studio workspace data and a bounded `project_reference` tool for packaged PURE documentation. The reference reports source/content identity and its snapshot limits. | Implemented. The deployed reference is a release snapshot, not a live repository mirror or automatic import of ChatGPT history, plugins, account sessions, or private files. Rebuild/deploy after changing the packaged documents. |
| Durable Work | Persisted runs, events, continuation, cancellation, permissions, and bounded worker steps. Activity labels and app icons represent identified tool operations; unknown operations retain a generic label. | Worker metadata verified below. This audit did not execute a new model/tool workflow or destructive action. Pauses, denied actions, rate limits, and tool failures must remain visible rather than appear successful. |
| Scheduled Work | Owner-defined schedules, authenticated cloud worker, and minute cron. Scheduled jobs use Auto Free and selected enabled connections. | Cron and heartbeat verified; **zero schedules saved**. No actual scheduled model run has been accepted end to end. Paid credits are not automatically used for scheduled jobs. |
| Local files / shell / browser | Paired companion supports explicitly enabled capabilities and approved file roots. Its browser is a separate persistent Playwright Chromium profile. | One paired Mac, **offline**. No local operation was performed. The companion is not a general native-app GUI driver and does not inherit Safari/Chrome account sessions. |
| Owner access | Studio and its APIs require the actual and effective owner admin session. Team and delegated sessions do not gain owner Studio access. | Source and automated coverage exist. Fresh final-production owner access and team/delegated rejection remain release checks; one active admin account was observed in safe account metadata. |

Implementation references: [providers](../lib/studio-provider.js), [OpenAI adapter](../lib/studio-openai.js), [connections](../lib/studio-connections.js), [tools](../lib/studio-tools.js), [files](../lib/studio-files.js), [media](../lib/studio-media.js), [scheduler](../lib/studio-scheduler.js), and [project context](../lib/studio-project-context.js).

## What works from an iPhone, and what needs the Mac

Studio's website, cloud model requests, saved service connections, uploads, and cloud worker are server-backed. An iPhone can request those operations while the Mac is off, subject to the selected model, connection permissions, provider availability, and normal browser access.

Local machine access is different. The paired device named **Jamesbondo** reported platform **Darwin 24.6.0** and files, shell, and browser capabilities. Its last heartbeat was **2026-11-29 11:07:24.062 UTC**, so it was offline during the audit. To use that device from the phone, the Mac must be awake, online, and running the companion. Pairing expiry alone does not establish that the device is online.

The companion requires Node.js 22 or later. Follow [the companion instructions](../companion/README.md) on the Mac and start the companion process. Sign into required websites inside its separate browser profile. A phone cannot run this Node companion or automatically expose its native apps, files, Safari sessions, or other accounts as tools.

File access is bounded by approved roots and checked for unsafe paths; existing-file writes use a content check. **Shell capability runs with the operating-system user's permissions.** An approved working directory is not an operating-system sandbox. Enable capabilities deliberately and check the online state before requesting a local operation. No pairing credentials or root paths were retrieved for this audit.

## Credentials, consent, and connection renewal

The production environment contains the names `STUDIO_ENCRYPTION_KEY` and `STUDIO_WORKER_SECRET`, plus Supabase and owner-auth configuration. Their values and enable flags were not inspected. Preserve the existing encryption key during ordinary deployments: changing it without an explicit migration can make saved connection credentials unreadable.

The generic OAuth flow requests offline access when advertised, persists the OAuth client configuration, and refreshes stored credentials through guarded updates. App or permission changes invalidate the previous grant; a concurrent stale Test response cannot mark a changed grant connected. A renamed connection can retain a valid grant. Refresh support still depends on the provider granting a usable refresh token and continuing to accept the application and scopes. Reauthorization is necessary after revoked consent, incompatible app/scope changes, or expired/nonrenewable credentials. A previous `connected` result is not a permanent guarantee.

For Gmail, the owner must create/configure the supported Google OAuth web application, enable the relevant API, configure its consent audience and approved users as applicable, save the app credentials in Studio, and complete consent from the target Google account. The deployed callback must match exactly:

```text
https://www.moleculedept.com/api/customer-config?studio=oauth_callback
```

The implementation's read access uses `gmail.readonly`; optional write access requests the applicable `gmail.modify`, `gmail.compose`, and `gmail.settings.basic` scopes. Follow the current setup text in [Studio integrations](studio-integrations.md), which describes the supported Google connection flow and application setup. Confirm the required scope on the consent screen. Connecting Gmail does not authorize an unrequested outbound message; a first acceptance check can list safe mailbox metadata without sending mail.

## Cloud worker and storage evidence

At **12:02:50 UTC**, safe database metadata showed:

| Check | Result |
| --- | --- |
| Project health | `ACTIVE_HEALTHY`, region `us-east-1`, PostgreSQL `17.11.0.018` |
| Read-only probe | `studio_connection_ok = 1` |
| Private bucket | `pure-studio-private`; public access disabled; 20 MiB limit |
| Worker heartbeat | `2026-11-29T12:02:00.204Z` |
| Saved / enabled owner schedules | `0 / 0` |
| Paired devices / devices seen within 45 seconds | `1 / 0` |
| Database extensions | `supabase_vault`, `pg_cron`, `pg_net` present |

The `pure-studio-worker` cron is active with schedule `* * * * *`. Its 12:02, 12:03, and 12:04 UTC executions reported success. Cron success can indicate that a request was enqueued; the independent worker heartbeat is the evidence that worker requests were reaching the application. Neither proves that an untested future scheduled model task will succeed.

## Other PURE integrations visible in production configuration

This inventory prevents a configured name from being mistaken for a fully accepted business workflow. Presence below refers to production environment metadata only; values, provider account balances, enable flags, merchant approvals, live transactions, and customer data were not inspected.

| Integration | Relevant production configuration names / implementation | Verification boundary and owner action |
| --- | --- | --- |
| Supabase and admin authentication | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SITE_URL`, `ADMIN_AUTH_EMAIL`, `ADMIN_AUTH_SIGNING_SECRET`, `ADMIN_ORDERS_PASSWORD`, `ADMIN_ORDER_EMAIL` | Project and database probe verified. Final production login, session, and role acceptance still required. Preview-specific keys are separate configuration. |
| Stripe checkout | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CHECKOUT_ENABLED`, `LIVE_CHECKOUT_ENABLED`, `CHECKOUT_RATE_LIMIT_SECRET`, `SHIPPING_FLAT_RATE_CENTS` | Names exist. Native Studio Stripe reads do not validate checkout, webhook delivery, capture/refund, or fulfillment. Real-money checkout and order completion remain unverified in this audit. |
| Resend and transactional notifications | `RESEND_API_KEY`, `ORDER_CONFIRMATION_FROM`, `COMMERCE_NOTIFICATION_JOB_SECRET`; separate QA variables also exist | Email/notification paths implemented. No delivery, sender-domain, or queue-drain test was performed, and no message was sent. This is distinct from Gmail. |
| Instagram marketing | `INSTAGRAM_APP_ID`, `INSTAGRAM_CONFIG_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_TOKEN_ENCRYPTION_KEY` | App configuration names exist. Current token health, webhook subscription, inbound delivery, and outbound permissions were not queried. Studio's marketing workspace read does not itself send a message. |
| Shippo shipping | `SHIPPO_API_TOKEN`, `SHIPPO_TEST_TOKEN`, `SHIPPO_MODE`, `SHIPPO_ALLOW_LIVE_PURCHASES`, `SHIPPO_VERIFY_ON_BUILD`, `SHIPPO_VERIFY_TRANSACTION_ID` | Shipping code and named configuration exist. No rate request, label purchase, void, or carrier-account acceptance was performed. Test/live mode values were not inspected. |
| Lotus supplier / fulfillment | `LOTUS_PARTNER_API_KEY`, `LOTUS_FULFILLMENT_ENABLED`, `PARTNER_BANK_ENCRYPTION_KEY` | Supplier and routing implementation exists. Current supplier authorization, quotes, stock, order submission, and fulfillment have not been accepted by this audit. No supplier order or debit was made. |
| Rampex | `RAMPEX_API_KEY`, `RAMPEX_WEBHOOK_SECRET`, `RAMPEX_MERCHANT_ORIGIN`, `RAMPEX_ENABLED` | Payment integration/configuration exists. Enablement, merchant readiness, payment settlement, and webhook processing were not tested. |
| Card payments through Stripe | `STRIPE_ACCOUNT_ID`, `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PAYMENTS_ENABLED`; optional `STRIPE_CURRENCIES`, and `STRIPE_ALLOW_TEST_PAYMENTS` outside production | The store creates, cancels and refunds payments itself. The separate payment site at getpureskin.co is no longer used. See [Stripe card payments](stripe-card-payments.md). |
| PeptidePay | `PEPTIDEPAY_API_KEY`, `PEPTIDEPAY_WEBHOOK_SECRET`, `PEPTIDEPAY_WALLET_ADDRESS`, `PEPTIDEPAY_CURRENCIES`, `PEPTIDEPAY_MODE`, `PEPTIDEPAY_ENABLED`, `PEPTIDEPAY_VERIFIED` | Names exist. A variable named `VERIFIED` is not independent evidence of working settlement or provider approval. No new readiness or payment test was performed. |
| USDC networks | `POLYGON_USDC_*`, `BASE_USDC_*`, `ETHEREUM_USDC_*`: each has `RECIPIENT`, `RPC_URL`, `SECONDARY_RPC_URL`, and `ENABLED` names | Receipt verification code supports these networks. No transfer, signing, broadcasting, RPC acceptance, or reconciliation was performed. Flags and recipient values were not inspected. |
| Tagada | `TAGADA_API_KEY`, `TAGADA_STORE_ID`, `TAGADA_ENABLED`; readiness script exists | Configuration/readiness support is not proof of an active native Studio tool or a verified order workflow. No provider check was performed. |
| BOGO promotion | `BOGO_ENABLED`, `BOGO_STARTS_AT`, `BOGO_ENDS_AT`, `BOGO_VARIANTS` | Internal commerce configuration, not an external connection. Current promotion state was not read or modified. |
| Canada Post | Customer-facing tracking links in the order tracking implementation | The prior documentation search did not connect a Canada Post developer account. A direct authenticated Canada Post API integration was not verified. |

**AUTO-STACK:** The documented existing commerce arrangement is invoice-based: a customer authorizes each month's invoice. This audit does not establish a recurring card mandate, automatic off-session charging, or automatic renewals. WHITE/BLACK plans follow the documented upfront arrangement. See [the manual invoice release record](pure-manual-invoice-release-20261119.md). Historical planning documents and configuration flags should not be used as evidence that a new automatic renewal system is live.

## Owner acceptance checklist

1. **Confirm the final release.** Record the committed source SHA, READY production deployment, matching Git source, and `getpurelabs.com` alias below. Refresh Studio and check the displayed runtime/build where available.
2. **Run provider readiness diagnostics.** Check Venice access/catalog, direct OpenAI catalog, and native Stripe readiness using the final deployment. Preserve the distinction between metadata readiness and paid inference. Any first paid model/image run should be a deliberate owner acceptance task.
3. **Check Studio's saved cloud connections.** Use Test and a narrow read for GitHub, Vercel, Supabase, and Tavily. Confirm the actual tool result, not just a previously saved connected badge. Reauthorize only a connection that requests it.
4. **Check native Stripe.** Run its supported read-only readiness check. Keep checkout/payment testing a separate, explicitly authorized business acceptance step; discovery alone does not validate money movement.
5. **Finish Gmail setup.** Configure the supported Google OAuth app and exact callback, save credentials in Studio, complete owner consent, and verify the first read. Sending an email is a separate requested action.
6. **Bring the Mac online when available.** Start the existing companion on the Mac, confirm the online heartbeat and enabled capabilities, and sign into the dedicated browser profile. Until then, use cloud Work from the iPhone and expect local operations to wait or report the device unavailable.
7. **Accept files and voice on the actual phone.** Upload a small non-sensitive supported file, confirm its content can be read by a compatible model, open a generated artifact, test microphone permission/dictation, then test a voice turn and read-aloud. Device-specific browser acceptance cannot be inferred from desktop layout checks.
8. **Accept scheduling only when needed.** Create a deliberate low-impact task with an eligible free model, observe one due execution and its event/result, then disable or retain it as intended. The active cron is already verified; no owner schedule existed during this audit.
9. **Accept operational commerce workflows separately.** For email delivery, Instagram, shipping, suppliers, checkout, settlement, and renewals, document a provider-appropriate authorized acceptance result before treating that business operation as proven. Do not substitute configuration presence or Studio chat success for fulfillment/payment evidence.

## Release acceptance evidence

The audit above deliberately retains the prior production SHA and its original timestamps. The UI/context release is tracked in [PR #144](https://github.com/dimasergei/PURE/pull/144). Its release record contains the final source SHA, CI result, READY deployment and domain assignment, plus the observed Venice/OpenAI/Stripe diagnostics. Read that immutable release evidence and current Vercel state before claiming this pre-release snapshot describes today's production.

The latest acceptance section supersedes the initial pending Gmail/Stripe reads and offline-companion entries. Remaining owner-side acceptance includes actual iPhone files/voice, a harmless local companion operation, and the first requested scheduled task when needed. The main checklist explains the exact proof required. No successful account read is substituted for an email, payment, shipment, local command, or enterprise availability/load test.

## Evidence register and limits

The following safe evidence was observed through authenticated read-only tools or local source inspection on the audit date:

- **GitHub:** `get_repo` and branch metadata for `dimasergei/PURE`; fresh remote ref `main = 3ad6c567152f130b20facfaa845b3de4050640f3`.
- **Vercel:** project `prj_V7iL1s1QyiPn6kqMBvdRgAuflcvg`, team `team_s50SCcocFvyWNRtyVdUs0raT`; existing production deployment `dpl_F9f8Rb5yPgWcg4M1vGe8nNGrpciW`, READY, Git SHA `3ad6c567152f130b20facfaa845b3de4050640f3`, alias `getpurelabs.com`. Existing deployment URL: `pure-ny4n1qmtq-dimasergeis-projects.vercel.app`.
- **Environment metadata:** Vercel environment listing requested without decryption; only variable names, target/type, and nonsecret metadata were used. Configuration values were not inspected or persisted. The table distinguishes production presence from preview-only configuration.
- **Supabase:** project metadata for `mqtitxfsdphqbsxhwdma`; `SELECT 1`; explicit safe projections of connection state/counts/timestamps, preference enablement, device capability/heartbeat, schedule counts, bucket access/size, installed extensions, cron schedule/status, and worker heartbeat. No connection credential payloads or customer rows were selected.
- **Source:** current workspace implementation and its named documentation. Source describes what will be shipped; only the final release check establishes that this source is in production. Automated and browser release validation are recorded by the release owner separately.

This handoff does not claim complete ChatGPT feature parity. Studio has its own supported tools, connections, permissions, model capabilities, and device runtime. Additional models do not automatically supply browser sessions, local machine access, plugin implementations, realtime voice, image editing, payment acceptance, or migrated conversation history. The explicit remaining items above are the acceptance boundary for operating it confidently.
