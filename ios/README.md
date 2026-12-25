# Molecule Dept. for iPhone

An installed private iPhone app with native Home, Orders, Inventory and Menu navigation, Molecule Dept. branding, and a retained Studio assistant panel. Existing business screens and authorization use the live store backend at www.moleculedept.com. There is no public sign-up or embedded credential. It is not a Safari shortcut.

The app shows as **Molecule** on the Home Screen. These internal names stay as they were, because changing them would break the installed app or its release setup: the `PureStudio` project and scheme, the bundle ID `com.getpurelabs.Pure`, the `PURE-iOS` user agent and the `PureNative*` page interfaces.

## Version 1.1.0 (build 10)

- The name, icon, launch color and Ask Studio button use the Molecule Dept. brand. After a brand change, run `node scripts/ios-brand-assets.cjs` from the repository root to redraw the icons.
- Plugins can be connected from the phone. **Continue authorization** opens the system sign-in sheet, which keeps your Safari sign-ins. The server returns the reply to the app at `moleculedept-studio://oauth`, and the app finishes the connection in its own web view, which holds the cookie that proves it started the request. The conversation and draft stay open. Earlier versions always ended with “belongs to another browser”. This needs the server change released with this version.
- Home & analytics, Messages, Lab accounts, Partners and Card payments use the app's tabs and Back button in place of the web menu.
- The published site includes `admin-mobile-app.css` again. A cleanup step had removed it, so installed apps lost their phone layout. This fix reaches earlier versions too.

## Upload without GitHub Actions

On a Mac signed in to the PURE team in Xcode 26 or later, run `./Upload-TestFlight.command` from this directory. The command archives the project and uploads only to internal TestFlight. Check processing and tester availability in App Store Connect.

## Install on your iPhone

For releases started from a phone, use the [internal TestFlight workflow and setup guide](TESTFLIGHT.md). The hosted Mac builds the app; Apple API access and signing authorization must be configured before the first upload.

1. Open `PureStudio.xcodeproj` in Xcode on your Mac.
2. In **Xcode → Settings → Accounts**, sign in with your existing Apple Developer account. Select the **PureStudio** target, open **Signing & Capabilities**, leave automatic signing enabled, and select your team. The suggested bundle ID is `com.getpurelabs.Pure`; change it only if your account already uses it for another app.
3. Connect your iPhone, trust the Mac if prompted, select the iPhone as the run destination and press **Run**. Enable Developer Mode on the phone if Xcode requests it. Sign in to PURE with your existing admin username and password.

TestFlight is not required for direct Xcode installation. No signing key, Apple password, provider key or admin password belongs in this repository.

## What is included

- Native navigation with persistent signed-in web sessions shared across operational screens.
- Live Home order counts, paid order value separated by currency, date ranges and recent orders.
- Existing Orders, Inventory and Marketing workflows and team permissions.
- Studio opens full screen from **Ask Studio** or **Menu**; closing it preserves its conversation. Work execution belongs to the backend and paired Mac, not the phone process.
- Native Save/Share for downloads, direct Camera, Photos and Files pickers, error recovery and foreground event refresh.

The native app hosts existing authenticated PURE screen implementations. Studio voice uses WebKit speech recognition and system speech synthesis, with explicit microphone and speech-recognition permission descriptions. The hosted voice session keeps listening between conversation turns while Studio stays open; backgrounding or closing Studio stops microphone use. Actual voice permission, recognition, playback and Bluetooth behavior require verification on the owner's device. No new push-notification service is included.

## Free models in Ask Studio

Open **Ask Studio → Model settings → the current model → Free**. Choose **Standard** or **Modified**. The phone uses the same hosted catalog, account quotas, and saved server credentials as the site. A free selection has no paid fallback. Tap **Refresh** to check current availability. A signed-in app holding an older Studio page may need a complete close and reopen. These hosted changes require no new app binary.

For models downloaded to a Mac, sign in to the same PURE owner account on both devices.

1. On the Mac, choose **Free → On this Mac**. Pick a model for the Ollama setup commands. Keep the listener bound to loopback with cloud access disabled.
2. Choose **Connect Ollama → Share with iPhone**. Keep this tab open and the Mac awake.
3. On the phone, choose **Free → Mac models → Pair Mac**. Paste the private code, tap **Connect to Mac**, select a ready model and tap **Send to Mac**.
4. Choose **Stop sharing** on the Mac to revoke the code. Use **Disconnect** on the phone to clear its saved pairing. Studio can restore the pairing when you reopen Local models on both devices if device storage is available. The Mac sharing tab must remain active for inference. A timeout stops the request without resending it. Invalid encrypted packets close the link.

The phone needs internet access to reach the Mac through PURE. Each request sends just the text entered in that panel. The devices encrypt each message with a fresh nonce using AES-GCM. Pairing secrets stay out of API requests, URLs and browser storage. The relay hands each encrypted packet out once and refuses it after 75 seconds. The Mac verifies the installed model digest and cloud setting on every run. No command access, public Ollama port, file permissions or companion installation is required.

## Verification and release status

The `Build PURE iOS` workflow compiles unsigned Simulator and iPhone release builds and installs/launches the Simulator app. Its screen review uses synthetic records. The native check uses no credentials and requires an attached, visible WebView with a rendered, usable anonymous login form, a fresh launch token, HTTP 200, and exactly one allocated WebView; an alive process alone cannot pass. It retains later screenshots and fixed readiness/geometry diagnostics for stalled loads. Those diagnostics exist only in Debug builds when the launch explicitly sets `PURE_NATIVE_SMOKE=1`; they contain no form values, page text, identities or credentials. Direct-device signing, actual login, order/product updates, a Studio task that continues while the phone is locked, attachment handling and voice input must be verified on the owner's iPhone before calling the app accepted for operations.

## Updating an installed app

Version **1.0.5 (build 6)** opens Studio full screen immediately, without an intermediate sheet size. Reattaching the retained WebView or changing its actual bounds notifies the page after layout settles, so its composer can measure the current viewport. Business tabs pause their foreground work while Studio covers them and resume when it closes.

**Menu → Connections** routes within an already-loaded Studio document and preserves its conversation and draft. It does not start a native loading state for a fragment change that WebKit may complete without document-navigation callbacks. A route requested during an existing load is delivered after that document finishes. Retired navigation callbacks cannot complete or fail a newer retry.

It retains version **1.0.4 (build 5)**'s native file bridge. **Camera** opens the camera, **Photos** opens the system photo library picker, and **Files** opens the document picker directly. Camera and photo-library images become JPEG attachments so Studio's image models can read HEIC photos. The photo picker accesses only the photos the user selects and does not request broad photo-library permission.

**Download** passes the authenticated file's bytes to the app and opens the iOS share sheet, including **Save to Files**. The bridge accepts no remote URL or credential. Its messages must come from the top-level HTTPS Studio page on `www.moleculedept.com`, while that session is active. Names are sanitized and decoded sizes are checked against Studio's existing 20 MiB per-file limit. Picker batches accept up to 20 files and 32 MiB total to bound native/web memory; large selections can be attached in multiple batches. Photo decoding and document loading run sequentially, with byte preparation off the main thread. Navigation, sign-out or backgrounding cancels pending picker results so bytes cannot reach a different document. Export copies are temporary and removed after the system share operation finishes.

Version 1.0.4 also added the speech-recognition usage description required by WebKit's recognition service. Hosted UI improvements arrive through the website; the full-screen presentation and native routing changes require updating the installed app to 1.0.5.

It retains version **1.0.3 (build 4)**'s lazy WebView creation. Opened tabs and Studio retain their existing WebViews, navigation history and drafts. Overlapping tab/view activation callbacks share one real activation; returning from the background or an external page still validates the session. Readiness checks stop after the current document has visibly rendered, and keyboard/layout resizing no longer repeatedly scans an already-ready document.

It retains version 1.0.2's explicit workspace sizing and visible loading indicator until actual page content is ready. A load that has not produced visible content within 30 seconds shows a recoverable **Try again** screen. Readiness callbacks and timers are fenced to their navigation so an old page cannot clear a new page's loading state. The signed-out login hides the tab bar. Debug smoke diagnostics additionally report WebView allocations and bounded readiness-check counts; production checks still validate actual content and do not depend on the diagnostic probe.

It retains version 1.0.1's dark canvas before web styles load, deduplicated startup navigation, and one session check when a workspace returns to the foreground. A failed session refresh releases its waiting state so the next activation can retry. Retained workspaces remain in memory when switching tabs; reactivation refreshes their data instead of reloading the page.

Changes to Studio and the hosted mobile screens are delivered by the website. Native changes in `PureApp.swift`, `StudioWebSession.swift`, `StudioNativeFiles.swift` or `Info.plist` require building this updated project in Xcode and running it on the same iPhone using the existing team and bundle identifier. Install it over the existing app to preserve its stored website session; deleting the app is unnecessary.

### Native files contract

Only the native 1.0.4+ Studio document exposes `window.PureNativeFiles`. The web UI feature-detects it and keeps standard browser pickers/sharing as a fallback.

```js
// Run in response to the user's Camera, Photos or Files tap.
const selected = await window.PureNativeFiles.pick('photos');
// [{ name, mime, size, base64 }]; cancelling returns [].
// Decode to a File, then use Studio's existing authenticated upload flow.

await window.PureNativeFiles.save({ name, mime, base64 });
// { presented: true } means the share sheet is visible. It does not claim
// that the user completed Save to Files or selected any other share target.
```

The Home screen keeps the last successful overview visible during refresh and connection errors. Returning within 15 seconds reuses that overview; **Refresh** always requests current data. A request that takes more than 20 seconds ends with a retry message instead of leaving the controls permanently disabled. These overview limits affect a read request only; they do not impose a time limit on Studio work.

The hosted Home screen reuses currency/time formatters and preserves unchanged rows after a successful live read. It still reads current data for every explicit refresh, updates changed values, and clears all rendered account data on logout or account switch. This hosted optimization does not require reinstalling the native app; the native allocation and lifecycle changes above require one Xcode update.

## Rebuild

Use the shared `PureStudio` scheme. There are no external native package dependencies or project-generator prerequisites. Minimum deployment target: iOS 17. Building requires an Xcode release with an iOS 17 or later SDK. Use a current Xcode compatible with your phone's iOS version.

Official references: [Xcode device installation](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices), [Shopify mobile app](https://help.shopify.com/en/manual/shopify-admin/shopify-app), [Sidekick in the Shopify app](https://help.shopify.com/en/manual/ai-powered-tools/sidekick/set-up).
