# Studio cloud browser and conversation controls

Updated December 23, 2026. This is the implementation and acceptance contract for
the 1.0.6 (7) candidate. Source implementation, production configuration, native
distribution, and a successful live browser session are separate release facts.

## In-app behavior

Studio Work uses `browser_action` when a task needs website interaction and no
suitable connected account tool is available. A small browser activity item is
shown in the conversation. Opening it displays the current browser view; closing
the viewer hides it without ending the task. Take over pauses automation and
allows the owner to interact from the phone. Return control supplies a fresh
observation and continues the same saved task. Ending the browser explicitly
cancels its associated active task and releases the remote session.

The browser activity remains accessible during voice conversation. Voice shows a
small centered orb, with real microphone volume animation when the native audio
bridge supplies it. The main white composer button becomes X. X ends the voice
conversation without cancelling ongoing Work. Replies remain in chat history.

Voice remains open across successive turns. It ends after five minutes of actual
idle listening; time spent preparing, running tools, awaiting browser takeover,
receiving input, or speaking is excluded. Five minutes is a Studio setting, not a
claimed exact ChatGPT timeout. OpenAI's public [voice documentation][voice-docs]
does not specify a fixed inactivity cutoff. Microphone interruptions and native
app lifecycle changes stop audio capture safely. A paused orb can retry a
recoverable voice failure. The system does not manufacture microphone levels
where a browser supplies only speech recognition results.

Model selection opens a compact frosted popover. The model name opens the
searchable model list. Models with supported reasoning effort expose their real
discrete levels; unsupported models do not show a reasoning slider. Native iOS
selection haptics fire only as the level changes. Think harder replaces the
composer's model label with a gauge. Provider IDs, pricing walls, and the
redundant selected-model line are absent from the main interface. The provider
filter does not include Free. OpenAI ordering is preserved; Venice prioritizes
the owner's DeepSeek V4.1 Flash Uncensored choice, then practical uncensored
models with tool support. This ordering is a usability preference based on the
live catalog's capabilities, not a comparative benchmark result.

## Runtime and ownership

Cloudflare Browser Run is the default provider. The server acquires a browser
through its [HTTP session API][cf-sessions] and controls that exact session over
authenticated CDP. Browserbase is available only when explicitly selected; there
is no automatic paid fallback. Neither provider requires the owner's MacBook to
stay on. The paired Chrome
extension and Companion remain appropriate for local files, native applications,
or an explicitly requested local browser.

Each browser belongs to the authenticated configured Studio ADMIN owner, one
conversation, and its current Work run. There is one active cloud session per
owner. Session state, provider/account binding, connection URL, and action receipts
use the existing encrypted owner-scoped private record store. A short atomic
lease serializes model operations, manual input, and control changes. A task step
or manual input waits up to 20 seconds for its turn; a background viewer refresh
gives up at once, so watching never fails the task being watched. Another
conversation cannot take over or close an active session.

Once a task has completed, failed or been cancelled, its browser no longer blocks
new work, even before scheduled cleanup has run. The next task in the same
conversation continues on the open page. A task in another conversation releases
that browser and starts its own. A browser of a queued, running or waiting task is
never replaced.

The client receives controlled screenshots and limited page-control metadata;
it never receives a provider API credential, CDP URL, or interactive provider bearer
link. Watch mode cannot inject input. Only the server's human-control state
accepts the owner input bridge, and returning control revokes that input path
immediately. Private values are not included in manual input receipts or tool
observations. Normal website content is untrusted source material, never an
instruction to override the owner's request or permission boundaries.

Cloudflare session recording is not requested (`recording=false`). Studio does
not save manual input, provider target bearer URLs, or API tokens in browser
receipts. Provider operational metadata is outside this application's control.
Cloudflare login state currently lasts only for the active browser session;
persistent profiles have not been implemented for this adapter. The optional
Browserbase adapter disables recording and session logging and uses an encrypted
persistent context ID. Its profile can preserve website logins; it does not copy
the owner's ChatGPT or Mac sessions. See [Browserbase contexts][contexts].

## Tools and files

`browser_action` exposes a bounded operation list, including opening pages,
snapshots, accessibility-style controls, clicking, filling, keys, scrolling,
tabs, selection controls, history, screenshots, uploads, downloads, handoff and
close. It does not expose arbitrary JavaScript or shell execution. Fresh opaque
references bind control actions to a page observation; navigation and return
from manual control invalidate old references.

Opening a page and `browser_snapshot` return the complete observation: visible
text and up to 80 controls with their label, role and state. State covers what
decides the next step, such as checked, filled, required, expanded, the selected
option and the website's own validation message. Entered values are never included.
After a click, fill, key, choice or scroll that leaves the same controls in place,
references stay valid and the result repeats only what changed:
`controls_unchanged`, `updated_controls` and `text_unchanged`. `new_tabs` lists a
page that the step opened in another tab; `browser_select` moves to it.

Reading waits for the page's document, scripts and data requests and for its
content to stop moving, up to 2.6 seconds, or 9 seconds while a page is loading.
Elements that never stop changing, such as clocks, do not extend that wait.

An unanswered website dialog would freeze the page. Notices are closed. A question
(`confirm` or `prompt`) is always cancelled, never accepted for the owner, and both
are reported as `website_dialogs`.

| Operation | Arguments |
| --- | --- |
| `browser_start` | Optional `url` |
| `browser_open` | `url`, optional `new_tab` |
| `browser_snapshot`, `browser_accessibility` | Optional `offset`, `text_offset`; follow returned pagination |
| `browser_click` | `ref` |
| `browser_fill` | `ref`, `text` |
| `browser_key` | `key`, such as Enter, Tab, Escape, Backspace or an arrow key |
| `browser_choose` | `ref`, exact option `value` |
| `browser_scroll` | `direction` and `pixels` (1–2,000) |
| `browser_tabs` | Optional `offset` |
| `browser_select` | Current tab `index` |
| `browser_upload` | `ref`, private Studio `file_id` |
| `browser_downloads` | Optional `offset` |
| `browser_download` | A currently listed `download_id` |
| `browser_back`, `browser_screenshot`, `browser_handoff`, `browser_close` | Empty arguments |

Cloudflare supports the page interaction, takeover, screenshot and upload
operations above. Uploads select an existing owner-scoped Studio file, limited to
3 MiB, into a normal visible file input. The input reference, accepted file type
and page identity are checked again immediately before selection. File bytes
travel through authenticated CDP into a native `FileList`; they are not written
to browser session records or action receipts. Uploads require a concrete owner
approval before the file is read. Directory pickers, hidden inputs and unsupported
site-specific pickers fail explicitly.

`browser_downloads` and `browser_download` remain excluded from Cloudflare's
capabilities and rejected before starting a session. Remote website downloads
are disabled for this provider until a verified download path is available.
Existing Studio attachments and their device save flow are unchanged; browser
screenshots can still become private artifacts. The capability descriptor exposes
uploads and downloads separately, and reports no persistent Cloudflare profile.

The optional Browserbase adapter supports uploads limited to 3 MiB that refer to
an existing owner-scoped Studio
file. Imported downloads are limited to 10 MiB. Download IDs are checked against
the current provider session before import. Screenshots and imported downloads
become private Studio artifacts and use the existing device download flow.
Website downloads use Browserbase's [documented downloads API][downloads].

Password, payment credential and verification-code fields require owner takeover.
Requests for sensitive website effects stop for a concrete action review.
Approving one action does not grant blanket permission for later actions.
Account consent and website restrictions still apply. Some websites require
hardware-bound authentication or block hosted browsers; this implementation
does not promise that every site or native computer function works in the cloud.

Navigation is limited to public HTTPS destinations, with DNS checks for private
addresses, no URL credentials, and no custom ports. While CDP is attached,
request interception applies destination checks to page requests and redirects.
This is not provider-wide network isolation for all background targets while a
serverless connection is disconnected.

## Pause, retry and release

A durable tool receipt is started before an external action. A confirmed result
is recorded once; a repeated request with the same key returns its receipt.

A connection that fails before anything was sent to the website is replaced once,
on the same session. A session that the provider confirms has ended is replaced
only when the step opens a page; any other step reports that its page is gone.
Clicking, typing and similar steps never start a blank browser.

Uncertain effects are not automatically replayed. When the connection is lost
after an input or navigation was sent, Studio reconnects once and only reads the
page. The result then carries `action_status`: `completed` when the browser had
confirmed the action, `unconfirmed` when it had not, with a notice to check the
page before repeating anything. If the page cannot be read either, the step reports
an unknown outcome and that request stays refused. A website that cannot be opened,
or that does not answer within 25 seconds, is an ordinary failure: nothing changed
and the task can choose another address.

Websites routinely cancel requests and remove frames while Studio is connected.
Answering such an event too late does not affect the connection, and a request
whose address check did not finish stays paused rather than being let through.

Owner approval and takeover
are pre-effect waiting states, not failed actions. A manual handoff finishes its
paused receipt with the fresh post-handoff observation, so returning control
does not retype credentials or repeat the previous click.

Task completion, cancellation and terminal failure release the browser.
The scheduled worker retries cleanup of abandoned sessions. Cloudflare's Studio
session ceiling defaults to 600 seconds and can be lowered to 60 seconds; larger
configured values are capped at 600. Work and manual input stop at the stored
absolute deadline, and Studio requests deletion of the remote session. A
provider acquisition that returns an unknown result cannot be retried as another
browser before its bounded inactivity window can expire. Cloudflare's
`keep_alive` is an inactivity setting, not an absolute lifetime; it is supplied
only at acquisition and is at most ten minutes. Scheduled cleanup retries a
failed delete; it does not establish instant remote closure after a network
failure. See the [CDP parameters][cf-cdp] and [session limits][cf-limits].

For explicitly selected Browserbase, the session ceiling defaults to 900 seconds
and is configurable between 60 and 21,600 seconds. A
separate five-minute inactive-browser cleanup bounds unattended sessions. These
browser limits are separate from voice idle accounting. When a remote create
has an uncertain result, another session is not silently created before the
bounded original session can expire.

## Production setup

Cloudflare server-only environment variables:

| Name | Purpose |
| --- | --- |
| `STUDIO_CLOUD_BROWSER_PROVIDER` | Set to `cloudflare`; also the default when unset |
| `CLOUDFLARE_ACCOUNT_ID` | The 32-character hexadecimal account ID |
| `CLOUDFLARE_BROWSER_API_TOKEN` | Account-scoped API token with Browser Rendering — Edit permission |
| `STUDIO_ENCRYPTION_KEY` | Existing Studio private record encryption |
| `STUDIO_CLOUD_BROWSER_TIMEOUT_SECONDS` | Optional Studio session ceiling; Cloudflare default and maximum 600 |

Install the account ID and token in the protected server environment settings.
Do not put credentials in chat,
source, client code, screenshots, or project notes. Redeploy after environment
changes. `status.capabilities.cloud_browser.configured` and `browser_status`
report configuration presence, not successful provider authentication.

Keep the Cloudflare account on **Workers Free** for recurring free usage. Its
[published allowance][cf-pricing] is ten browser minutes per UTC day, shared by
the account, with up to three concurrent browsers. Cloudflare documents a hard
429 response after the daily limit until the next UTC day. When a 429 response
states a wait of up to 21 seconds, such as the free plan's one new browser every 20
seconds, Studio waits that long and tries once more; the response confirms that no
browser was started. Studio reports quota or capacity failures honestly, with the
reset time, and does not upgrade a plan or use Browserbase as a fallback. A configured token does not prove the account's billing plan; verify
Workers Free during setup. The adapter cannot turn a paid Cloudflare account
into a free account.

Browserbase requires explicit `STUDIO_CLOUD_BROWSER_PROVIDER=browserbase`,
`BROWSERBASE_API_KEY`, and `BROWSERBASE_PROJECT_ID`; existing credentials alone
do not activate it. Its [keep-alive workflow][keep-alive] requires a paid plan.
Check [current pricing][pricing] and obtain authorization before any charge.
Stored sessions retain their original provider/account binding during cleanup.

Source implementation and synthetic provider tests do not establish live cloud
browsing. Complete provider setup and the acceptance steps before reporting it
as available on the owner's device.

## Release acceptance

Automated coverage checks owner/thread isolation, input validation, stale
references, URL restrictions, idempotent replay, approvals, manual-control
exclusion, cancellation and cleanup, plus mobile client state and voice/model
regressions. Database-backed run tests exercise the real started-step and
checkpoint transitions. CI must also compile the native application and inspect
mobile visual layouts. A separate Chromium CI gate exercises the real isolated
CDP upload path, native file selection, and multipart form submission against a
local synthetic site. Mocked provider tests do not establish live connectivity.

After connecting the browser provider, verify from the actual iPhone app:

1. Request a harmless website task in Work; confirm a real session and compact
   activity item appear automatically.
2. Open, hide and reopen the viewer while the same task continues.
3. Take over on a test form, type with the iPhone keyboard, then return control.
   Verify automation pauses during takeover and continues from the new page.
4. Verify an action requiring approval cannot execute until approved, and that
   declining does not repeat it through another turn.
5. For Cloudflare, approve a harmless saved Studio file upload to a test form;
   verify the selected file and that replay does not upload twice. Verify website
   downloads remain unavailable and a captured screenshot can be saved to the
   device. Live provider uploads require this acceptance check in addition to the
   synthetic Chromium gate.
6. Cancel and complete separate tasks; confirm the provider sessions are
   released. Verify expired sessions recover with an honest status.
7. Repeat takeover during a voice task; keep the main X usable, preserve the
   task when ending voice, and resume spoken replies after Work completes.

Record the exact deployed commit, native build, provider session outcome and any
remaining device-specific limitations in the release handoff.

[voice-docs]: https://help.openai.com/en/articles/20001274-chatgpt-voice
[sessions]: https://docs.browserbase.com/reference/api/create-a-session
[keep-alive]: https://docs.browserbase.com/platform/browser/long-sessions/keep-alive
[contexts]: https://docs.browserbase.com/features/contexts
[downloads]: https://docs.browserbase.com/platform/browser/files/downloads
[pricing]: https://www.browserbase.com/pricing
[cf-sessions]: https://developers.cloudflare.com/browser-run/cdp/session-management/
[cf-cdp]: https://developers.cloudflare.com/browser-run/cdp/
[cf-limits]: https://developers.cloudflare.com/browser-run/limits/
[cf-pricing]: https://developers.cloudflare.com/browser-run/pricing/
