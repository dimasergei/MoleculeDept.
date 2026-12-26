'use strict';

// Permission modes (auto / ask / plan), the command allowlist, the catastrophic-command guard and
// user-configured pre/post tool hooks. Nothing here executes a tool; it only decides and reports.

const childProcess = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { HarnessError } = require('./harness-util.cjs');

const MODES = ['auto', 'ask', 'plan'];
const HOOK_TIMEOUT_MS = 10000;
const HOOK_OUTPUT_CAP = 4000;

// ---------------------------------------------------------------------------------------------
// Allowlist
// ---------------------------------------------------------------------------------------------

// A bare allowlist pattern covers the local `shell` tool only. "<tool>:<pattern>" (ssh_exec:uptime,
// shell_start:npm run dev*) covers that tool instead, so a pattern written with the local machine in
// mind never approves the same text on the VPS or as a background process. The one exception is a bare
// pattern that begins with a tool's own name ("run_tests*"): run_tests, run_lint and shell_kill describe
// their calls as "<tool name> ...", so such a pattern can only have been meant for that tool.
const DEFAULT_ALLOW_TOOL = 'shell';
const SCOPED_PATTERN_RE = /^([a-z][a-z0-9_]*):\s*(\S.*)$/;
// Where a redirect operator ends: end of text, whitespace or the next shell operator.
const WORD_END = '(?=$|[\\s;|&)])';

function collapseSpaces(text) {
  return String(text == null ? '' : text).replace(/[ \t]+/g, ' ').trim();
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// `*` matches any run of characters; everything else is literal.
function globMatches(pattern, text) {
  const source = pattern.split('*').map(escapeRegExp).join('.*');
  return new RegExp(`^${source}$`, 's').test(text);
}

// Patterns are prefix globs: "git status" also allows "git status --short" (a whole-word prefix),
// "npm test*" allows anything starting with "npm test", and "ls *" also allows a bare "ls".
function segmentMatchesPattern(segment, rawPattern) {
  const pattern = collapseSpaces(rawPattern);
  if (pattern === '') return false;
  if (!pattern.includes('*')) return segment === pattern || segment.startsWith(`${pattern} `);
  if (globMatches(pattern, segment)) return true;
  return pattern.endsWith(' *') && segment === pattern.slice(0, -2);
}

// Splits a shell command on every operator that can start another command or write a file.
// Quotes are deliberately NOT interpreted: a separator inside a quoted string just produces extra
// segments that fail to match, which errs on the side of asking the user.
function splitCommandSegments(command) {
  const cleaned = String(command)
    // fd duplication (2>&1) and discarding output cannot run or overwrite anything. Both are removed
    // only as complete words: ">&1file" is a redirect into a FILE called "1file" and "/dev/null.x" is an
    // ordinary path, so those keep their ">" and become a segment that has to match like any other.
    .replace(new RegExp(`\\d*>&\\d+${WORD_END}`, 'g'), ' ')
    .replace(new RegExp(`(?:\\d+|&)?>>?\\s*\\/dev\\/null${WORD_END}`, 'g'), ' ');
  return cleaned.split(/\|\||&&|[;|&>\n\r]/).map(collapseSpaces).filter(Boolean);
}

// The patterns that apply to one tool, with any "<tool>:" prefix removed.
function patternsForTool(patterns, toolName) {
  const list = [];
  for (const raw of Array.isArray(patterns) ? patterns : []) {
    if (typeof raw !== 'string') continue;
    const scoped = SCOPED_PATTERN_RE.exec(raw.trim());
    if (scoped && scoped[1] === toolName) list.push(scoped[2]);
    else if (!scoped && (toolName === DEFAULT_ALLOW_TOOL || raw.trim().startsWith(toolName))) list.push(raw);
  }
  return list;
}

function matchesAllowlist(command, patterns, toolName = DEFAULT_ALLOW_TOOL) {
  const text = String(command == null ? '' : command);
  const list = patternsForTool(patterns, toolName);
  if (text.trim() === '' || list.length === 0) return false;
  // Command and process substitution hide an arbitrary inner command; never auto-approve them.
  if (text.includes('$(') || text.includes('`') || /[<>]\(/.test(text)) return false;
  const segments = splitCommandSegments(text);
  if (segments.length === 0) return false;
  return segments.every((segment) => list.some((pattern) => segmentMatchesPattern(segment, pattern)));
}

// ---------------------------------------------------------------------------------------------
// Catastrophic guard
// ---------------------------------------------------------------------------------------------
//
// A text-level guard over shell commands. It is best effort by nature (a shell can spell anything a
// thousand ways), so it aims at the plain spellings of each disaster, not at a determined adversary.

// Where a command name may start: line start, after an operator, inside a substitution, or after a
// wrapper such as sudo / sh -c. Used for words that are harmless as arguments ("grep reboot log").
const COMMAND_START =
  '(?:^|[;&|\\n(){}]|\\$\\(|`|\\b(?:sudo|doas|nohup|exec|time|env|xargs)\\s+(?:-\\S+\\s+)*' +
  '|\\b(?:sh|bash|zsh|dash)\\s+-\\w*c\\s+["\']?)\\s*(?:\\/[\\w./]*\\/)?';
const COMMAND_END = '(?=$|[\\s;&|)"\'`])';
const PROTECTED_BRANCHES = new Set(['main', 'master']);
// Home directories wherever the command runs (ssh_exec targets another machine with another home).
const ANY_HOME_RE = /^\/(?:root|(?:home|Users)(?:\/[^/]+)?)$/;
const TRAILING_GLOB_RE = /(^|\/)(?:\*|\.\*|\.\[!\.\]\*)$/;

function runsCommand(command, nameSource) {
  return new RegExp(`${COMMAND_START}(?:${nameSource})${COMMAND_END}`).test(command);
}

function stripQuotes(token) {
  return token.replace(/["']/g, '').replace(/[)`]+$/, '');
}

function isAnchoredPath(target) {
  return target.startsWith('/') || target === '~' || target.startsWith('~/') || /^\$HOME(?:\/|$)/.test(target);
}

// Resolves a path argument to an absolute path: quotes off, ~ and $HOME expanded, "." and ".." resolved,
// and a trailing glob dropped ("/*", "~/.*"), because emptying a directory is as final as removing it.
// `directory` is where the command runs (may be ''); returns null when the location cannot be known.
function resolveTarget(token, directory, homeDir) {
  let target = stripQuotes(token).replace(/\$\{HOME\}/g, '$HOME');
  while (TRAILING_GLOB_RE.test(target)) target = target.replace(TRAILING_GLOB_RE, '$1');
  if (target === '') target = '.';
  if (!isAnchoredPath(target)) {
    if (!directory) return null;
    target = `${directory}/${target}`;
  }
  target = target.replace(/^(?:~|\$HOME)(?=\/|$)/, homeDir);
  if (!target.startsWith('/')) return null;
  const resolved = path.posix.normalize(target);
  return resolved.length > 1 ? resolved.replace(/\/+$/, '') : resolved;
}

// True when the path is the filesystem root, a home directory, or a directory that contains the home.
function isRootOrHome(resolved, homeDir) {
  if (!resolved) return false;
  if (resolved === '/' || resolved === homeDir || ANY_HOME_RE.test(resolved)) return true;
  return homeDir.startsWith(`${resolved}/`);
}

function isRecursiveFlag(token) {
  if (token === '--recursive') return true;
  return /^-[A-Za-z]+$/.test(token) && /[rR]/.test(token);
}

// Finds every invocation of `name` anywhere in the command (including inside sh -c "..." and $(...))
// and returns its argument tokens up to the next shell operator, with where it starts.
function invocationsOf(command, name) {
  const pattern = new RegExp(`(?<![\\w.\\-/])(?:\\/[\\w./]*\\/)?${name}\\s+([^;&|\\n]*)`, 'g');
  const found = [];
  let match = pattern.exec(command);
  while (match) {
    found.push({ index: match.index, tokens: match[1].split(/\s+/).filter(Boolean).map(stripQuotes) });
    match = pattern.exec(command);
  }
  return found;
}

// The directory the shell is in when the command at `index` runs, as far as the text shows: the call's
// own working directory, moved by every `cd` / `pushd` written before that point. '' when unknown.
function directoryBefore(command, index, startDirectory) {
  const pattern = /(?:^|[;&|\n({"'])\s*(?:cd|pushd)(?=$|[\s;&|)])([^;&|\n)]*)/g;
  let directory = startDirectory;
  let match = pattern.exec(command);
  while (match && match.index < index) {
    const words = match[1].split(/\s+/).filter(Boolean).map((token) => stripQuotes(token).replace(/\$\{HOME\}/g, '$HOME'));
    const target = words.find((token) => !token.startsWith('-'));
    if (target === undefined) directory = '~'; // a bare `cd` goes home
    else if (isAnchoredPath(target)) directory = target;
    else directory = directory ? `${directory}/${target}` : '';
    match = pattern.exec(command);
  }
  return directory;
}

// True when one of the path arguments of an invocation is the root or a home directory.
function hitsRootOrHome(command, invocation, paths, options) {
  const directory = directoryBefore(command, invocation.index, options.cwd);
  return paths.some((token) => isRootOrHome(resolveTarget(token, directory, options.homeDir), options.homeDir));
}

function recursiveDeleteReason(command, options) {
  for (const invocation of invocationsOf(command, 'rm')) {
    const { tokens } = invocation;
    if (tokens.includes('--no-preserve-root')) return 'rm --no-preserve-root';
    const targets = tokens.filter((token) => !token.startsWith('-'));
    if (tokens.some(isRecursiveFlag) && hitsRootOrHome(command, invocation, targets, options)) {
      return 'recursive rm of the filesystem root or home directory';
    }
  }
  return null;
}

// `find <root or home> ... -delete` (or -exec rm) is the same disaster spelled without rm -r.
function findDeleteReason(command, options) {
  for (const invocation of invocationsOf(command, 'find')) {
    const tokens = invocation.tokens.slice();
    while (tokens.length > 0 && /^-[HLPEXdsx]+$/.test(tokens[0])) tokens.shift();
    const firstExpression = tokens.findIndex((token) => /^(?:-|\\?\(|!)/.test(token));
    const paths = firstExpression === -1 ? tokens : tokens.slice(0, firstExpression);
    const deletes = tokens.some((token, position) => {
      if (token === '-delete') return true;
      return /^-(?:exec|execdir|ok|okdir)$/.test(token) && /(?:^|\/)rm$/.test(tokens[position + 1] || '');
    });
    if (deletes && hitsRootOrHome(command, invocation, paths.length > 0 ? paths : ['.'], options)) {
      return 'find deleting everything under the filesystem root or home directory';
    }
  }
  return null;
}

function recursivePermissionReason(command, options) {
  for (const name of ['chmod', 'chown']) {
    for (const invocation of invocationsOf(command, name)) {
      const { tokens } = invocation;
      const recursive = tokens.some((token) => token === '--recursive' || /^-[A-Za-z]*R[A-Za-z]*$/.test(token));
      const targets = tokens.filter((token) => !token.startsWith('-'));
      if (recursive && hitsRootOrHome(command, invocation, targets, options)) {
        return `recursive ${name} of the filesystem root or home directory`;
      }
    }
  }
  return null;
}

// The remote branch a refspec ([+]src[:dst]) writes to.
function pushDestination(refspec) {
  return refspec.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');
}

// A push rewrites history or removes a branch when it is forced (-f, --force*, +ref), deleting (--delete,
// -d, :ref) or a mirror. Such a push is refused unless every branch it touches is named and is not
// main/master: with no refspec, HEAD or a wildcard, the branch that gets overwritten may be the protected one.
function forcePushReason(command) {
  for (const segment of command.split(/\|\||&&|[;|&\n]/)) {
    // `push` must be git's subcommand (after global options), not a word in a commit message.
    const match = /\bgit(?:\s+(?:-[cC]\s+\S+|--?[\w-]+(?:=\S+)?))*\s+push\b(.*)$/.exec(segment);
    if (!match) continue;
    const tokens = match[1].split(/\s+/).filter(Boolean).map(stripQuotes);
    const flags = tokens.filter((token) => token.startsWith('-'));
    const refspecs = tokens.filter((token) => !token.startsWith('-')).slice(1); // the first word is the remote
    if (flags.includes('--mirror')) return 'git push --mirror (overwrites every remote branch)';
    const forced = flags.some((flag) => /^--force(?:-with-lease|-if-includes)?(?:=.*)?$/.test(flag) || /^-[A-Za-z]*f[A-Za-z]*$/.test(flag));
    const deleting = flags.some((flag) => flag === '--delete' || /^-[A-Za-z]*d[A-Za-z]*$/.test(flag));
    const rewriting = refspecs.filter((refspec) => forced || deleting || refspec.startsWith('+') || refspec.startsWith(':'));
    if (!forced && !deleting && rewriting.length === 0) continue;
    const what = forced || rewriting.some((refspec) => refspec.startsWith('+')) ? 'force push' : 'branch deletion';
    if (refspecs.length === 0 || flags.includes('--all') || flags.includes('--branches')) {
      return `${what} without naming the branch (it could be main/master); name a non-protected branch explicitly`;
    }
    for (const refspec of rewriting) {
      const destination = pushDestination(refspec);
      if (PROTECTED_BRANCHES.has(destination)) return `${what} to main/master`;
      if (destination === '' || destination === 'HEAD' || destination === '@' || destination.includes('*')) {
        return `${what} of ${destination || 'an unnamed branch'} (it could be main/master); name a non-protected branch explicitly`;
      }
    }
  }
  return null;
}

function forkBombReason(command) {
  const squeezed = command.replace(/\s+/g, '');
  if (squeezed.includes(':(){:|:&};:')) return 'fork bomb';
  return /([A-Za-z_]\w*)\(\)\{\1\|\1&\};\1/.test(squeezed) ? 'fork bomb' : null;
}

/**
 * Returns a short description of why the command is catastrophic, or null when it is not.
 * `cwd` is the directory the command starts in when the call names one (only an absolute or ~ path
 * says anything); `homeDir` defaults to this machine's home directory.
 */
function catastrophicReason(command, { cwd, homeDir } = {}) {
  const text = String(command == null ? '' : command);
  if (text.trim() === '') return null;
  const start = typeof cwd === 'string' ? cwd.trim() : '';
  const options = {
    cwd: isAnchoredPath(start) ? start : '',
    homeDir: (homeDir || os.homedir()).replace(/\/+$/, '') || '/',
  };
  const deletion = recursiveDeleteReason(text, options) || findDeleteReason(text, options);
  if (deletion) return deletion;
  if (runsCommand(text, 'mkfs(?:\\.\\w+)?')) return 'mkfs (formats a filesystem)';
  if (/(?<![\w.-])dd\s[^;&|\n]*\bof=["']?\/dev\/(?!null\b|zero\b|stdout\b|stderr\b|tty\b|fd\/)/.test(text)) {
    return 'dd writing to a device';
  }
  const bomb = forkBombReason(text);
  if (bomb) return bomb;
  if (runsCommand(text, 'shutdown|reboot|halt|poweroff|systemctl\\s+(?:-\\S+\\s+)*(?:reboot|poweroff|halt)|init\\s+[06]')) {
    return 'shutdown/reboot of the machine';
  }
  if (/>\s*["']?\/dev\/(?:sd[a-z]|hd[a-z]|vd[a-z]|xvd[a-z]|nvme\d|mmcblk\d|r?disk\d)/.test(text)) {
    return 'redirect onto a raw disk device';
  }
  return recursivePermissionReason(text, options) || forcePushReason(text);
}

function isCatastrophic(command, options) {
  return catastrophicReason(command, options) !== null;
}

// ---------------------------------------------------------------------------------------------
// Permission modes
// ---------------------------------------------------------------------------------------------

function assertMode(mode) {
  if (!MODES.includes(mode)) {
    throw new HarnessError('BAD_MODE', `Permission mode must be one of ${MODES.join(', ')}.`);
  }
  return mode;
}

function commandOfCall(tool, args) {
  try {
    if (tool && typeof tool.commandOf === 'function') {
      const command = tool.commandOf(args || {});
      return typeof command === 'string' ? command : '';
    }
  } catch (error) {
    return '';
  }
  if (tool && tool.kind === 'exec' && args && typeof args.command === 'string') return args.command;
  return '';
}

// The working directory a call asks for; '' when it runs in the session's own directory.
function cwdOfCall(args) {
  const cwd = args && typeof args.cwd === 'string' ? args.cwd.trim() : '';
  return cwd === '.' || cwd === './' ? '' : cwd;
}

// True when a requested working directory cannot leave the session's directory: relative, no "..".
function staysInProject(cwd) {
  if (cwd === '') return true;
  if (cwd.startsWith('/') || cwd.startsWith('~') || cwd.includes('$')) return false;
  return !cwd.split('/').includes('..');
}

function createPermissions({ mode = 'ask', allow = [], prompt, interactive = false, homeDir } = {}) {
  let currentMode = assertMode(mode);
  const allowPatterns = Array.isArray(allow) ? allow.slice() : [];
  // "always" answers last for the session only; they are never written to disk.
  const alwaysTools = new Set();
  const alwaysCommands = new Set();

  function needsApproval(tool) {
    if (tool.read_only === true) return false;
    return tool.kind === 'write' || tool.kind === 'exec' || tool.kind === 'net';
  }

  // An approval covers one command, from one tool, in one directory: approving `rm -rf build` for the
  // local shell says nothing about the same text on the VPS (ssh_exec) or in another directory.
  function approvalKey(tool, args, command) {
    return [tool.name, cwdOfCall(args), command].join('\u0000');
  }

  function allowlisted(tool, args, command) {
    // Patterns are written for the session's directory; anywhere else the user is asked.
    return staysInProject(cwdOfCall(args)) && matchesAllowlist(command, allowPatterns, tool.name);
  }

  async function askUser(tool, args, preview, command) {
    if (!interactive || typeof prompt !== 'function') {
      return {
        allowed: false,
        reason:
          `"${tool.name}" needs approval and nobody can be asked in this non-interactive run. ` +
          'Re-run with --permission auto, or allow specific commands with STUDIO_ALLOW_COMMANDS.',
      };
    }
    let answer;
    try {
      answer = await prompt({
        // The full definition, but printing it directly still shows the tool name.
        tool: { ...tool, toString: () => tool.name },
        args,
        summary: preview && preview.summary ? preview.summary : '',
        diff: preview && preview.diff ? preview.diff : '',
        command,
        cwd: cwdOfCall(args),
      });
    } catch (error) {
      return { allowed: false, reason: `The approval prompt failed, so "${tool.name}" was not run.` };
    }
    if (answer === 'always') {
      if (command) alwaysCommands.add(approvalKey(tool, args, command));
      else alwaysTools.add(tool.name);
      return { allowed: true };
    }
    if (answer === 'allow') return { allowed: true };
    return {
      allowed: false,
      reason: `The user denied "${tool.name}". Do not retry the same call; ask what they want instead.`,
    };
  }

  async function check(tool, args, preview) {
    if (!tool || typeof tool.name !== 'string') {
      return { allowed: false, reason: 'Unknown tool: nothing to approve.' };
    }
    const command = commandOfCall(tool, args);
    // The guard applies in every mode: no approval, allowlist entry or "always" can unlock it.
    const disaster = command ? catastrophicReason(command, { cwd: cwdOfCall(args), homeDir }) : null;
    if (disaster) {
      return {
        allowed: false,
        reason: `Refused: this command is blocked in every permission mode (${disaster}). Use a narrower, safer command.`,
      };
    }
    if (currentMode === 'auto') return { allowed: true };
    if (currentMode === 'plan') {
      if (tool.read_only === true || tool.kind === 'meta') return { allowed: true };
      return {
        allowed: false,
        reason:
          `"${tool.name}" was not run: you are in plan (read-only) mode. Inspect with read-only tools and ` +
          'present a plan; changes can be made once the user switches mode.',
      };
    }
    if (!needsApproval(tool)) return { allowed: true };
    if (command) {
      if (alwaysCommands.has(approvalKey(tool, args, command)) || allowlisted(tool, args, command)) return { allowed: true };
    } else if (alwaysTools.has(tool.name)) {
      return { allowed: true };
    }
    return askUser(tool, args, preview, command);
  }

  return {
    get mode() {
      return currentMode;
    },
    setMode(next) {
      currentMode = assertMode(next);
      return currentMode;
    },
    check,
  };
}

// ---------------------------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------------------------

function hookMatches(match, toolName) {
  const pattern = typeof match === 'string' && match ? match : '*';
  return pattern === toolName || globMatches(pattern, toolName);
}

function appendCapped(current, chunk) {
  if (current.length >= HOOK_OUTPUT_CAP) return current;
  return (current + String(chunk)).slice(0, HOOK_OUTPUT_CAP);
}

// Hooks run in their own process group so a timeout also stops whatever the hook itself started.
function killHook(child) {
  try {
    if (child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch (error) {
    try {
      child.kill('SIGKILL');
    } catch (inner) {
      // The process is already gone.
    }
  }
}

// Runs one hook command and always resolves: { exitCode, stderr, timedOut, error }.
function runHookCommand(command, payload, { spawnImpl, cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false;
    let stderr = '';
    let timer = null;
    function finish(result) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ exitCode: null, stderr: stderr.trim(), timedOut: false, error: '', ...result });
    }
    let child;
    try {
      child = spawnImpl('sh', ['-c', command], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    } catch (error) {
      finish({ error: `could not start: ${error.message}` });
      return;
    }
    timer = setTimeout(() => {
      killHook(child);
      finish({ timedOut: true });
    }, timeoutMs);
    if (child.stderr) child.stderr.on('data', (chunk) => { stderr = appendCapped(stderr, chunk); });
    // stdout is drained so a chatty hook cannot block on a full pipe.
    if (child.stdout) child.stdout.on('data', () => {});
    child.on('error', (error) => finish({ error: `could not start: ${error.message}` }));
    child.on('close', (code) => finish({ exitCode: code }));
    if (child.stdin) {
      // A hook that never reads stdin closes the pipe early; that is not a failure.
      child.stdin.on('error', () => {});
      try {
        child.stdin.end(payload);
      } catch (error) {
        // Same as above.
      }
    }
  });
}

function createHooks({ hooks, spawnImpl, cwd, env, timeoutMs = HOOK_TIMEOUT_MS } = {}) {
  const pre = hooks && Array.isArray(hooks.pre) ? hooks.pre : [];
  const post = hooks && Array.isArray(hooks.post) ? hooks.post : [];
  const options = {
    spawnImpl: spawnImpl || childProcess.spawn,
    cwd: cwd || process.cwd(),
    env: env || process.env,
    timeoutMs,
  };

  function serialise(body) {
    try {
      return JSON.stringify(body);
    } catch (error) {
      return JSON.stringify({ event: body.event, tool: body.tool });
    }
  }

  // Runs matching hooks in order. Returns the first exit-code-2 result (when `canBlock`) plus warnings.
  async function runAll(list, toolName, body, canBlock) {
    const warnings = [];
    const payload = serialise(body);
    for (const hook of list) {
      if (!hook || typeof hook.command !== 'string' || !hookMatches(hook.match, toolName)) continue;
      const result = await runHookCommand(hook.command, payload, options);
      const label = `${body.event} hook for ${toolName}`;
      if (result.error) {
        warnings.push(`${label} ${result.error}`);
      } else if (result.timedOut) {
        warnings.push(`${label} timed out after ${options.timeoutMs}ms and was killed`);
      } else if (result.exitCode === 2 && canBlock) {
        return { blocked: true, reason: result.stderr || `Blocked by a ${body.event} hook.`, warnings };
      } else if (result.exitCode !== 0) {
        const detail = result.stderr ? `: ${result.stderr}` : '';
        warnings.push(`${label} exited with code ${result.exitCode}${detail}`);
      }
    }
    return { blocked: false, reason: '', warnings };
  }

  return {
    pre(toolName, args) {
      return runAll(pre, toolName, { event: 'pre_tool', tool: toolName, args }, true);
    },
    async post(toolName, args, result) {
      const outcome = await runAll(post, toolName, { event: 'post_tool', tool: toolName, args, result }, false);
      return { warnings: outcome.warnings };
    },
  };
}

module.exports = {
  createPermissions,
  matchesAllowlist,
  isCatastrophic,
  catastrophicReason,
  createHooks,
};
