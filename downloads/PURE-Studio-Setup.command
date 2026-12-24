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
health_label="$label.health"
health_plist="$agents/$health_label.plist"
health_created=0
health_started=0
origin=https://www.moleculedept.com
hostport=127.0.0.1:11435
stage=''
created=0
started=0
finished=0
cleanup() {
  if (( ! finished )); then
    if (( health_started )); then /bin/launchctl bootout "$domain" "$health_plist" 2>/dev/null || true; fi
    if (( health_created )) && [[ "$health_plist" -ef "$stage/health.plist" ]]; then /bin/rm -f "$health_plist"; fi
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
[[ ! -L "$agents" && ! -L "$plist" && ! -L "$health_plist" ]] || fail 'Setup stopped because the login item path is a symbolic link.'

app=/Applications/Ollama.app
action='Use the installed Ollama app.'
if [[ ! -e "$app" ]]; then
  app="$HOME/Applications/Ollama.app"
  if [[ ! -e "$app" ]]; then
    action='Download Ollama from ollama.com, verify its signature and install it in your Applications folder.'
  fi
fi
/usr/bin/osascript -e 'on run argv' -e 'display dialog ((item 1 of argv) & return & return & "Start Ollama at login for this account. Allow https://www.moleculedept.com to access the local Ollama API, including model management. A local status check shares startup state and free disk space with this site. Ollama cloud inference stays off. You can undo this with PURE-Studio-Remove.command.") with title "Set up PURE Studio" buttons {"Cancel","Set up"} default button "Set up" cancel button "Cancel"' -e 'end run' "$action" >/dev/null || exit 1

/bin/mkdir -p "$agents"
[[ -O "$agents" && "$(/usr/bin/stat -f %Lp "$agents")" == [57][0145][0145] ]] || fail 'Your LaunchAgents folder must be owned by you and not writable by other users.'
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
# launchd accepts a single loopback connection per invocation. The helper has
# one read-only route. It never evaluates request data or returns system logs.
health_candidate="$stage/health.plist"
service_hash=$(/usr/bin/shasum -a 256 "$candidate" | /usr/bin/cut -d' ' -f1)
[[ ${#service_hash} == 64 ]] || fail 'Cannot verify the login item.'
health_script=$(/bin/cat <<'STUDIO_HEALTH'
exec 2>/dev/null
set -u -o pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
zmodload zsh/system || exit 1
request=''
for attempt in {1..12}; do
  sysread -i 0 -t 1 -s 8192 part || exit 1
  request+="$part"
  (( ${#request} <= 8192 && SECONDS < 3 )) || exit 1
  [[ "$request" == *$'\r\n\r\n'* ]] && break
done
[[ "$request" == *$'\r\n\r\n' ]] || exit 1
lines=("${(@f)request}")
case "${lines[1]}" in
  'GET /v1/status HTTP/1.1'$'\r') method=GET ;;
  'OPTIONS /v1/status HTTP/1.1'$'\r') method=OPTIONS ;;
  *) exit 1 ;;
esac
host_count=0
origin_count=0
for line in "${lines[@]:1}"; do
  key=${line%%:*}
  case "${(L)key}" in
    host) [[ "${line#*:}" == ' 127.0.0.1:11436'$'\r' ]] || exit 1; (( ++host_count )) ;;
    origin) [[ "${line#*:}" == ' https://www.moleculedept.com'$'\r' ]] || exit 1; (( ++origin_count )) ;;
    access-control-request-method) [[ "${line#*:}" == ' GET'$'\r' ]] || exit 1 ;;
    content-length|transfer-encoding) exit 1 ;;
  esac
done
(( host_count == 1 && origin_count == 1 )) || exit 1

health() {
  local label=com.getpurelabs.studio.ollama
  local service="$HOME/Library/LaunchAgents/$label.plist"
  local helper="$HOME/Library/LaunchAgents/$label.health.plist"
  local file process_id listeners disabled
  for file in "$service" "$helper"; do
    [[ -f "$file" && -O "$file" && ! -L "$file" && "$(/usr/bin/stat -f %Lp "$file")" == 600 ]] || return 1
  done
  # Pin the exact plist written at setup, including path, flags and environment.
  [[ "$(/usr/bin/shasum -a 256 "$service" | /usr/bin/cut -d' ' -f1)" == "$1" ]] || return 1
  /bin/launchctl print "gui/$UID/$label.health" >/dev/null || return 1
  process_id=$(/bin/launchctl list | /usr/bin/awk -v label="$label" '$3 == label {print $1}')
  if [[ "$process_id" != <1-> ]]; then print stopped; return; fi
  # Match the effective launch environment and exact listener to this job PID.
  # No command lines, environment values or system paths leave this process.
  /bin/ps -Eww -p "$process_id" -o command= | /usr/bin/awk '
    {for (i=1; i<=NF; i++) seen[$i]=1}
    END {exit !(seen["OLLAMA_HOST=127.0.0.1:11435"] &&
                seen["OLLAMA_ORIGINS=https://www.moleculedept.com"] &&
                seen["OLLAMA_NO_CLOUD=1"])}' || return 1
  listeners=$(/usr/sbin/lsof -nP -a -p "$process_id" -iTCP:11435 -sTCP:LISTEN -Fn | /usr/bin/awk '/^n/ {print}')
  if [[ -z "$listeners" ]]; then print starting; return; fi
  [[ "$listeners" == n127.0.0.1:11435 ]] || return 1
  disabled=$(/usr/bin/curl -q --silent --fail --noproxy '*' --max-time 2 --max-filesize 65536 \
    -H 'Origin: https://www.moleculedept.com' http://127.0.0.1:11435/api/status |
    /usr/bin/plutil -extract cloud.disabled raw -expect bool -) || return 1
  [[ "$disabled" == true ]] || return 1
  print ready
}

payload=''
if [[ "$method" == GET ]]; then
  state=$(health "$1") || state=incorrect
  models=$(/bin/launchctl getenv OLLAMA_MODELS)
  models=${models:-$HOME/.ollama/models}
  while [[ "$models" == /* && ! -d "$models" && "$models" != / ]]; do models=${models:h}; done
  available=null
  if [[ "$models" == /* && -d "$models" ]]; then
    kb=$(/bin/df -kP "$models" | /usr/bin/awk 'NR==2 {print $4}')
    if [[ "$kb" == <0-8796093022207> ]]; then available=$((kb * 1024)); fi
  fi
  payload=$(printf '{"version":1,"status":"%s","freeBytes":%s}' "$state" "$available")
fi
printf '%s\r\n' 'HTTP/1.1 200 OK' 'Content-Type: application/json' 'Cache-Control: no-store' \
  'X-Content-Type-Options: nosniff' 'Connection: close' 'Access-Control-Allow-Origin: https://www.moleculedept.com' \
  'Access-Control-Allow-Methods: GET' 'Access-Control-Allow-Private-Network: true' "Content-Length: ${#payload}" ''
printf '%s' "$payload"
STUDIO_HEALTH
)
/usr/bin/plutil -create xml1 "$health_candidate"
health_key() { /usr/bin/plutil -insert "$@" "$health_candidate"; }
health_key Label -string "$health_label"
health_key ProgramArguments -array
health_key ProgramArguments.0 -string /bin/zsh
health_key ProgramArguments.1 -string -f
health_key ProgramArguments.2 -string -c
health_key ProgramArguments.3 -string "$health_script"
health_key ProgramArguments.4 -string pure-studio-health-v1
health_key ProgramArguments.5 -string "$service_hash"
health_key inetdCompatibility -dictionary
health_key inetdCompatibility.Wait -bool false
health_key ThrottleInterval -integer 1
health_key Sockets -dictionary
health_key Sockets.Status -dictionary
health_key Sockets.Status.SockFamily -string IPv4
health_key Sockets.Status.SockNodeName -string 127.0.0.1
health_key Sockets.Status.SockServiceName -integer 11436
/usr/bin/plutil -lint -s "$health_candidate"
/bin/chmod 600 "$candidate" "$health_candidate"
loaded() { /bin/launchctl print "$domain/$1" >/dev/null 2>&1; }
for item in "$label" "$health_label"; do
  target="$agents/$item.plist"
  source_file="$candidate"
  [[ "$item" == "$health_label" ]] && source_file="$health_candidate"
  if [[ -e "$target" ]]; then
    [[ -f "$target" && -O "$target" && ! -L "$target" ]] && /usr/bin/cmp -s "$source_file" "$target" ||
      fail 'A different login item already uses this name. Setup left it unchanged. Remove the old Studio connection before reinstalling.'
    /bin/chmod 600 "$target"
  else
    if loaded "$item"; then fail 'Another service is using the Studio login item name. Setup left it unchanged.'; fi
    /bin/ln "$source_file" "$target" || fail 'Could not create the Studio login item.'
    if [[ "$item" == "$label" ]]; then created=1; else health_created=1; fi
  fi
done
if ! loaded "$label"; then
  if /usr/sbin/lsof -nP -iTCP:11435 -sTCP:LISTEN -t >/dev/null 2>&1; then
    fail 'Port 11435 is in use. If you started Ollama manually for Studio, close that Terminal session once and reopen Setup. No process was stopped.'
  fi
  /bin/launchctl bootstrap "$domain" "$plist" || fail 'macOS did not start Ollama. Review Login Items in System Settings and try again.'
  started=1
fi
if ! loaded "$health_label"; then
  if /usr/sbin/lsof -nP -iTCP:11436 -sTCP:LISTEN -t >/dev/null 2>&1; then
    fail 'The local status port 11436 is already in use. Setup cannot safely check automatic startup.'
  fi
  /bin/launchctl bootstrap "$domain" "$health_plist" || fail 'macOS did not start the local status check. Review Login Items in System Settings and try again.'
  health_started=1
fi
ready() {
  local result
  loaded "$label" && loaded "$health_label" || return 1
  /usr/bin/curl -q --silent --fail --noproxy '*' --max-time 4 --max-filesize 512 -H "Origin: $origin" -o "$stage/proof" http://127.0.0.1:11436/v1/status || return 1
  result=$(/usr/bin/plutil -extract status raw -expect string "$stage/proof" 2>/dev/null) || return 1
  [[ "$result" == ready ]] || return 1
  /usr/bin/curl -q --silent --fail --noproxy '*' --max-time 2 --max-filesize 65536 -H "Origin: $origin" -D "$stage/headers" -o "$stage/status" "http://$hostport/api/status" || return 1
  /usr/bin/tr -d '\r' < "$stage/headers" | /usr/bin/grep -Eiq '^access-control-allow-origin: https://www\.moleculedept\.com$' || return 1
  [[ "$(/usr/bin/plutil -extract cloud.disabled raw -expect bool "$stage/status" 2>/dev/null)" == true ]]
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
