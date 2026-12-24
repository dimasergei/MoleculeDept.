#!/bin/zsh -f
set -eu -o pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
[[ "$(/usr/bin/uname -s)" == Darwin && "$EUID" != 0 ]] || { print -u2 'Open this file on your Mac as your regular user.'; exit 1; }
cd "$HOME"
label=com.getpurelabs.studio.ollama
agents="$HOME/Library/LaunchAgents"
service="$agents/$label.plist"
helper="$agents/$label.health.plist"
domain="gui/$UID"
message() { /usr/bin/osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title "PURE Studio" buttons {"OK"} default button "OK"' -e 'end run' "$1" >/dev/null; }
fail() { message "$1"; exit 1; }
value() { /usr/bin/plutil -extract "$1" raw -expect string "$plist"; }
if [[ ! -e "$service" && ! -e "$helper" ]]; then message 'No PURE Studio login item was found.'; exit 0; fi
for plist in "$service" "$helper"; do
  [[ -e "$plist" ]] || continue
  [[ -O "$agents" && ! -L "$agents" && ! -L "$plist" && -f "$plist" && -O "$plist" ]] ||
    fail 'Unsafe login item path. No changes made.'
  if [[ "$plist" == "$service" ]]; then
    [[ "$(value Label)" == "$label" && "$(value ProgramArguments.1)" == serve &&
      "$(value EnvironmentVariables.OLLAMA_ORIGINS)" =~ ^https://(www\.moleculedept|getpurelabs)\.com$ &&
      "$(value EnvironmentVariables.OLLAMA_HOST)" == 127.0.0.1:11435 &&
      "$(value EnvironmentVariables.OLLAMA_NO_CLOUD)" == 1 ]] ||
      fail 'This login item does not match PURE Studio. It was left unchanged.'
    binary=$(value ProgramArguments.0)
    [[ "$binary" == /Applications/Ollama.app/Contents/Resources/ollama ||
      "$binary" == "$HOME/Applications/Ollama.app/Contents/Resources/ollama" ]] ||
      fail 'Unexpected program. The login item was left unchanged.'
  else
    [[ "$(value Label)" == "$label.health" && "$(value ProgramArguments.0)" == /bin/zsh &&
      "$(value ProgramArguments.4)" == pure-studio-health-v1 &&
      "$(value Sockets.Status.SockNodeName)" == 127.0.0.1 &&
      "$(/usr/bin/plutil -extract Sockets.Status.SockServiceName raw -expect integer "$plist")" == 11436 ]] ||
      fail 'Unexpected status service. No changes made.'
  fi
done
/usr/bin/osascript -e 'display dialog "Stop the local Studio service and remove its login items? Your Ollama app and models will stay on this Mac." with title "Remove PURE Studio connection" buttons {"Cancel","Remove"} default button "Cancel" cancel button "Cancel"' >/dev/null || exit 1
for plist in "$helper" "$service"; do
  [[ -e "$plist" ]] || continue
  if /bin/launchctl print "$domain/$(value Label)" >/dev/null 2>&1; then
    /bin/launchctl bootout "$domain" "$plist" || fail 'Could not stop a service. Its login item was left in place.'
  fi
  /bin/rm "$plist"
done
message 'Removed the PURE Studio login items. Your app and models are unchanged.'
