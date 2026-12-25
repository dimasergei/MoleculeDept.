# Release PURE from an iPhone

The manual **Upload PURE to internal TestFlight** GitHub workflow builds on a hosted Mac and uploads directly to Apple. After the one-time account setup, releases can be started from a phone browser; the owner's Mac does not run this workflow.

| Setting | Value |
| --- | --- |
| App | Molecule Dept. (listed as PURE Admin & Studio until December 25, 2026) |
| App Store Connect ID | `6841474194` |
| Bundle identifier | `com.getpurelabs.Pure` |
| Apple team | `JXGK75QJKF` |
| Current source version | `1.1.0`, archive build seed `10` |
| Internal group | PURE Owner, automatic distribution enabled |
| GitHub environment | `testflight` |
| Build host | GitHub `macos-15`, Xcode `26.3`; or Codemagic M2, Xcode `26.5` |

## One-time setup

API access, the Team key, and the `testflight` environment secrets are configured. GitHub run `46654545683` successfully archived, cloud-signed, and uploaded **version 1.0.4 (build 5)**. Apple processing is complete: App Store Connect shows the iOS build as **Internal**, with status **Testing**. The **PURE Owner** group shows **1 Tester / 1 Build**, and the account owner's tester invitation is marked **Invited** on December 1, 2026. Physical iPhone installation and device feature tests remain unverified. The steps below document the completed setup for future maintenance.

1. The **Account Holder** requests API access in **App Store Connect → Users and Access → Integrations** and personally reviews and accepts Apple's terms. Apple reviews API access requests. [Apple API setup](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/)
2. Once approved, an Account Holder or Admin creates a dedicated **Team API key**. Use a role authorized to upload this app and to perform the required provisioning/cloud signing. Apple permits the Developer role to upload builds, but upload permission alone does not prove cloud-signing authorization. Confirm the team's signing access; do not grant blanket Admin access merely to work around an error. Individual API keys cannot use provisioning endpoints. Team keys apply across the team's apps according to their role, rather than being restricted to this one app. [API key types](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api), [upload roles](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds), [cloud signing](https://developer.apple.com/videos/play/wwdc2021/10204/)
3. The GitHub repository's `testflight` environment is configured and restricted to the `main` branch. These **environment secrets** are stored in **Settings → Environments → testflight**:

   | Secret | Contents |
   | --- | --- |
   | `ASC_API_KEY_ID` | The Team key's 10-character key ID |
   | `ASC_API_ISSUER_ID` | The team's issuer UUID |
   | `ASC_API_PRIVATE_KEY` | The complete downloaded `.p8` file, with real newlines and PEM header/footer |

   Keep the original downloaded key secure. Do not put its contents in source code, workflow inputs, logs, issues, or chat. The workflow writes the key only under `RUNNER_TEMP`, with directory permissions `700` and file permissions `600`. It removes the private PEM from subprocess environments and deletes temporary release files on completion or failure. It publishes no GitHub build artifacts or release assets.

## Run a release from the phone

1. Open the repository in a browser, choose **Actions → Upload PURE to internal TestFlight → Run workflow**, and select the **default branch**. Wait for that revision's **Build PURE iOS** checks to pass first.
2. Leave **Archive build number** at its default, `10` for version 1.1.0. This is an archive seed. The export enables Xcode's **Manage version and build number** option, which advances a reused or nonincreasing number against App Store Connect. The workflow serializes uploads and never cancels an upload to make room for a newer one. Check TestFlight for the final number; it may be higher than the input. The marketing version comes from the native project. [Apple build-number management](https://developer.apple.com/videos/play/wwdc2021/10204/?time=638)
3. Run the workflow. It validates Xcode and the iOS SDK are version 26 or later, verifies the app identity, prepares and verifies the archive, then exports with `method=app-store-connect`, `destination=upload`, automatic signing, and `testFlightInternalTestingOnly=true`.
4. Open [PURE in App Store Connect](https://appstoreconnect.apple.com/apps/6841474194/distribution) and select **TestFlight**. Upload success means Apple accepted the transfer, not that processing and testing are complete. Resolve any processing/export-compliance items. The existing **PURE Owner** group is configured for automatic distribution with the account owner as its sole tester; verify the processed build is available there. Open the **TestFlight** app on the iPhone and install/update PURE. [Processing states](https://developer.apple.com/help/app-store-connect/manage-builds/view-builds-and-metadata), [internal groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers)

The build is restricted to internal testers. It cannot be submitted to external testing or the App Store. The workflow does not create testers, send invitations, or submit for review. [Apple's internal-only distribution option](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)

## Build on Codemagic when GitHub's Mac minutes run out

GitHub refuses to start any Mac job once the month's included Actions minutes are used and the Actions budget is $0. `codemagic.yaml` runs the same release script on Codemagic's free M2 Macs. Neither workflow has a trigger, so each build is started by hand. Leave billing off on the personal account and check the remaining free minutes before a run.

One-time setup, by the account owner:

1. In [GitHub's installed apps](https://github.com/settings/installations), open **Codemagic CI/CD → Configure** and add only the `MoleculeDept.` repository.
2. In Codemagic, choose **Add application**, pick that repository and use its `codemagic.yaml`.
3. In the new app's **Environment variables**, create a group named `testflight` holding `ASC_API_KEY_ID`, `ASC_API_ISSUER_ID` and `ASC_API_PRIVATE_KEY`, each marked **Secret**. The contents are the same as in the table above.

To release, start **Molecule Dept. iPhone check** on `main`. It uses no Apple key, builds the release archive, then opens the app in an iPhone Simulator and waits for its sign-in page. When it passes, start **Molecule Dept. TestFlight upload (internal only)** on `main`. The script refuses to upload from another branch, a pull request, a webhook or a schedule.

## Signing boundary and current verification limit

Archive preparation has no Apple credential. It uses `DEVELOPMENT_TEAM=JXGK75QJKF CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY=- AD_HOC_CODE_SIGNING_ALLOWED=YES`, preserving a local signature instead of disabling code signing. This local ad-hoc signature is not an Apple development certificate and is not an installable device-distribution release. This approach comes from a developer's firsthand resolution on [Apple Developer Forums thread 756119](https://developer.apple.com/forums/thread/756119); it is not an Apple guarantee that this team's archive can be cloud-exported. The ordinary **Build PURE iOS** workflow separately checks this archive path on the selected Xcode version without credentials.

Only the export step receives the Team API credentials. It invokes `xcodebuild -exportArchive` with `-allowProvisioningUpdates`, `-authenticationKeyPath`, `-authenticationKeyID`, and `-authenticationKeyIssuerID`. Apple documents API authentication and automatic cloud distribution signing for this command. There is no local distribution-certificate import. [Apple distribution automation](https://developer.apple.com/videos/play/wwdc2021/10204/?time=1131)

**Cloud export and upload were verified in run `46654545683` for version 1.0.4 (build 5).** Apple accepted the archive through this signing path, completed processing, and made the internal build available to the PURE Owner group with status **Testing**. Physical iPhone installation and device feature tests remain separate, unverified checks. If a later release fails, preserve the nonsecret GitHub error and stop; do not silently switch to an unsigned archive, revoke certificates, or broaden access.

Offline validation is `python3 scripts/test-studio-testflight.py`. It covers signing-stage separation, the internal-only export settings, Xcode/SDK gates, input validation, key permissions/environment isolation, cleanup on export failure, and absence of a success summary after failure. It makes no Apple calls. After the first install, verify Camera, Photos, Files, Save to Files, persistent foreground voice, and background/foreground recovery on the owner's iPhone.
