# PURE Studio: legacy chat and shared connection

This document covers shared owner access, the Venice AI connection, and the
original text-only chat endpoint. For the current Chat and Work workspace,
uploads, tool capabilities, computer setup, task budgets, and background
execution, see [Studio workbench](studio-workbench.md).

Studio is the private AI workspace at `/admin-studio.html`. It uses the same
cookie session, workspace navigation, account menu, and mobile drawer as the
other administration pages. Only the configured owner's effective ADMIN session
can use its API. TEAM accounts, delegated TEAM views, and legacy-password-header
requests cannot read conversations, list models, or generate responses.

## Venice AI connection

Generate a Venice API key through the account's API settings as described in the
[Venice key guide](https://docs.venice.ai/guides/getting-started/generating-api-key).
Set `VENICE_API_KEY` as a production Secret environment variable on the Vercel
`pure` project, then deploy the configured commit. Keep the value out of source
files, browser storage, HTML, and public environment variables. Studio sends
requests from its server to the fixed `https://api.venice.ai` host. An old
`OPENROUTER_API_KEY` does not configure Venice and is never used as a fallback.

Without a Venice key, Studio displays a setup state. Saved conversations and
work context remain available; the catalogue is empty and generation does not
start. Connection status uses an authenticated
`GET /api/v1/api_keys/rate_limits` request and requires `accessPermitted: true`.
The owner can inspect sanitized account access, API tier, balances, and the
provider's next reset time. API keys and raw account details are never returned
to the browser. These account diagnostics do not generate a model response.

The live text catalogue comes from authenticated
`GET /api/v1/models?type=text`, rather than a maintained list of model names.
Studio normalizes model capabilities, context and output limits, and published
pricing. Catalogue discovery is separate from the authenticated account-access
check. Runtime selection also checks the capabilities required by the task.

Venice's advertised USD and DIEM prices are considered before a model is treated
as free. Available credits or bundled credits do not make a priced model a
zero-cost model. Free-only requests stop when no compatible verified free model
is available. Paid use requires explicit task consent and a bounded budget;
there is no automatic switch to credit use. See the workbench guide for current
automatic routing and the shared model-and-tool task budget.

The original `chat` action supports text conversation and saved context. It does
not supply execution tools. The current workspace's Chat mode supports uploads,
and Work mode can use enabled native tools, account connections, and paired
computers as documented in the workbench guide.

## Legacy conversations and work context

Each original conversation saves its title, focus, selected model, work context,
messages, and response usage. Focus options are General, Suppliers, Logistics,
Fulfilment, and Strategy. Saved context is included when requesting the next
response. Switching models retains the conversation so the owner can compare
approaches without re-entering the brief.

Threads use optimistic versions to prevent one tab from silently overwriting
another. A legacy turn uses a client-generated request identifier and a database
lease: replaying the same submitted turn cannot create a second provider
request. Interrupted or failed generations remain explicit in saved history,
and Stop aborts the upstream request when supported. Partial responses are
retained where possible.

Legacy stored history is bounded and is not silently shortened. When an original
conversation reaches its limit, start a new one with a concise brief of the
relevant work. A Venice model's context limit can be lower than the conversation's
storage limit. The current durable Work transcript and task limits are described
separately in the workbench guide.

## Server and storage

`api/customer-config.js` routes `?studio=` requests through
`lib/admin-studio.js`. The handler delegates current workspace and durable task
actions to their corresponding modules. Legacy `chat` uses the shared
`lib/studio-provider.js` Venice adapter for catalogue validation, request
formatting, streaming, provider errors, and usage accounting.

Handlers authenticate before accessing storage or Venice and require same-origin
CSRF verification for writes. Provider requests use a fixed API host; clients
cannot submit an API key, owner identity, system role, or arbitrary provider
endpoint. Provider-specific private continuation data is excluded from public
messages and event replay.

Studio data resides in private `pure_admin` tables with row-level security.
Its service-role-only RPCs check the current account's active ADMIN role and
scope each operation to that owner. Per-object grants follow
`private-function-security-convention.md`.

The shared Vercel function allows up to 300 seconds. Studio stops generation
before that deadline to preserve time for final persistence and cleanup.

## AI source review

Open [AI source review](https://www.moleculedept.com/admin-studio.html#suite-attribution) or enter `/suite attribution` as the signed-in administrator. Paste public source URLs, one per line, with a blank line between answers. List domains for similarly named brands in the optional field. Select **Review sources** to see which answers cite the main domain, the owned WordPress publication or a possible namesake. Use the filter to inspect each group. **Export CSV** respects that filter.

The review handles up to 500 answer groups and 200,000 characters per batch. It groups repeated source URLs within each answer, removes queries and fragments, and shows only hostnames for other domains. A mixed answer can appear in several filters. Rejected lines need manual review. The tool reads no answer text and makes no requests to the pasted sites, AI models or the Mac. Closing the dialog clears the review. This evidence alone cannot establish identity, sentiment, public link status or an earned placement.

## SEO reports and Google performance

Open [Google performance](https://www.moleculedept.com/admin-studio.html#suite-performance) as the signed-in administrator, or enter `/suite performance`. Choose **Refresh from Google** to read saved Google Search Console and Google Analytics 4 connections. This command works while the Mac is asleep. It opens an on-demand view and does not send a chat or start a background agent.

- The report compares adjacent 28-day windows ending four days before the current Pacific date. Google properties can use different reporting time zones. Search clicks and Analytics sessions have different definitions.
- Review source status, page and query samples and channel breakdowns independently. Each sample starts with up to 100 rows per dimension per period. The privacy filter limits detail to recognized query terms, educational paths and standard channel names. Missing observations stay unknown. Provider totals are separate from the displayed sample.
- To compare URLs on a Mac, export the Pages or Queries CSV to a private folder and load it in [SEO Intelligence → Search Console](http://localhost:8000/intelligence#console). Check the file and replacement prompt before importing. An export is a dated sample. The local service-account sync is separate from this cloud view.
- The owner-only JSON POST `/api/customer-config?studio=suite_performance` accepts `{}` for the regular report or `{"segments":true}` for the separate search breakdown. It uses the existing free Google connectors, verifies each read against its recorded binding and accepts no caller-supplied URL, account, query, credential or tool. Responses use private no-store caching. This route provides no write operations. Signing out closes the report. Downloads remain under your control.
- **Search breakdown** requests a separate read of Web results for the same property and dates. Compare daily clicks, impressions, CTR and average position across two 28-day windows. Missing dates are unknown. The device and country comparisons use independent queries with up to 100 rows per period. Country codes use three letters. Small samples, geography changes and Google privacy filtering can affect comparisons.
- Review **Page overlap** before consolidating content. The sample covers up to 100 current query and page pairs before privacy filtering. A second URL may satisfy a different intent. The breakdown stays in the open report and is excluded from automatic transfers and downloads.
- For local work, pair the two tabs using **Connect Admin Studio** followed by **Allow this session**. Enter `/suite reports` to list compatible commands. With Mac release `2255bd6`, all 39 summaries are available by name. For example, `/suite SEO tasks`, `/suite prompts` and `/suite links` return saved summaries. Keep both tabs open. Use `/suite disconnect` to end pairing.
- On a Mac offering Google history, pair first and enter `/suite performance`. Refresh and choose **Save to paired Mac** to transfer the two filtered periods to [Google history](http://localhost:8000/intelligence#paired_google). The receiving Mac validates the property, dates and rows and acknowledges the transfer. No Google tokens, cookies or source files cross this channel. The paired account must be the Studio owner. The Mac has separate local storage.
- For daily saves, check **Refresh and save every 24 hours while open**. Closing this dialog, ending the session or encountering a failed transfer stops the cycle. Browser sleep can delay timers. Check the receipt and saved dates after reconnecting. This is separate from the Mac's scheduled report generation.
- Mac release `e5a7433` advertises 45 report commands. Use `/suite references`, `/suite verification`, `/suite render_delta`, `/suite paired_google`, `/suite local_answers` and `/suite journal`. Earlier builds still work with their original commands. The hosted page can open independently without a Mac.

## Verification

Run the Studio storage, server, and client tests together with the shared auth
and navigation suites, then build the site. Verify the published assets, the
owner's Studio access, TEAM and delegated-view denial, saved-thread persistence,
the authenticated Venice connection check, and the live text catalogue. A live
generation check must respect the selected free-only policy or an explicitly
approved credit budget. Tests use disposable databases and synthetic provider
responses; they must never generate paid calls implicitly.

## Provider references

- [Venice API keys](https://docs.venice.ai/guides/getting-started/generating-api-key)
- [Venice model catalogue](https://docs.venice.ai/api-reference/endpoint/models/list)
- [Venice key limits and balances](https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits)
- [Venice chat completions and streaming](https://docs.venice.ai/api-reference/endpoint/chat/completions)
- [Vercel function duration](https://vercel.com/docs/functions/configuring-functions/duration)
