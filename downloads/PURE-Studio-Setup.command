#!/bin/zsh -f
# Start one local-only Ollama service for this user without changing their main Ollama service.
set -eu -o pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 077

[[ "$(/usr/bin/uname -s)" == Darwin && "$EUID" != 0 ]] || { print -u2 'Open this file on your Mac as your regular user.'; exit 1; }
cd "$HOME"
label=com.getpurelabs.studio.ollama
domain="gui/$UID"
agents="$HOME/Library/LaunchAgents"
plist="$agents/$label.plist"
origin=https://getpurelabs.com
hostport=127.0.0.1:11435
stage=''
created=0
started=0
finished=0
cleanup() {
  if (( ! finished )); then
    if (( started )); then /bin/launchctl bootout "$domain" "$plist" 2>/dev/null || true; fi
    if (( created )) && [[ "$plist" -ef "$stage/service.plist" ]]; then /bin/rm -f "$plist"; fi
  fi
  if [[ -n "$stage" ]]; then /bin/rm -rf -- "$stage"; fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

dialog() {
  /usr/bin/osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title "PURE Studio" buttons {"OK"} default button "OK"' -e 'end run' "$1" >/dev/null || true
}
fail() { print -u2 -- "$1"; dialog "$1"; exit 1; }
major=$(/usr/bin/sw_vers -productVersion | /usr/bin/cut -d. -f1)
(( major >= 14 )) || fail 'Ollama requires macOS Sonoma 14 or newer.'
[[ ! -L "$agents" && ! -L "$plist" ]] || fail 'Setup stopped because the login item path is a symbolic link.'

app=/Applications/Ollama.app
action='Use the installed Ollama app.'
if [[ ! -e "$app" ]]; then
  app="$HOME/Applications/Ollama.app"
  if [[ ! -e "$app" ]]; then
    action='Download Ollama from ollama.com, verify its signature and install it in your Applications folder.'
  fi
fi
/usr/bin/osascript -e 'on run argv' -e 'display dialog ((item 1 of argv) & return & return & "Start Ollama at login for this account. Allow https://getpurelabs.com to access the local Ollama API, including model management. Ollama cloud inference stays off. You can undo this with PURE-Studio-Remove.command.") with title "Set up PURE Studio" buttons {"Cancel","Set up"} default button "Set up" cancel button "Cancel"' -e 'end run' "$action" >/dev/null || exit 1

/bin/mkdir -p "$agents"
stage=$(/usr/bin/mktemp -d "$agents/.pure-setup.XXXXXXXX")
verify_app() {
  local bundle="$1" binary="$1/Contents/Resources/ollama"
  [[ -d "$bundle" && ! -L "$bundle" && -x "$binary" && ! -L "$binary" ]] &&
    /usr/bin/codesign --verify --deep --strict "$bundle" &&
    /usr/bin/codesign --verify -R='anchor apple generic and identifier "com.electron.ollama" and certificate leaf[subject.OU] = "3MU9H2V9Y9"' "$bundle" &&
    /usr/bin/codesign --verify -R='anchor apple generic and identifier "ai.ollama.ollama" and certificate leaf[subject.OU] = "3MU9H2V9Y9"' "$binary" &&
    /usr/sbin/spctl --assess --type execute "$bundle"
}
if [[ ! -e "$app" ]]; then
  [[ "$app" == "$HOME/Applications/Ollama.app" && ! -L "$HOME/Applications" && ! -L "$app" ]] || fail 'Cannot install Ollama safely at this location.'
  print 'Downloading and verifying Ollama…'
  /usr/bin/curl -q --fail --location --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 1800 --output "$stage/Ollama.zip" https://ollama.com/download/Ollama-darwin.zip ||
    fail 'Ollama could not download. Check the connection and available storage, then try again.'
  /usr/bin/ditto -x -k "$stage/Ollama.zip" "$stage/download" || fail 'Could not extract the Ollama app.'
  verify_app "$stage/download/Ollama.app" || fail 'Ollama did not pass signature and macOS security checks. Nothing was started.'
  /bin/mkdir -p "$HOME/Applications"
  [[ ! -e "$app" && ! -L "$app" ]] || fail 'An Ollama installation appeared during setup. Rerun setup to use it.'
  /bin/mv -n "$stage/download/Ollama.app" "$app"
fi
verify_app "$app" || fail 'Could not verify the official Ollama app and command-line tool. Update the app from Ollama and retry.'
print 'Checking your local service…'

# plutil inserts the path as a literal, even when the account folder contains special characters.
candidate="$stage/service.plist"
/usr/bin/plutil -create xml1 "$candidate"
insert() { /usr/bin/plutil -insert "$@" "$candidate"; }
insert Label -string "$label"
insert ProgramArguments -array
insert ProgramArguments.0 -string "$app/Contents/Resources/ollama"
insert ProgramArguments.1 -string serve
insert KeepAlive -bool true
insert ThrottleInterval -integer 15
insert EnvironmentVariables -dictionary
insert EnvironmentVariables.OLLAMA_HOST -string "$hostport"
insert EnvironmentVariables.OLLAMA_ORIGINS -string "$origin"
insert EnvironmentVariables.OLLAMA_NO_CLOUD -string 1
insert EnvironmentVariables.OLLAMA_NUM_PARALLEL -string 1
insert EnvironmentVariables.OLLAMA_MAX_LOADED_MODELS -string 1
insert EnvironmentVariables.OLLAMA_CONTEXT_LENGTH -string 4096
insert EnvironmentVariables.OLLAMA_KEEP_ALIVE -string 3m
/usr/bin/plutil -lint -s "$candidate"
loaded() { /bin/launchctl print "$domain/$label" >/dev/null 2>&1; }
if [[ -e "$plist" ]]; then
  [[ -f "$plist" && -O "$plist" ]] && /usr/bin/cmp -s "$candidate" "$plist" ||
    fail 'A different login item already uses this name. Setup left it unchanged.'
else
  if loaded; then fail 'Another service is using the Studio login item name. Setup left it unchanged.'; fi
  /bin/ln "$candidate" "$plist" || fail 'Could not create the Studio login item.'
  created=1
fi
if ! loaded; then
  if /usr/sbin/lsof -nP -iTCP:11435 -sTCP:LISTEN -t >/dev/null 2>&1; then
    fail 'Another process is using port 11435. Stop any manually started Studio server, then retry setup.'
  fi
  /bin/launchctl bootstrap "$domain" "$plist" || fail 'macOS did not start the login item. Review Login Items in System Settings and try again.'
  started=1
fi
ready() {
  local process_id disabled
  process_id=$(/bin/launchctl list | /usr/bin/awk -v label="$label" '$3 == label {print $1}') || return 1
  [[ "$process_id" == <1-> ]] || return 1
  /usr/sbin/lsof -nP -a -p "$process_id" -iTCP@127.0.0.1:11435 -sTCP:LISTEN -t >/dev/null 2>&1 || return 1
  /usr/bin/curl -q --silent --fail --noproxy '*' --max-time 2 --max-filesize 65536 -H "Origin: $origin" -D "$stage/headers" -o "$stage/status" "http://$hostport/api/status" || return 1
  /usr/bin/tr -d '\r' < "$stage/headers" | /usr/bin/grep -Eiq '^access-control-allow-origin: https://getpurelabs\.com$' || return 1
  disabled=$(/usr/bin/plutil -extract cloud.disabled raw -expect bool "$stage/status" 2>/dev/null) || return 1
  [[ "$disabled" == true ]]
}
for attempt in {1..25}; do
  if ready; then
    finished=1
    dialog 'Connected. You can close this window. Back in Studio, allow local network access if asked, then pick your model.'
    exit 0
  fi
  /bin/sleep 1
done
fail 'Studio could not verify the local connection with Ollama cloud disabled. Check that Ollama is up to date and allowed to run in the background.'
