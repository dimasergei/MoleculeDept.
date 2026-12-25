# PURE Studio workbench

Studio is the private owner workspace at
[www.moleculedept.com/admin-studio.html](https://www.moleculedept.com/admin-studio.html).
It shares Orders' navigation, mobile drawer, and account session. Private routes
require the configured owner's actual and effective ADMIN identity. TEAM and
delegated TEAM sessions cannot access it.

## Layout and appearance

Studio fills the browser viewport. Administration navigation, conversation
history, and Summary can be toggled independently on desktop; phone panels open
as dismissible overlays. The header contains the workspace name, centered
Chat/Work selector, New chat, Summary, and conversation options. The empty
conversation shows the PURE favicon and “What are we working on?” The composer
says “Ask anything” and groups attachments and workspace tools under its plus
menu. The compact composer grows with the draft, keeps the shortened model
selector on the right, and swaps its main Voice action for Send when a draft or
attachment is present. Dictation remains separate. Conversation context is
available in Summary and conversation options. Summary displays project, routing, cost policy,
context, draft files, and task progress; it is not a generated synopsis.

Dashboard appearance defaults to dark. The shared sidebar's Light/Dark switch
applies to Orders, Inventory, Marketing, and Studio for both ADMIN and TEAM.
Appearance and desktop panel preferences persist in the current browser and
sync across its tabs. These preferences contain no conversations or credentials.
The storefront retains its own appearance. Orders keeps refresh and storefront
actions on the page; the menu retains account controls, appearance, and logout.

## Using the workspace

Studio uses Venice AI for model requests and reads the available models from
Venice's live catalogue. **Auto · Free** remains the default: it can only select
a compatible model with verified zero pricing. If the catalogue has no eligible
free models, Studio preserves the draft, shows the available credit-funded
models, and waits for an explicit routing choice. An included or prepaid Venice
credit balance does not make a priced model eligible for free-only routing.

**Auto · Venice credits** is an explicit opt-in in Models and routing. Studio
then selects a compatible Venice model using task type, tool support,
modalities, context, and published pricing. Selecting a credit-funded model or
automatic credit routing authorizes that routing directly; no budget dialog or
mandatory per-run spending ceiling is added. Choosing or dismissing a picker never starts a model
request. New conversations return to Auto · Free. **Chat** handles conversation
and uploads; **Work** can inspect sources, use tools, save files, and continue
from results.

Venice account limits, exhausted credit, and provider availability can pause a
saved task. Studio preserves a validated retry time when available and displays
it in the browser's local time zone. Continue does not make a new model request
before that time. Completed steps can still replay, and pending tools and
cancellation remain available. Old conversation messages retain their saved
model attribution; moving the workspace to Venice does not rewrite history.
An unfinished task from the previous provider stops at the provider boundary;
start a new task in that conversation to continue with its saved messages.
Completed external actions are not repeated during this transition.

The owner-only `GET /api/customer-config?studio=provider_limits` returns sanitized
Venice access and balance information without making an inference request. Its
fields are `provider`, `access_permitted`, `api_tier`, `is_charged`,
`balances: {usd, diem, bundled_credits}`, `next_reset_at`, and `checked_at`.
Unavailable values remain unavailable rather than being treated as zero.
The endpoint never returns the API key or invents a daily free-request allowance.

Chat supplies no execution tools. Work refreshes the enabled account connections
before submitting a task, and a newer Chat/Work selection takes precedence over
an older conversation's delayed load. Each model request receives the current
mode, actual tool names, and a bounded summary of the connections enabled for
that run. Earlier assistant claims about tool access do not describe the new
run's capabilities.

At the start of a Work run with enabled connections, Studio reads their current
metadata through its own read-only discovery tool. Its actual result is supplied
to the model before it responds, grounding the next turn even when
earlier replies incorrectly claimed that account tools were unavailable. This
step reads connection metadata only; subsequent account operations still use
the ordinary tool loop and current permissions.

Work activity uses actual persisted tool events. Each action has a matching
icon, the identified service's local logo where available, a present-tense
label while running, and a past-tense label after a
successful result. Only active lines shimmer. Failed, cancelled, and paused
steps remain static with explicit status, and reduced-motion preferences
disable the shimmer. Expand an action for its tool name and returned result.
Reopening a conversation replays the same activity without repeating the tools.

Projects group instructions, conversations, and files. Memory contains visible,
editable workspace or project notes. Attachments remain available in subsequent
turns, subject to explicit context and file limits. Deleted files are excluded
from future context. Long conversations are bounded rather than silently erased.

The microphone captures speech into an editable draft. The separate Voice
conversation control requires an explicit Start conversation action. Each
finished spoken turn uses the current chat, model, and connections;
Studio reads the reply aloud before listening again. Existing drafts are
preserved. Rate limits, failed/cancelled tasks, microphone errors, and empty turns
pause voice without automatically retrying. Closing voice or leaving the page
stops capture and playback.

Read-aloud uses browser speech synthesis and saves its explicit preference in
the current browser. Read latest reply tests playback without a model request.
Support depends on the browser, OS, microphone permission, and speech service.
This turn-by-turn browser voice does not implement ChatGPT's proprietary
real-time audio, camera, or screen-sharing protocol.

| Capability | Implementation |
| --- | --- |
| Model choice | Task-aware automatic free or explicitly selected credit-funded routing; fixed model choices |
| Work | Durable runs, tool steps, progress, cancellation, bounded continuation |
| Files | Private uploads, extraction, text search, compatible image/audio input |
| Deliverables | PDF, DOCX, XLSX, PPTX, Markdown, text, CSV, JSON, HTML |
| Images | Live image-endpoint discovery; verified free or explicitly authorized paid creation |
| Web | Public HTTPS pages and Wikipedia reference search; general search through connected tools or the paired browser |
| Business | PURE orders, inventory, inquiries, and marketing reads; validated inventory changes, internal notes, and customer-visible inquiry replies |
| Accounts | Remote MCP discovery/calls with bearer tokens or supported OAuth |
| Computer | Paired folders, optional commands, separate persistent browser |
| Delegation | Up to three free-model analyses of supplied material, without external tools |
| Tasks | One-off or elapsed-interval scheduling with saved model routing, provider scope, and optional per-run budget |

Studio does not inherit ChatGPT account sessions, plugins, subscription rights,
history, or proprietary tools. Each service needs its own connection. Servers
requiring a registered OAuth application report that requirement. GitHub's MCP
endpoint supports a user-supplied token; Vercel provides its own MCP OAuth flow.
An OAuth integration is labeled connected only after account authorization and
actual tool discovery succeed; anonymous tool listings do not prove account
access. Registered OAuth client IDs and secrets can be saved in the connection
editor and remain encrypted on the server. See [Stripe and Gmail setup](studio-integrations.md)
for the native Stripe read tools and Google's supported Gmail authorization flow.

The [computer setup page](https://www.moleculedept.com/studio-companion-setup.html)
and companion README explain pairing. The computer must stay awake and online.
Commands run with the OS user's permissions; selected folders determine the
starting directory and do not sandbox shell commands. Native desktop UI drivers
are not included. Installed local command tools can operate supported apps.
The companion browser uses its own profile and requires the owner to sign in.

### Unattended and long tasks

- **Auto approval** (`lib/studio-autopilot.js`, `admin-studio-auto.js`) is saved per
  conversation as the private record `auto:<conversation>` through `run_auto`. The
  agent asks `decide()` at each confirmation. It approves ordinary steps and records
  `tool_approval` with `automatic: true`. It refuses money movement, personal
  statements and single charges over $5 with `OWNER_NEEDED`; the task then goes on
  with other work. A sign-in waits three minutes for the owner before it is skipped.
- **Keeper.** The minute worker resumes paused tasks in conversations with auto
  approval on, with a longer wait after each failure. Spending limits, access
  refusals and owner stops are never resumed. If a worker died in the middle of a
  step, the keeper closes that task and starts a continuation that must check the
  current state first and may only spend what is left of the limit.
- **Notebook.** `task_notes` saves a plan and notes in `notes:<conversation>`. They
  are sent with every model request and carry over to the next task. The plan is
  shown under the live activity.
- **Long context.** The oldest finished steps are replaced by a short digest in the
  model copy only. The saved transcript stays complete.
- **`past_conversations`** lists, searches and reads earlier conversations.
- **Background commands.** `command_start`, `command_check` and `command_stop` run a
  terminal command past the 90-second step limit. They are translated to ordinary
  `run_command` jobs, so the installed companion needs no update. Output is kept in
  `~/.pure-studio/commands` on that computer.
- **Speed.** A device poll is held for up to 12 seconds and returns at once when
  work arrives. An online computer step is awaited inside the same turn. Up to six
  independent read-only requests from one model reply run together.
- **Limits.** The computer must be on, awake and online. Chrome needs extension
  0.3.8 for the shorter wait between browser steps.

## Cost policy

Free-only routing requires verified zero catalogue prices. Credit-funded
automatic routing uses `auto_paid` and `allow_paid: true`; it does not submit
a fixed model ID. Fixed credit-funded routing additionally names the selected
model. Paid model routing requires an explicit credit-funded routing choice, but Studio imposes no per-run dollar budget. Older per-run budgets are ignored for continued work. Provider-reported credit exhaustion and provider rate limits remain authoritative.
Sending with a chosen paid model needs no dialog. **Review price and limit before
sending** in the conversation summary turns on an optional per-message review
with a fixed price and limit; the choice stays in that browser. Scheduled paid
tasks always need their own reviewed limit. Venice catalogue prices are
normalized to USD per token on the server and displayed per million tokens in
the picker. Credits are a payment balance; they do not override published prices.
Budget reservations use the higher published USD or DIEM rate, including
applicable cache-write and extended-context rates. Actual usage uses Venice's
reported USD and DIEM totals; an omitted cost retains the reservation.
Documents are extracted locally; a scanned PDF may require supplying pages to
a compatible vision model.

E2EE-capable text models use Venice's documented TEE-only request mode. Studio
does not implement or claim client-side end-to-end encryption for model calls.

Reservations cover model requests and supported paid tools. Paid image
creation reserves at most $0.50 and only accepts pricing whose units can be
bounded. Submitted image calls are never automatically retried. Free-image
availability differs from free chat-model availability. Venice image generation
uses its native generation endpoint. Reference-image edits are not supported;
background transparency requires a model that advertises it. Unsupported
requests are rejected before any charged request is submitted.

Remote tools with unbounded or unknown fees remain unavailable. Existing account
subscriptions and business transactions are separate from inference pricing.
Scheduled work and delegated analyses remain free-only. They pause or report
unavailable capacity if Venice has no compatible zero-price model. Rate limits, unavailable
capacity, and account credit policies may pause work; they never enable a paid
fallback. Provider-reported charges remain authoritative and discrepancies are
reported rather than hidden.

## Storage and execution

`api/customer-config.js?studio=...` dispatches through `lib/admin-studio.js`.
Private handlers verify the owner session and same-origin CSRF. Narrow public
handlers implement OAuth metadata/callback, paired-device exchange/poll/results,
and the separate secret-authenticated worker.

Private `pure_admin` tables store projects, memory, settings, records, runs,
messages, events, steps, files, and extracted text. RLS is enabled. Invoker RPCs
are service-role-only and check an active ADMIN actor, owner scope, versions,
quotas, leases, and idempotent request IDs. Existing conversation APIs remain
compatible with normalized tool transcripts.

The private `pure-studio-private` bucket uses signed upload/download URLs. Limits
are 20 MiB per file, 500 file records and 250 MiB per owner, and 250,000 extracted
characters per file with explicit truncation. ZIP formats have expansion limits.
Computer job receipts have no fixed count ceiling; terminal receipts are retained
for seven days for safe idempotent replay, then pruned by the worker.
WAV/MP3 input is capped at 10 MiB and requires a compatible model. Artifacts are
private downloads; creating a document does not publish or send it.

Provider/tool steps persist request fingerprints and results. Completed steps
replay saved results. An interrupted external action with uncertain effects
pauses for inspection instead of being repeated. Inventory operations, computer
jobs, artifacts and scheduled occurrences have stable identifiers. The companion
journal redelivers completed results without rerunning an operation. Fenced
leases and atomic device claims reject revoked grants and cancelled runs.

Runs do not have an application-imposed model-call or tool-call count ceiling. The server checkpoints at
clean boundaries before its function execution deadline so eligible work can continue in subsequent worker slices. Local commands retain a per-operation timeout to prevent a single hung process from blocking the worker. Stop requests durable cancellation; leaving the
page only detaches its view. The worker continues eligible work, and reopening
Studio replays saved progress. Already completed changes require a separate undo.

## Server configuration

Production Vercel sensitive variables:

| Key | Purpose |
| --- | --- |
| `VENICE_API_KEY` | Server-only Venice inference requests |
| `STUDIO_ENCRYPTION_KEY` | Base64url 32-byte AES-GCM key for connection credentials |
| `STUDIO_WORKER_SECRET` | Separate base64url 32-byte worker bearer token |

Do not commit values or expose them to browser storage. Rotating encryption keys
requires migrating existing encrypted credentials. Envelopes bind owner and
purpose using authenticated data.

Create the Venice key under **Settings → API → Generate New API Key** and choose
**Inference Only**. Set any desired key limits or expiry, generate the key, and
copy the full value when it is shown. Configure it as `VENICE_API_KEY` in the
production server environment and redeploy. Studio does not need a Venice admin
key. The provider connection is considered ready only after the server validates
access with Venice; having an existing website subscription alone is not a
successful API connection.

The cron dispatcher reads `pure_studio_worker_secret` from Supabase Vault and
calls a fixed Studio worker URL every minute. It creates no user task by itself.
Deterministic occurrence IDs prevent duplicate scheduled runs. Worker heartbeat
distinguishes active background execution from configuration alone. Intervals
use elapsed minutes rather than a timezone-specific wall-clock calendar.

OAuth uses PKCE, one-use state, a browser-binding cookie, resource/issuer checks,
and encrypted tokens. Authorization requests preserve the resource scopes and
request `offline_access` with consent when the authorization server advertises
it. Existing grants that lack a refresh token need a new authorization before
Studio can renew them automatically. Public HTTPS requests reject private addresses, pin DNS,
and revalidate redirect destinations. Source documents and tool results cannot
grant account or computer permissions.

## Verification and release

Use disposable PGlite databases and synthetic providers/storage for tests.
Exercise RPC authorization, leases, cancellation, step replay, quotas, files,
artifact round trips, attachment continuity, OAuth, device grants, and scheduler
crash recovery. Companion tests use temporary folders and synthetic commands.
Do not implicitly test real payments, emails, paid generation, or stock changes.

Run the build, full Node suite, account DOM checks, and the exact built Studio
UI at 320px, 390px and desktop widths. CI must pass for the exact candidate before
an explicit production deployment. Live checks use a temporary owner session,
synthetic free-only work, a private file and cleanup. Verify worker heartbeat,
cron delivery, role denial, and the companion integrity manifest.

## References

- [Venice API keys](https://docs.venice.ai/guides/getting-started/generating-api-key)
- [Venice models](https://docs.venice.ai/api-reference/endpoint/models/list)
- [Venice chat completions](https://docs.venice.ai/api-reference/endpoint/chat/completions)
- [Venice key limits](https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits)
- [Venice API pricing](https://docs.venice.ai/pricing)
- [MCP HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
- [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
- [GitHub MCP server](https://github.com/github/github-mcp-server)
- [Vercel MCP](https://vercel.com/docs/mcp/vercel-mcp)
- [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart)
- [Supabase Vault](https://supabase.com/docs/guides/database/vault)
