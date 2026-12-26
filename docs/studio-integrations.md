# Studio account integrations

Studio uses its own account authorization. Connections in another application
do not transfer credentials or account sessions into PURE.

## Google Analytics and Google Search Console

Both are plugins under **Marketing** and use the owner's own Google sign-in.
Google Analytics runs GA4 and live-visitor reports for the store's property.
Search Console reads clicks, impressions, positions, sitemaps and the recorded
index status of a page. Changes (submitting or removing a sitemap, renaming the
property) need approval for each action; Auto approval answers it when it is on.
Search Console only works on the current store address, so the signed-in Google
account must have that site verified.

## Neon

Neon is a plugin under **Development** and uses the owner's Neon sign-in. With
changes allowed, each change needs approval. A task takes at most 20 accounts;
when more are on, extra accounts of one plugin are left out first.

## Stripe

Studio prefers the official `https://mcp.stripe.com` OAuth connection when it is
selected for Work. Its discovered tools run through the normal connection
bridge and current permissions. The duplicate native fallback card and four
server-key tools are then hidden. If that selected OAuth connection expires or
needs attention, Studio asks for reconnection; it does not silently switch the
task to the legacy server key or a different account. The owner can explicitly
turn off **Enable for Work** to stop selecting that connection.

When no official Stripe OAuth connection is selected, the owner's Work mode
has four native read tools if the existing server `STRIPE_SECRET_KEY` is
configured:

- `stripe_account`: account identity, currency, and payment readiness.
- `stripe_balance`: available and pending balances, with live/test mode.
- `stripe_list`: paged payments, charges, customers, invoices, refunds,
  subscriptions, products, and prices. Customer email matching is exact.
- `stripe_retrieve`: a record by a previously discovered type and ID.

This bridge only sends `GET` requests to `https://api.stripe.com/v1/` and pins
API version `2026-11-18.endive`. It does not change the storefront payment
provider, checkout feature flags, or Stripe account billing. The model cannot
provide an API key, host, HTTP method, connected-account header, or arbitrary
API path. Returned fields exclude client secrets, bank details, and card data.
Each execution checks the active owner before reading provider data.

**Connections → Stripe fallback → Test access** performs a read-only account check.
“Configured” means a supported server key is present; “connected” requires a
successful provider response. The production build also prints a small status
diagnostic without the key, account identifier, balances, or private records.

For broader Stripe tools, use the **Stripe tools** preset and authorize the
official `https://mcp.stripe.com` OAuth connection. New presets enable Studio's
change permission. On Stripe's authorization page, choose **Read + write** for
the intended account and environment. An existing read connection has an
**Enable changes** action which starts renewed consent; its working read grant
stays active until authorization completes. Cancelling does not replace it.
Studio's change permission permits calling the provider's available tools; it
cannot grant a Stripe role or override the account/environment permissions
chosen at Stripe. Tool discovery alone does not prove a financial write is
authorized. Stripe account rules and charges for business actions remain in
effect. No payment is created, refunded, or changed by setup or access checks.

Official references:

- [Stripe MCP](https://docs.stripe.com/mcp)
- [Stripe API versioning](https://docs.stripe.com/api/versioning)

## Semrush

Open Plugins, Semrush, Connect and paste an API key from the Semrush profile. The
connection is read-only and uses the official MCP server. It can hold up to 20 keys:
**Use** switches, **Check** tests a key without switching, **Remove** deletes it. All
keys are inside the connection's encrypted secret; the browser receives names and the
last four characters only. Removing the key in use leaves none in use until the owner
chooses one. Signing in with Semrush (OAuth) remains available. Semrush decides which
plans may use its MCP server and how many API units each account has.

## Gmail

Use the **Gmail** preset in Connections. It targets Google's official
`https://gmailmcp.googleapis.com/mcp/v1` endpoint. Studio supports Google's
stateless `2026-07-28` protocol and owner confirmation forms, including the
request-bound confirmation required for supported send/reply/forward tools.
Studio discovers the actual tool list and uses the account's granted scopes.
Older `/mcp/v1self` connections keep their limited tool set until the owner
chooses **Enable changes** or **Upgrade Gmail tools** and finishes renewed
consent. Their existing endpoint and read grant remain usable during upgrade.

Google requires a registered OAuth app for this connection; it does not support
dynamic registration or client-ID metadata documents.

1. Open Google's [Gmail MCP setup guide](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server)
   and choose **Set up personal mode** for a single-owner account, or configure
   a Google Cloud project with Gmail API and Gmail MCP API enabled.
2. Create a **Web application** OAuth client. Select **Use this client for an
   AI-powered agent**. Register this exact redirect URI:
   `https://www.moleculedept.com/api/customer-config?studio=oauth_callback`.
3. In Studio's Gmail connection form, enter the generated **OAuth client ID**
   and **OAuth client secret**, then save. These are encrypted on the server;
   edit forms never reveal them. Blank edit fields retain saved credentials.
4. Choose **Authorize**, continue to Google's page, and approve the requested
   account access. OAuth uses PKCE, a browser-bound one-use state cookie,
   server-side token exchange, and offline refresh permission.
5. After returning to Studio, choose **Test** and enable the connected account
   for Work.

Read-only Gmail connections request `gmail.readonly`. When the owner enables
changes, Studio requests `gmail.modify`, `gmail.compose`, and
`gmail.settings.basic`. Changing that permission requires a new consent grant.
New presets request changes by default; existing records are never silently
upgraded. A returned partial Google scope grant cannot replace working access.
Google's own account, organization, and form-elicitation policies still apply.
Saving an OAuth app or discovering an anonymous tool catalog never marks the
account connected; account authorization must complete first.

No email is sent by setup, saving, authorization, or a connection test. Work
uses only tools exposed by Google and allowed by the connection's permissions.
Outgoing messages require the owner's requested recipients and purpose.

A second mailbox is added with **Connect another account** under Gmail, with the
client ID and secret of its own Google app. Name the connection after the
mailbox. The affiliate outreach uses only moleculedept.partners@gmail.com, and
only once that mailbox has shown this address itself. Every finished Google
sign-in turns asking before changes on again, so turn it off afterwards for the
outreach mailbox.

## Typefully

The **Typefully** preset posts to X for Marketing. Before each post the daily
run reads which tools and fields Typefully offers; if they do not fit, nothing is
posted and Marketing says why.

When Google asks for a confirmation, Work pauses on the existing tool step and
shows Google's message and offered choices. Nothing is selected or approved
automatically. The owner can submit a choice, decline, or cancel; decline and
cancel end that task without another model attempt. Accepting resumes the same
tool and exact arguments. The continuation is encrypted, expires after ten
minutes, and is bound to the owner, run, step, connection, authorization grant,
endpoint, and arguments. It is never sent to the model or browser. Unsupported
confirmation formats stop before the action rather than being auto-accepted.

Official reference for the protocol, confirmations, and endpoint differences:
[Google MCP approvals and endpoints](https://developers.google.com/workspace/guides/mcp-elicitation).
