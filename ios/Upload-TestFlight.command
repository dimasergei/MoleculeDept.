#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ "$(uname -s)" != Darwin ]]; then echo "Use the Mac with your Apple Developer account."; exit 1; fi
major=$(xcodebuild -version | awk '/^Xcode / {print int($2)}')
if [[ "$major" -lt 26 ]]; then echo "Select Xcode 26 or later in Xcode Settings > Locations."; exit 1; fi
work=$(mktemp -d "${TMPDIR:-/tmp}/pure-upload.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
archive="$work/PURE.xcarchive"
team=JXGK75QJKF
echo "Building PURE Admin & Studio for internal TestFlight using your signed-in Xcode account."
xcodebuild -project PureStudio.xcodeproj -scheme PureStudio -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" -derivedDataPath "$work/DerivedData" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic archive
info=("$archive"/Products/Applications/*.app/Info.plist)
[[ ${#info[@]} == 1 && -f "${info[0]}" ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "${info[0]}")" == com.getpurelabs.Pure ]]
cat > "$work/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>teamID</key><string>$team</string>
<key>signingStyle</key><string>automatic</string>
<key>testFlightInternalTestingOnly</key><true/>
<key>manageAppVersionAndBuildNumber</key><true/>
<key>uploadSymbols</key><true/>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$work/export.plist" \
  -exportPath "$work/export" -allowProvisioningUpdates
echo "Xcode accepted the upload. Check processing in App Store Connect."
