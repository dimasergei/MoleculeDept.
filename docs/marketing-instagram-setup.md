# Marketing: affiliate outreach and the Instagram connection
Updated: 2026-12-25

## Already implemented
- The Marketing tab has three sections: Affiliate outreach, Instagram assistant and AI visibility. The older panels (Prospects, Conversations, Email Inbox, Instagram Inbox, Analytics, Settings) were removed on 25 December 2026. Their records stay in the database, and everyone who was a prospect is listed under **Everyone on your list**.
- Server-owned Supabase table `public.ap_marketing_workspaces`; revision checks prevent silent overwrites between browsers.
- Instagram OAuth start and callback via the existing Vercel `/api/customer-config` function (no extra Hobby function).
- Meta-signed inbound Instagram webhook deployed as Supabase Edge Function `alta-instagram-webhook` with `verify_jwt=false`, and raw HMAC signature validation before database writes.
- Encrypted Instagram access tokens; inbox sync; one-at-a-time manual answers, inside a chat of the assistant, to people who already wrote within the supported window.
- The Instagram assistant (Marketing → Instagram assistant), off by default. It answers people who wrote first about the affiliate program. The Studio worker runs it every minute.
- No unsolicited DMs and no profile scraping. A person who never wrote or commented gets nothing from the app.

## Required account-side setup (cannot be done without Meta app access)
1. Ensure the PURE Instagram account is Professional (Business or Creator). Sign into [Meta Developers](https://developers.facebook.com/apps/) and create/select the Business app with **Instagram API with Instagram Login**.
2. Request `instagram_business_basic` and `instagram_business_manage_messages`; App Review/Advanced Access may be needed for customers outside app roles.
3. The site sends `https://altapurelabs.com/api/instagram/callback` as the OAuth redirect URI. Meta accepted that address when the account was connected in November 2026, and that domain forwards to www.moleculedept.com with the code intact. **Marketing → Instagram assistant → Instagram account** shows the address in use.
   To move to the store's own domain, first add `moleculedept.com` under App Domains and `https://www.moleculedept.com/api/instagram/callback` as a valid OAuth redirect URI in the Meta app. Then set `INSTAGRAM_CALLBACK_ORIGIN` to `https://www.moleculedept.com` in Vercel and redeploy. In the other order Meta answers "Can't load URL".
4. Set in the **Vercel pure Production environment** (never in public JS or in chat):
   - `INSTAGRAM_APP_ID`: Instagram Login product's client ID
   - `INSTAGRAM_APP_SECRET`: matching Instagram Login product secret
   - Optional: `INSTAGRAM_TOKEN_ENCRYPTION_KEY`: independent random 32-byte hex key. If omitted, the existing `PARTNER_BANK_ENCRYPTION_KEY` is used through domain-separated derivation.
   - `VENICE_API_KEY` for the assistant, the drafts and the AI visibility check. It is the same key that Studio uses.
5. Set in **Supabase Project → Edge Functions → Secrets**:
   - `INSTAGRAM_APP_SECRET` — same Meta Instagram client secret for HMAC signing
   - `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` — a new high-entropy random value you choose.
   - Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the Edge runtime.
6. In the Meta app Webhooks config, use callback:
   `https://mqtitxfsdphqbsxhwdma.supabase.co/functions/v1/alta-instagram-webhook`
   and enter the same `INSTAGRAM_WEBHOOK_VERIFY_TOKEN`. Subscribe to `messages` and `message_echoes` if Meta lists it (and `comments` for the comment option).
7. Redeploy the Vercel project so the new environment variables are available, open **Marketing → Instagram assistant → Connect Instagram**, and authorize the Professional account.
8. From a separate Instagram account, message the connected PURE Instagram account to open a conversation. In Marketing → Instagram assistant, choose **Check connection**. If something is missing, the list says what.

## Instagram assistant
Released on 25 December 2026, and switched on. The migration, the Edge Function (version 7) and the site are live; see the
[release record](instagram-assistant-release-20261225.md). Instagram itself refuses the inbox sync with Meta code 200,
"Cannot call API for app ... on behalf of user ...", which is a withdrawn permission, not an expired login. Choose
**Connect again** in Marketing → Instagram assistant and sign in to Facebook before expecting an answer to anybody.
This keeps the stored messages. **Disconnect** deletes them, so it is never a step of connecting again.
After the sign-in Meta returns to the same section, which says what happened and checks the connection.

1. Release in this order: the migration `20261225190000_instagram_assistant.sql`, then the Edge Function, then the site. The new function writes a column that the migration adds.
2. In Marketing → Instagram assistant choose **Check connection**. It asks Meta what works and subscribes to new messages.
3. Try it in **Try it yourself**, then choose **Turn on**.
4. Comments need the `instagram_manage_comments` permission and the `comments` webhook field in the Meta app. Without them, leave that option off.
5. A follow-up after 24 hours is a draft. Send it from the Instagram app, then choose **Mark as sent**.

## Security
The CRM, OAuth state, IG account, and message tables deny `anon` and `authenticated` direct access; only the server-side service role accesses them. Meta webhook POSTs require a valid `X-Hub-Signature-256` derived from the Meta app secret. OAuth uses one-time 10-minute state records. Access tokens are encrypted at rest with AES-256-GCM.

## Known limits
- Instagram API cannot start unsolicited conversations; sending requires prior inbound messages and relevant platform messaging eligibility.
- Nothing is written without an API key for Venice. A first message falls back to the template when the AI does not answer.
- Webhook receives no events until configured and Meta permission subscription is approved.
- CRM uses optimistic locking; concurrent edits from two browsers can produce a visible conflict that requires refresh.
