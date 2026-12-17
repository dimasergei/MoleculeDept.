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
4. In https://getpurelabs.com/admin-studio.html open **Workspace → Computer**.
   Choose the permissions you want, then generate a pairing code.
5. Run the pairing command shown in Studio. Replace the work-folder placeholder
   with a real folder on this computer. For example:

   ```sh
   node companion.cjs pair --site https://getpurelabs.com --code YOUR_CODE --root "/path/to/work" --shell --browser
   node companion.cjs start
   ```

   Windows example:

   ```powershell
   node companion.cjs pair --site https://getpurelabs.com --code YOUR_CODE --root "C:\Users\YourName\Documents\Studio" --shell --browser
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
On macOS 14+ run `node companion.cjs setup-desktop com.apple.TextEdit com.apple.Preview` in the extracted folder. Include only the apps you approve. Review the Accessibility and Screen Recording prompts. The command builds `~/.pure-studio/pure-desktop` and replaces your app selection. The helper has no network service. It runs via the existing opted-in paired shell and its job journal, cancellation and activity log. Shell is powerful OS-user access, not an app sandbox. Use APIs and Chrome instead whenever possible.

Choose locally which apps may be targeted by writing a JSON array of bundle identifiers to `~/.pure-studio/desktop-apps.json`. Supported apps include Pages, Numbers, Keynote, Word, Excel, PowerPoint, Calculator, TextEdit, and Preview (`com.apple.calculator`, `com.apple.TextEdit`, `com.apple.Preview`). `permissions` only checks access. `launch BUNDLE`, `switch BUNDLE`, `inspect BUNDLE`, `screenshot BUNDLE new-file.jpg`, `click BUNDLE x y`, `scroll BUNDLE signedPixels`, `key BUNDLE Tab` and `type BUNDLE` (one line on stdin) operate on the approved app. Click coordinates are relative to the active window. Keep screenshots in an approved work folder. No password manager, global hotkey driver, clipboard harvesting, or whole-screen recording. Ctrl+C stops Companion; revoke it in Studio to disable remote dispatch.
