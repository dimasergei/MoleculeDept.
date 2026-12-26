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
  symlinks are checked against the selected folders. A file outside them is
  written only after you said yes to that write in Studio (see "What waits
  for your yes in Studio"). The reading, listing and searching operations
  never reach outside them.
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

## What waits for your yes in Studio

Studio holds these operations back until you have said yes to them on a
card in the Studio page:

- `ssh_exec`, `git_commit` and `git_push`.
- `write_file` and `edit_file`, when the file is outside the paired work
  folders. Inside them they run without a card, as before.

The card is made on this computer, and making it changes nothing: no file
is written, nothing is staged, committed or pushed, no connection to the
server is made and no checkpoint is taken.

- For a command the card shows every command line in full, word by word,
  in the order it would run, and the folder it would run in. `git_commit`
  adds `git status --short`. `git_push` adds the branch the request really
  names, the commit it points at and that commit's subject.
- For a write the card shows the real path of the file (links followed),
  whether that is outside the work folders, whether the file is new, and a
  diff. To make the diff the companion reads that one file, also when it
  is outside the work folders, so its lines are sent to Studio before you
  have answered. The reading, listing and searching operations never
  reach outside them.

An operation that would be refused anyway (the server tool is turned off, a
push to `main`, text that is not in the file, a stale SHA-256) is refused
in the same words and you are shown no card. Secrets appear as `[redacted]`
on a card and a long diff or status is shortened. A command is never
shortened: one that does not fit on a card in full is refused.

When you approve one card, the companion works out again, just before it
runs, what it is about to do. If that is no longer what you saw (the
command line, the server or key, the status of the repository, the commit
a push would send, the bytes of the file), nothing is run and the task is
told to ask again. When you approve a kind of operation for the rest of
the task, later ones run without this comparison. For writes such an
approval names a folder and covers only files that really are in it or
below it: a link in it that points elsewhere is not covered.

A write outside the paired work folders is possible only with that yes.
Without it the companion itself refuses the write, as it always has. With
it the usual rules still hold: 30 KB per `write_file`, the SHA-256 of the
file being replaced, all edits of an `edit_file` or none. No checkpoint is
taken for such a write, because a rollback only restores files inside the
work folders; the result says so.

`run_command` is not covered. It runs whatever the shell line says, with
your user's permissions and without a card, so it can also commit, push,
connect to the server or write anywhere on this computer. For the three
commands above it is Studio that waits for your answer: the companion
checks an approved card, and runs a command that reaches it without one as
it did before. The cards are a check on these operations, not a barrier on
a computer that has the Commands permission.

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


## Server (SSH) and code tools

Update the companion to get these operations: download it again from Studio,
put the files where the old ones were and start it. The pairing is kept. Studio
sends these operations only to a companion that reports it supports them, so an
older copy is never asked. While an older copy is online, Studio's list of
computers says that an update would add the code tools.

**Code tools** need the Files permission and stay inside the paired work
folders, including through symlinks. The one exception is an `edit_file`
you approved in Studio for a file outside them (see "What waits for your
yes in Studio"):

- `edit_file` replaces exact text in a file. Each piece of text must match
  once, unless it is told to replace every match. If any edit in a request
  fails, nothing is written. An edit through a symlink changes the file the
  link points at (the link stays a link), and only when that file is inside a
  work folder or you approved that edit. The file keeps its permissions and
  its line endings: in a Windows-style (CRLF) file the new text is written
  with CRLF. A file that is not valid UTF-8 is refused instead of being
  damaged.
- `grep_files` searches file contents with a regular expression.
- `glob_files` finds files by name pattern, such as `src/**/*.js`.
- `read_lines` reads a range of numbered lines from a text file.

Searches skip `.git`, `node_modules`, binary files and files over 2 MB. Only
regular files are read; a pipe or device inside a work folder is refused.
Patterns for `grep_files` and `glob_files` are matched on a separate thread,
so Stop works during a search, and a search that runs longer than 60 seconds
is stopped.

**Server SSH** lets Studio run commands on the Studio server through this
computer, with the SSH key stored here. It comes with the Commands permission
and needs no other step: a model that may run commands on this computer can
already run `ssh` with the same key, so a second switch would not be a
barrier. Each command sent through the server tool first waits for your yes
on a card in Studio (see "What waits for your yes in Studio"). To turn the
server tool off on this computer run
`node companion.cjs ssh-disable` and restart the companion;
`node companion.cjs ssh-enable` turns it back on. The choice is kept when
you pair this computer again (`forget` followed by pairing resets it to on).
`node companion.cjs status` and the first lines the companion prints when it
starts show whether the server tool is on. If a model must not reach
the server, do not give this computer the Commands permission, or keep the
server key off it (or protect the key with a passphrase only you can enter).

The server and key come from `~/.studio/.env` or the environment. The
companion does not read a `.env` or `.studio/config.json` from a work folder:

```sh
STUDIO_SSH_HOST=user@your-server
VPS_SSH_KEY=~/.ssh/studio
```

A command on the server is stopped after 90 seconds. Its output is capped at
20,000 characters and shortened further if needed to fit one result (30,000
bytes, so the task always reads a whole result); a shortened result says so. The command is run as
`ssh -i <key> ... -- <host> <command>`: the `--` before the host stops ssh
from reading the host or the command as one of its own options. A command
that starts with `-` is refused as well, and so is a host or key that starts
with `-`. Enabling SSH gives Studio the same access to the server that this
key gives you.

Results from these operations pass through a redactor before they leave the
computer. It replaces API keys, tokens, passwords and private keys it
recognises with `[redacted]`. This is best-effort pattern matching, not a
guarantee: it can miss a secret in an unusual format. The older `read_file`
and `run_command` operations are not redacted.

**More code tools** (companion protocol 2). Studio offers these on its own
when this companion is online; nothing has to be switched on:

| Operation | Needs | What it does |
|---|---|---|
| `code_batch {operations}` | Files | Up to 8 reads (`read_lines`, `grep_files`, `glob_files`, `list_files`, `git_status`, `git_diff`, `checkpoint_list`) in one round trip |
| `checkpoint_list`, `checkpoint_rollback {id?, force?}` | Files | Every `edit_file` and `write_file` inside the work folders is copied first; a rollback restores those files. With an `id` it also undoes every newer checkpoint of the same conversation. A file that something else changed since is left alone unless `force` is true |
| `read_image {path}` | Files | Saves a PNG or JPEG (up to 1.5 MB) in Studio and returns its `file_id`, which `inspect_image` takes |
| `git_status`, `git_diff`, `git_branch`, `git_commit`, `git_push` | Commands | Git in a work folder (`cwd` optional). Push never forces and refuses `main`/`master`. A commit and a push wait for your yes in Studio |
| `run_tests`, `run_lint` | Commands | The project's detected test or lint command, stopped after 85 seconds |
| `web_search`, `web_fetch` | Commands | Search the web and read a page from this computer, with the search settings in `~/.studio/.env` (DuckDuckGo when none are set). Private and local addresses are refused unless `STUDIO_ALLOW_PRIVATE_FETCH=1` |
| `mcp_tools`, `mcp_call` | Commands | List and call the MCP servers under `mcpServers` in `~/.studio/config.json` (the ones the Studio CLI uses). They start on first use and stop with the companion. Each server runs on its own: one that stopped (or, for a `url` server, ended its session) is started again on the next call, and one that could not start is tried again after a minute, then less often, without disturbing the others. Two servers whose names differ only in punctuation would get the same tool names: the second is left out, with that reason, until one is renamed |

Checkpoints are copies of the files as they were, kept in
`~/.pure-studio/checkpoints` with owner-only permissions. Each conversation
has its own list (the last 100, for the 24 conversations that wrote most
recently), and a checkpoint id is never used twice.

A rollback puts the files back as they were at that checkpoint. It does not
undo the effects of commands. It changes nothing at all when it cannot be
whole:

- If a file was changed after the conversation wrote it (by another task,
  by a command or by you), the rollback is refused and names every such
  file. That covers a change since its last write and one between two of
  its writes. Asked again with `force: true`, it puts the old content back
  over those changes.
- If a folder or a link now stands where the file was, a file stands where
  its folder was, or the file is no longer inside a paired work folder, the
  rollback is refused. Move it out of the way first.

`write_file` is never refused because its copy could not be taken (a full
disk, for example); the result then says that the write cannot be undone.
`edit_file` is not made without its copy.

The copies are deleted when a checkpoint is rolled back, when the companion
stops or is disconnected, and by `node companion.cjs forget`; any left by a
companion that was killed are removed the next time it starts.

On Windows the git, test and lint operations are not available yet (they
run through `sh`); Studio does not offer them for a Windows computer. Use
`run_command` there. Everything else in the table works.

`ssh_exec` refuses a command that would wipe the server (for example
`rm -rf /`, formatting a disk, or a forced push to `main`), with the same
check the Studio CLI uses. A command sent over SSH starts in the account's
home folder, so `rm -rf *` on its own is refused as well. The check reads
the command text, so it stops plain mistakes and not a command written to
get round it. `run_command` on this
computer is unchanged and has no such check.

When a Work task starts and a companion with these tools is online, Studio
tells the model which computer it is and what it may do there, so the task
can use the tools from its first step. With several such computers online
it names each one with its work folders, and the model picks by folder. The agent loop of the Studio web app
is otherwise unchanged, and its saved MCP connections keep working as
before. Two things the CLI has are not companion operations: the to-do list
(hosted Studio keeps its own task notes) and subagents, which would spend
your model credits from this computer outside the task's own budget.

The same tools, and more, are available in a terminal through the Studio
CLI; see `docs/studio-cli.md` in the repository, including its "Known
limits" section.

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
