# PURE Studio companion

The companion lets your private Studio workspace use folders, run commands, and
operate a separate browser on a computer that you pair. It works on Windows,
macOS, and Linux with Node.js 22 or newer. Your computer must remain awake and
this program must remain running for local tasks to continue.

## Install and pair

1. Install the current Node.js LTS from https://nodejs.org/ if needed.
2. Extract the companion ZIP into a permanent folder and open a terminal there.
3. For browser control, run `npm ci`, then `npm run browser:install`.
   For files and commands alone, no dependency installation is required.
4. In https://www.moleculedept.com/admin-studio.html open **Workspace → Computer**.
   Choose the permissions you want, then generate a pairing code.
5. Run the pairing command shown in Studio. Replace the work-folder placeholder
   with a real folder on this computer. For example:

   ```sh
   node companion.cjs pair --site https://www.moleculedept.com --code YOUR_CODE --root "/path/to/work" --shell --browser
   node companion.cjs start
   ```

   Windows example:

   ```powershell
   node companion.cjs pair --site https://www.moleculedept.com --code YOUR_CODE --root "C:\Users\YourName\Documents\Studio" --shell --browser
   node companion.cjs start
   ```

   Omit `--shell` or `--browser` when that permission is not needed. Both the
   permissions you select in Studio and these local flags must allow a feature.
   For multiple folders, use a quoted colon-separated list on macOS/Linux or a
   semicolon-separated list on Windows.
6. Wait for Studio to show the computer as online. If browser access is enabled,
   sign into your services manually in the companion's browser window. It keeps
   that separate profile for later work; it does not copy another browser's
   cookies or passwords.

## Keep the Mac connected

After pairing the companion and testing it once, stop any foreground instance.
On macOS run `node companion.cjs install-service` from its permanent directory.
It installs a user LaunchAgent (no sudo), automatically starts at login,
reconnects after network interruptions, restarts after a crash, and requests
that macOS remain awake while connected to power. It cannot override lid
closure, shutdown, logout, or system security permissions.

Use `node companion.cjs uninstall-service` to stop/remove the login service.
Your pairing, work folders, browser profile and completed receipts are retained.
If updating, stop the service before replacing its source and reinstall it.

## What the permissions mean

- **Files:** list/read text files, create or update files, and transfer browser
  uploads/downloads inside the selected folders. Existing text files require
  the SHA-256 returned by a recent read before an update. File paths through
  symlinks are checked against the selected folders.
- **Commands:** execute shell commands as your operating-system user. This is
  full local command access, not a sandbox restricted to those folders. The
  selected folder determines the starting working directory. Enable it when
  you want Studio to code, install dependencies, run tests, or operate local
  tools. Commands have a 90-second execution limit per operation.
- **Browser:** navigate, inspect pages, use buttons/forms/tabs, scroll, take
  screenshots, and upload/download files when Files is also enabled. Account
  access is whatever you have signed into in this browser profile. Native
  desktop applications are not exposed through a cross-platform UI driver;
  supported local command tools can operate them when Commands is enabled.

Paired-device tokens and browser sessions stay on this machine. Tool results,
requested file contents, and screenshots are sent to your private Studio so the
model can work with them. Do not include a secret in a prompt unless the task
requires its use.

## Stop, revoke, and recover

Press **Ctrl+C** to stop the companion. Studio's **Stop** button requests durable
task cancellation, and the companion checks for cancellation while working.
Already-completed external changes cannot be undone by stopping a task.

Disconnect a computer in Studio to revoke its token. Run
`node companion.cjs forget` to remove the local pairing as well. The browser
profile is under `~/.pure-studio/browser-profile`; deleting that directory also
removes its saved local browser sessions. `node companion.cjs status` displays
the paired site, permissions, and folders without displaying the token.

If the connection drops, completed results are delivered again without running
the operation again. If the program stops during an operation, Studio marks the
effect as uncertain. Inspect that operation before submitting another one.

## Practical limits

Files are limited to 20 MB; text reads and writes use bounded chunks. Browser
downloads use a new filename and never replace an existing file. The companion
is not a background service until you configure it with your operating system's
normal service or startup manager. It cannot operate while the machine is off,
asleep, or disconnected.

## Update an existing installation

Wait until the companion is idle, stop it with Ctrl+C, and replace the program
files in its existing permanent directory with the new ZIP contents. Run
`npm ci` if browser dependencies changed, then restart `node companion.cjs start`.
Keep `~/.pure-studio` intact: it holds pairing, the browser profile, app grants
and recovery receipts. A normal file update does not require re-pairing. Do not
erase a receipt or repeat a command to clear an uncertain result.

For native macOS use, recompile the helper after updating its Swift source.
The downloaded ZIP contains source, not a prebuilt signed application.

## Optional macOS native helper (1.1)
On macOS 14 or later, run `node companion.cjs setup-desktop` in the extracted directory. With no arguments this authorizes desktop-wide control. Review the macOS Accessibility and Screen Recording prompts. Existing installations keep their previous permissions until you run setup again. The paired computer must have shell access enabled.

The helper lives at `~/.pure-studio/pure-desktop`. Use `apps` to find installed running applications and `permissions` to check OS grants. Use a bundle identifier or `front` for the active app. Available operations include launch, switch, inspect, screenshot, click, scroll, key and type. For desktop-wide mode, `desktop-click front X Y` uses global display coordinates and `shortcut front cmd+s` sends a keyboard shortcut. Secure input is blocked. Disconnect the paired computer in Studio to stop remote dispatch.

## Background iPhone access on macOS

Pair this companion once with command access on your own Mac. Finish the Mac
Ollama login setup first. Stop any manually started companion with Ctrl+C.
From this permanent folder run `node companion.cjs enable-phone` once.
This restarts the companion login service. Keep the displayed code private.
On iPhone disconnect any old tab link, then use Free → Mac models → Pair Mac.
The new link works with Studio and Terminal closed, including after login.
Keep the Mac awake, online and signed in. Desktop interaction needs an unlocked
session and macOS permissions. The companion browser opens on demand.
Use `node companion.cjs disable-phone` to remove the model code and restart
the normal companion, or uninstall-service to stop both. Disconnect the device
in Studio to revoke access. Re-pair after revocation or device token expiry.


### PureStudio Suite (native model tools)

This capability is separate from shell and browser permissions. In Admin Studio's Companion pairing form, enable **Allow PureStudio Suite reports and audit operations**, then pair using the generated `--suite` flag and start the current Companion archive. For an existing paired Mac, use **Allow Suite access** on its device card, update the Companion archive, then run `node companion.cjs suite-enable` and restart the Companion service. This preserves the existing device ID, token, phone pairing and browser data. Revoking Suite access on that device card blocks native requests at the server without unpairing the Mac. The local Suite server must already be running on the same Mac at `127.0.0.1:8000`. It is never exposed on the network.

In a saved Work conversation with a compatible tool-capable Venice, Free, Local Ollama or RunPod model, ask for saved PureStudio audit or SEO evidence. Studio discovers the paired device, then invokes `suite_catalog`, `suite_read` or the audit operations through its normal Computer tool. There are 57 named summary/report actions and structured audit history, filtered report, individual-page and diff reads. Named workspace reads cover Autopilot plan/run states, SEO drafts/topics, indexing receipts, ranking evidence, Ads saved watches, Video job states, CRM counts, mobile-job states, browser-profile counts and service configured flags. These are projected views; no raw credentials, contact lists, source file locations, device serials or proxies are returned. Credentials, raw private state, external messages and publication are not available through this bridge. A requested, scoped repository change uses the existing GitHub connection and permission rules.

To allow a requested public PURE crawl, connect Proton VPN as usual and run `node companion.cjs suite-vpn` in the Mac Terminal; confirm the prompt. This grants 15 minutes of local audit permission only. An expired grant blocks new jobs; existing jobs can complete or be cancelled through the Companion if started by it. Revoke with `node companion.cjs suite-vpn-revoke`. Audit start returns a job ID, not a completed result. A requested due public-link check can also use suite_discover; it cannot enable the campaign, exceed its existing cooldown or budgets, send outreach, or prove new backlinks by itself. Read the actual job's status and evidence before acting. The local suite still enforces its own access rules; a login/403 must be handled locally. The original manual `/suite` flow remains unchanged.

Model-native operation coverage is intentionally explicit, not a general proxy for the 165 local API operations. Account settings, contact or publishing operations, credential management, unrestricted network jobs, arbitrary paths and other side effects remain in their existing local operator interfaces.

When local Team access/governance is configured, the Suite owner must provision its distinct native credential with `cd ~/purelabs-suite && ./venv/bin/python -m dashboard.governance native-enable --confirm`. This saves a protected local credential for Companion without exposing a browser password/session or token. Revoke at any time with Suite's `native-disable` command; browser access and the existing Admin Studio pairing are unchanged. Restart the Suite after upgrading its source, then update Companion. If governance is unconfigured, no credential is needed.


### Expanded native Suite controls

The existing Work composer and Computer tool stay unchanged. `suite_search` lazily finds reviewed operation names, grouped by workspace, and returns exact runtime OpenAPI fields and effect class. `suite_invoke` uses only one reviewed name, named path/query parameters and JSON body. Normal local reads and requested management actions use the current Work conversation. All model routes use the same capability; no arbitrary HTTP route, raw shell, or public loopback address is exposed. Upgrade Companion to the current archive to advertise protocol 2.

For consequential effects (including publication, email, provider cost, transfers or irreversible local changes), tool-capable hosted Work uses the existing confirmation card for one exact named payload. Approval is bound to the private durable checkpoint and forwarded separately from model arguments; Companion revalidates the same payload, VPN and existing service grants. Local planners or operations whose installed schema adds a confirmation requirement can instead return an approval ID and perform nothing. Run the provided `node companion.cjs suite-approve ID` command in your Mac Terminal. It displays the exact payload and asks for explicit approval; the same named action and payload may then execute once. VPN and provider permissions remain required separately. No model may set confirm/VPN fields or force an approval. Rejection and expiry block execution. Actual job completion is checked via the corresponding saved status operation.

The reviewed manifest contains 216 source operation entries (215 schema routes plus the hidden WordPress callback), of which 140 are eligible after runtime schema reconciliation; others include static UI, authentication/cookie/credential controls, private browser capture, unreviewed arbitrary workflow/automation, and file/binary transfers handled by existing tools. The locally installed Suite may advertise a different version; absent or new paths are never auto-enabled. The original operator UI and protected account flows remain available.
