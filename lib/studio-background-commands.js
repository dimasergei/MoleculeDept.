'use strict';

// Long terminal commands. A paired computer runs one command for at most 90
// seconds, so a build or a large download is started in the background on that
// computer and checked later. Each step is an ordinary, approved run_command,
// so every installed companion already supports it.
const { createHash } = require('node:crypto');
const { problem } = require('./studio-network');
const OPERATIONS = Object.freeze({ command_start: 'shell', command_check: 'shell', command_stop: 'shell' });
const MAX_SCRIPT = 16000, PAGE = 24000, MAX_WAIT_SECONDS = 45;
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const ID = /^[a-f0-9]{16}$/;
const invalid = message => Object.assign(problem('INVALID_DEVICE_TOOL', message), { effect_not_started: true });
function only(args, allowed) { if (Object.keys(args).some(key => !allowed.includes(key))) throw invalid('Use only these arguments: ' + allowed.join(', ') + '.'); }

function wrap(operation, args, idempotencyKey) {
  let script;
  if (operation === 'command_start') {
    only(args, ['command', 'cwd']);
    if (typeof args.command !== 'string' || !args.command.trim() || args.command.includes('\0')) throw invalid('Provide the command to start.');
    if (args.cwd !== undefined && typeof args.cwd !== 'string') throw invalid('Provide cwd as a folder path.');
    // The id comes from the durable step, so a repeated request can only find
    // the command that is already running and never starts it twice.
    const id = createHash('sha256').update('command:' + idempotencyKey).digest('hex').slice(0, 16);
    script = [
      'umask 077; base="$HOME/.pure-studio/commands"; d="$base/' + id + '"; mkdir -p "$base" || exit 1',
      'PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"; export PATH',
      'if mkdir "$d" 2>/dev/null; then',
      'printf \'%s\\n\' ' + quote(args.command) + ' > "$d/cmd"',
      'run=\'sh "$0/cmd" > "$0/out" 2>&1 < /dev/null; echo $? > "$0/exit.tmp"; mv "$0/exit.tmp" "$0/exit"\'',
      ': > "$d/out"',
      'if command -v setsid >/dev/null 2>&1; then setsid nohup sh -c "$run" "$d" >/dev/null 2>&1 </dev/null &',
      'else set -m; nohup sh -c "$run" "$d" >/dev/null 2>&1 </dev/null &',
      'fi',
      'echo $! > "$d/pid"; fi',
      'echo "command_id: ' + id + '"; echo "status: started"'
    ].join('\n');
  } else {
    only(args, operation === 'command_check' ? ['command_id', 'offset', 'wait_seconds'] : ['command_id']);
    if (!ID.test(args.command_id || '')) throw invalid('Provide the command_id returned by command_start.');
    const open = 'd="$HOME/.pure-studio/commands/' + args.command_id + '"; if [ ! -d "$d" ]; then echo "status: not_found"; exit 0; fi; pid=$(cat "$d/pid" 2>/dev/null); alive() { [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; }';
    if (operation === 'command_check') {
      const wait = args.wait_seconds ?? 0;
      if (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0)) throw invalid('Use the next_offset from the previous check.');
      if (!Number.isSafeInteger(wait) || wait < 0 || wait > MAX_WAIT_SECONDS) throw invalid('Use wait_seconds from 0 to ' + MAX_WAIT_SECONDS + '.');
      script = [open,
        'i=0; while [ ! -f "$d/exit" ] && alive && [ "$i" -lt ' + wait + ' ]; do sleep 1; i=$((i+1)); done',
        'if [ -f "$d/exit" ]; then echo "status: finished"; echo "exit_code: $(cat "$d/exit")"; elif [ -f "$d/stopped" ]; then echo "status: stopped"; elif alive; then echo "status: running"; else echo "status: interrupted"; fi',
        'size=$(wc -c < "$d/out" | tr -d " ")',
        args.offset === undefined
          ? 'from=$((size-' + PAGE / 2 + ')); [ "$from" -lt 0 ] && from=0'
          : 'from=' + args.offset + '; [ "$from" -gt "$size" ] && from=$size',
        'next=$((from+' + PAGE + ')); [ "$next" -gt "$size" ] && next=$size',
        'echo "output_bytes: $size"; echo "shown_from: $from"; echo "next_offset: $next"; echo "output:"',
        'tail -c +$((from+1)) "$d/out" | head -c $((next-from))'
      ].join('\n');
    } else {
      script = [open,
        'if [ -f "$d/exit" ]; then echo "status: finished"; echo "exit_code: $(cat "$d/exit")"; exit 0; fi',
        'if alive; then : > "$d/stopped"; kill -TERM "-$pid" 2>/dev/null; i=0; while alive && [ "$i" -lt 5 ]; do sleep 1; i=$((i+1)); done; kill -KILL "-$pid" 2>/dev/null; echo "status: stopped"; else echo "status: interrupted"; fi'
      ].join('\n');
    }
  }
  if (script.length > MAX_SCRIPT) throw invalid('This command is too long. Write it to a script file with write_file, then start that file.');
  return { operation: 'run_command', args: { command: script, ...(args.cwd ? { cwd: args.cwd } : {}) } };
}
module.exports = { OPERATIONS, wrap, MAX_WAIT_SECONDS };
