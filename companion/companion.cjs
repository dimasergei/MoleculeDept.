#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const STATE = path.join(os.homedir(), '.pure-studio');
const CONFIG = path.join(STATE, 'device.json');
const suite = require('./suite-tools.cjs');
// Studio harness modules: the same code the Studio CLI uses, so paired-computer operations behave identically.
const { isMainThread } = require('node:worker_threads');
const harnessUtil = require('./harness-util.cjs');
const harnessTransport = require('./harness-transport.cjs');
const harnessFs = require('./harness-tools-fs.cjs');
const harnessExec = require('./harness-tools-exec.cjs');
const harnessWeb = require('./harness-tools-web.cjs');
const harnessMcp = require('./harness-mcp.cjs');
const harnessPermissions = require('./harness-permissions.cjs');
// The sha256 of a canonical JSON (keys sorted): the fingerprint the Suite approvals already use.
const { digest: canonicalDigest } = require('./suite-control.cjs');
const SUITE_APPROVALS=path.join(STATE,'suite-approvals');
const SUITE_AUTH=path.join(STATE,'suite-auth.json');
const SUITE_VPN=path.join(STATE,'suite-vpn.json'), SUITE_AUDITS=path.join(STATE,'suite-audits');
const LOCK=path.join(STATE,'companion.pid'),SERVICE='com.getpurelabs.studio.companion';
const servicePlist=()=>path.join(os.homedir(),'Library','LaunchAgents',SERVICE+'.plist');
const xml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function makeServicePlist(node,script,stdout,stderr) {
  const args=['/usr/bin/caffeinate','-s',node,script,'start'].map(x=>'<string>'+xml(x)+'</string>').join('');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>'+SERVICE+'</string><key>ProgramArguments</key><array>'+args+'</array><key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict><key>ThrottleInterval</key><integer>15</integer><key>StandardOutPath</key><string>'+xml(stdout)+'</string><key>StandardErrorPath</key><string>'+xml(stderr)+'</string></dict></plist>\n';
}
function launchctl(...args){const r=spawnSync('/bin/launchctl',args,{encoding:'utf8'});if(r.error)throw r.error;return r;}
async function installService(){
  if(process.platform!=='darwin')throw Error('Persistent login installation is supported on macOS.');
  const config=JSON.parse(await fs.readFile(CONFIG,'utf8'));siteUrl(config.site);
  if(!config.device_token)throw Error('Pair the companion first.');
  const plist=servicePlist(),domain='gui/'+process.getuid(),id=domain+'/'+SERVICE;
  await fs.mkdir(path.dirname(plist),{recursive:true,mode:0o700});
  const logs=path.join(STATE,'logs');await fs.mkdir(logs,{recursive:true,mode:0o700});
  const node=await fs.realpath(process.execPath),script=await fs.realpath(__filename);
  const content=makeServicePlist(node,script,path.join(logs,'companion.log'),path.join(logs,'companion-error.log'));
  const existing=await fs.readFile(plist,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(existing&&!existing.includes('<string>'+SERVICE+'</string>'))throw Error('A different launch service already uses this path.');
  if(launchctl('print',id).status===0){if(existing===content){console.log('PURE Studio companion already starts at login.');return;}throw Error('Stop the current companion service before updating its installation.');}
  const tmp=plist+'.'+randomUUID();await fs.writeFile(tmp,content,{mode:0o600});
  const check=spawnSync('/usr/bin/plutil',['-lint',tmp],{encoding:'utf8'});if(check.status!==0){await fs.rm(tmp,{force:true});throw Error('macOS rejected the launch configuration.');}
  await fs.rename(tmp,plist);
  const result=launchctl('bootstrap',domain,plist);if(result.status!==0)throw Error('Could not start Studio at login: '+String(result.stderr||'').trim().slice(0,250));
  console.log('PURE Studio companion now starts at login, stays awake on AC power and reconnects automatically.');
}
async function uninstallService(){
  if(process.platform!=='darwin')throw Error('This command is only for macOS.');
  const id='gui/'+process.getuid()+'/'+SERVICE;
  if(launchctl('print',id).status===0){const r=launchctl('bootout',id);if(r.status!==0)throw Error('Could not stop the companion service.');}
  await fs.rm(servicePlist(),{force:true});console.log('Companion login service removed; pairing and browser profile retained.');
}
async function acquireLock(){
  await fs.mkdir(STATE,{recursive:true,mode:0o700});
  for(let attempt=0;attempt<2;attempt++){
    try{await fs.writeFile(LOCK,String(process.pid),{flag:'wx',mode:0o600});return;}
    catch(e){if(e.code!=='EEXIST')throw e;const pid=Number(await fs.readFile(LOCK,'utf8'));if(Number.isSafeInteger(pid)&&pid>0){try{process.kill(pid,0);throw Error('The companion is already running.');}catch(err){if(err.code!=='ESRCH')throw err;}}await fs.rm(LOCK,{force:true});}
  }
  throw Error('Could not reserve the companion service.');
}
async function releaseLock(){try{if(await fs.readFile(LOCK,'utf8')===String(process.pid))await fs.rm(LOCK,{force:true});}catch{}}

const hash = value => createHash('sha256').update(value).digest('hex');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let activeAbort;
function options(argv) { const out = { _: [] }; for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) { const k = argv[i].slice(2); out[k] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; } else out._.push(argv[i]); } return out; }
function siteUrl(value) { const u = new URL(value); if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw Error('Use your Studio HTTPS site origin.'); return u.origin; }
async function api(config, action, body, timeoutMs = 120000, signal) {
  const response = await fetch(config.site + '/api/customer-config?studio=' + action, { method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs), headers: { 'Content-Type': 'application/json', ...(config.device_token ? { Authorization: 'Bearer ' + config.device_token } : {}) }, body: JSON.stringify(body) });
  const text = await response.text(); if (text.length > 4194304) throw Error('Studio returned an oversized response.');
  let data; try { data = JSON.parse(text); } catch { throw Error('Studio did not return JSON.'); }
  if (!response.ok) { const error = Error(data.error || 'Studio request failed.'); error.status = response.status; throw error; }
  return data;
}
async function writePrivate(file, value) { await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 }); const temporary = file + '.' + randomUUID(); await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 }); await fs.rename(temporary, file); }
function within(root, target) { const rel = path.relative(root, target); return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); }
async function scoped(config, value = '.', { create = false } = {}) {
  if (typeof value !== 'string' || value.length > 4096 || value.includes('\0')) throw Error('Invalid local path.');
  const candidate = path.resolve(config.roots[0], value);
  let canonical;
  try { canonical = await fs.realpath(candidate); }
  catch (error) {
    if (!create || error.code !== 'ENOENT') throw error;
    canonical = path.join(await fs.realpath(path.dirname(candidate)), path.basename(candidate));
  }
  if (!config.roots.some(root => within(root, canonical))) throw Error('This path is outside the paired work folders.');
  return canonical;
}
function killTree(child) {
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
}
async function shell(config, args, signal) {
  if (!config.capabilities.includes('shell')) throw Error('Commands are not enabled for this computer.');
  if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 16000) throw Error('Provide a command.');
  const cwd = await scoped(config, args.cwd || '.');
  return new Promise((resolve, reject) => {
    const child = spawn(args.command, { shell: true, cwd, env: { ...process.env }, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', truncated = false, stopped = false;
    const receive = buffer => { const text = buffer.toString('utf8'), remaining = 30000 - output.length; if (text.length > remaining) truncated = true; if (remaining > 0) output += text.slice(0, remaining); };
    child.stdout.on('data', receive); child.stderr.on('data', receive);
    const cancel = () => { stopped = true; killTree(child); };
    const timer = setTimeout(cancel, Math.min(Number(args.timeout_ms) || 90000, 90000));
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    child.on('error', error => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(error); });
    child.on('close', (code, termSignal) => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); resolve({ exit_code: code, signal: termSignal, stopped, output, truncated, cwd }); });
  });
}
let browserContext, selectedPage;
const issuedSnapshots = new WeakMap();
async function browser(config) {
  if (!config.capabilities.includes('browser')) throw Error('Browser access is not enabled for this computer.');
  if (!browserContext) {
    let chromium; try { ({ chromium } = require('playwright')); } catch { throw Error('Install the companion browser with npm install, then npm run browser:install.'); }
    browserContext = await chromium.launchPersistentContext(path.join(STATE, 'browser-profile'), { headless: false, viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    browserContext.once('close',()=>{browserContext=null;selectedPage=null;});
    browserContext.setDefaultTimeout(15000);
    selectedPage = browserContext.pages()[0] || await browserContext.newPage();
  }
  if (!selectedPage || selectedPage.isClosed()) selectedPage = await browserContext.newPage();
  return selectedPage;
}
async function snapshot(page) {
  const previous=issuedSnapshots.get(page); if(previous) await Promise.all([...previous.refs.values()].map(handle=>handle.dispose().catch(()=>{})));
  const handles=(await page.locator('a,button,input:not([type=hidden]),textarea,select,[role=button]').elementHandles()).slice(0,120),refs=new Map(),elements=[];
  for(let index=0;index<handles.length;index++) {
    const handle=handles[index],ref='[data-pure-studio-ref="'+index+'"]';
    if(!await handle.isVisible()){await handle.dispose();continue;}
    elements.push(await handle.evaluate((el,{index,ref})=>{el.setAttribute('data-pure-studio-ref',String(index));return {ref,tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),label:(el.getAttribute('aria-label')||el.innerText||el.getAttribute('placeholder')||el.getAttribute('name')||'').slice(0,140),type:el.getAttribute('type'),disabled:Boolean(el.disabled)};},{index,ref}));
    refs.set(ref,handle);
  }
  issuedSnapshots.set(page,{url:page.url(),refs});
  return {url:page.url(),title:await page.title(),text:(await page.locator('body').innerText()).slice(0,18000),elements};
}
async function targetFor(page,selector) {
  const issued=issuedSnapshots.get(page),handle=issued?.refs.get(selector);
  if(!handle||issued.url!==page.url()||!await handle.evaluate(el=>el.isConnected).catch(()=>false))throw Error('This control is not in the current browser snapshot. Read a fresh snapshot first.');
  return handle;
}
async function suiteAuthorization(){
 let stat;
 try{stat=await fs.lstat(SUITE_AUTH);}catch(error){if(error.code==='ENOENT')return undefined;throw Error('Local Suite credential unavailable.');}
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('Local Suite credential permissions are unsafe.');
 const file=await fs.open(SUITE_AUTH,require('node:fs').constants.O_RDONLY|require('node:fs').constants.O_NOFOLLOW);
 try{
  const st=await file.stat();
  if(!st.isFile()||st.nlink!==1||st.uid!==process.getuid()||(st.mode&0o077)||st.size>512)throw Error('Local Suite credential permissions are unsafe.');
  const record=JSON.parse(await file.readFile('utf8'));
  if(record.scheme!=='PureStudioNative'||!(/^[A-Za-z0-9_-]{43}$/.test(record.token||'')))throw Error('Local Suite credential invalid. Reauthorize through Suite owner CLI.');
  return 'PureStudioNative '+record.token;
 }finally{await file.close();}
}
// ---------------------------------------------------------------------------------------------
// Studio harness operations: SSH to the server and the code tools (edit, grep, glob, line reads)
// ---------------------------------------------------------------------------------------------

// Reported in every poll so Studio only sends these operations to a companion that knows them.
// 1: ssh_exec and the code tools. 2: git, checkpoints, tests and lint, images, and batched reads.
const HARNESS_PROTOCOL = 2;
// Companion operation -> the harness file tool that implements it.
const HARNESS_FILE_TOOLS = { edit_file: 'edit_file', grep_files: 'grep', glob_files: 'glob', read_lines: 'read_file' };
// Studio rejects a result over 48,000 BYTES of JSON, and its agent loop hands the model at most 32,768
// characters of one result, cutting the rest off mid-JSON. Every harness result is cut here, to this
// many serialised bytes (not characters), so the model always gets a whole result with its own notes.
const HARNESS_RESULT_BYTES = 30000;
const HARNESS_SEARCH_TIMEOUT_MS = 60000;

/**
 * Settings shared with the Studio CLI, read from ~/.studio/.env and the process environment.
 * Only the home directory is consulted: a work folder must not be able to redirect SSH or add secrets.
 */
function harnessSettings(deps = {}) {
  const env = deps.env || process.env;
  const homeDir = deps.homeDir || os.homedir();
  const settings = harnessUtil.loadConfig({ cwd: path.join(homeDir, '.studio'), env, homeDir });
  return { env, homeDir, settings };
}

/** Redactor for results leaving this computer. Pattern redaction still applies when settings cannot be read. */
function harnessRedactor(deps = {}) {
  let secrets;
  try { secrets = harnessSettings(deps).settings.envSecrets; }
  catch { secrets = harnessUtil.secretsFromEnv(deps.env || process.env); }
  return harnessUtil.createRedactor({ secrets });
}

/**
 * Everything ssh_exec settles before it connects: the permission, ssh-disable, the checks on the
 * command, the settings and the command line. Nothing is started and nothing is written here.
 * The approval card shows this plan and ssh_exec makes it again just before it runs, so the two
 * cannot disagree, and whatever ssh_exec refuses is refused for the card in the same words.
 */
function harnessSshPlan(config, args, deps = {}) {
  if (!config.capabilities.includes('shell')) throw Error('Commands are not enabled for this computer.');
  // A computer paired with Commands can already run ssh itself, so the server tool comes with that
  // permission and needs no second step. ssh-disable turns it off on this computer.
  if (config.ssh === false) throw Error('SSH to the server was turned off on this computer. The owner can turn it on with: node companion.cjs ssh-enable');
  if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 16000) throw Error('Provide a command.');
  // ssh would read a leading "-" as one of its own options and act on THIS computer, not on the server.
  if (args.command.trimStart().startsWith('-')) throw Error('Provide a command for the server. It must not start with "-".');
  let loaded;
  try { loaded = harnessSettings(deps); }
  catch (error) { throw Error('The Studio settings in ~/.studio could not be read: ' + String(error.message || error).slice(0, 300)); }
  // The same guard the Studio CLI applies in every mode: a command that would wipe the server is never sent.
  const account = /^([^@\s]+)@/.exec(String(loaded.settings.ssh?.host || ''))?.[1] || 'root';
  // A command sent over ssh starts in the account's home folder, so "rm -rf *" there is a home wipe.
  const fatal = harnessPermissions.catastrophicReason(args.command, { cwd: '~', homeDir: account === 'root' ? '/root' : '/home/' + account });
  if (fatal) throw Error('This command was not sent to the server: ' + fatal + '. A command sent over ssh starts in the home folder of the account: if it is meant for one folder, change into that folder or name it in the command. Otherwise the owner can run it themselves.');
  // The argv comes from the function that also builds it for the run, so it is never written out twice.
  const { commands } = harnessExec.sshExecPlan({ command: args.command, config: loaded.settings, deps: { env: loaded.env, homeDir: loaded.homeDir } });
  return { loaded, card: commandCard('ssh_exec', commands) };
}

async function harnessSsh(config, args, signal, deps = {}) {
  const { loaded, card } = harnessSshPlan(config, args, deps);
  requireSameCard(jobApproval(deps), card);
  // A job is abandoned after 95 seconds, so the command must time out (and report it) before that.
  const result = await harnessExec.sshExec({
    command: args.command,
    timeoutMs: Math.min(Number(args.timeout_ms) || 90000, 90000),
    signal,
    config: loaded.settings,
    deps: { env: loaded.env, homeDir: loaded.homeDir, spawnImpl: deps.spawnImpl },
  });
  if (signal?.aborted) throw Error('Task cancelled.');
  return { exit_code: result.exit_code, stdout: result.stdout, stderr: result.stderr, timed_out: result.timed_out };
}

/**
 * A local transport that only reads and writes inside the paired work folders.
 * scoped() checks the path the model named; this also covers files a search reaches on its own,
 * such as a symlink inside a work folder that points somewhere else.
 * `alsoFile` is for an edit outside the work folders that the owner approved: the real location of
 * that one file, which may then be read and written as well. Nothing beside it and nothing below it.
 */
function harnessTransportFor(config, alsoFile = null) {
  const local = harnessTransport.createLocalTransport({ cwd: config.roots[0] });
  /** The real location of a path (symlinks resolved), or null when it is missing or outside the work folders. */
  async function confined(target) {
    try { const real = await fs.realpath(local.resolve(target)); return config.roots.some(root => within(root, real)) || (alsoFile !== null && real === alsoFile) ? real : null; }
    catch { return null; }
  }
  async function guarded(target) {
    const real = await confined(target);
    if (!real) throw new harnessUtil.HarnessError('ENOENT', OUTSIDE_FOLDERS);
    return real;
  }
  const unavailable = () => { throw new harnessUtil.HarnessError('UNSUPPORTED', 'Commands are not available to file operations.'); };
  // Reads and writes use the resolved location that passed the check, never the name that was asked for:
  // a write through a symlink changes the file it points at, and only when that file is inside a work folder.
  return {
    ...local,
    stat: async target => { const real = await confined(target); return real ? local.stat(real) : null; },
    readFile: async (target, options) => local.readFile(await guarded(target), options),
    writeFile: async (target, text, options) => local.writeFile(await guarded(target), text, options),
    exec: unavailable,
    start: unavailable,
  };
}

/**
 * Run one harness file tool. `target` is a path that scoped() has already confined.
 * A pattern from a model can spin for hours; the tools match patterns on a worker thread and
 * end it on `signal` or after `searchTimeoutMs`, so the companion stays responsive.
 */
async function harnessFileTool(config, operation, target, args, signal, searchTimeoutMs = HARNESS_SEARCH_TIMEOUT_MS, checkpoint) {
  const transport = harnessTransportFor(config);
  const tool = harnessFs.tools({ transport, config: { models: { main: null } }, searchTimeoutMs, checkpoint }).find(item => item.name === HARNESS_FILE_TOOLS[operation]);
  const input = operation === 'edit_file' ? { path: target, edits: args.edits }
    : operation === 'read_lines' ? { path: target, start_line: args.start_line, end_line: args.end_line }
    : operation === 'glob_files' ? { pattern: args.pattern, path: target }
    : { pattern: args.pattern, path: target, glob: args.glob, ignore_case: args.ignore_case, context: args.context, max_results: args.max_results };
  // The tools treat a missing argument and an undefined one differently in places; send only what was given.
  for (const key of Object.keys(input)) if (input[key] === undefined) delete input[key];
  return tool.run(input, { signal, toolCallId: 'companion', emit() {} });
}

/** Cut holder[key] to its longest beginning (plus `marker`) for which `ok()` holds. */
function shortenText(holder, key, marker, ok) {
  const full = holder[key];
  let keep = 0, tooMany = full.length;
  while (keep < tooMany) {
    const middle = Math.ceil((keep + tooMany) / 2);
    holder[key] = full.slice(0, middle) + marker;
    if (ok()) keep = middle; else tooMany = middle - 1;
  }
  holder[key] = full.slice(0, keep) + marker;
}

/**
 * Shorten an oversized result instead of failing it, and say where to continue.
 * The limit is on the BYTES of the serialised result: a control character costs six bytes in JSON
 * and a CJK character three, so counting characters is not enough.
 */
function fitHarnessResult(result, limit = HARNESS_RESULT_BYTES) {
  const bytes = value => Buffer.byteLength(JSON.stringify(value));
  const fits = value => bytes(value) <= limit;
  if (fits(result)) return result;
  const out = { ...result, truncated: true };
  const shorten = (holder, key, marker, ok = () => fits(out)) => shortenText(holder, key, marker, ok);

  if (Array.isArray(out.matches)) {
    out.matches = [...out.matches];
    out.note = 'The result was shortened to fit. Narrow the pattern or path to see the rest.';
    while (out.matches.length > 1 && !fits(out)) out.matches.pop();
    if (!fits(out) && out.matches.length === 1) {
      // One match can be too large on its own: give up its context first, farthest lines first, then its text.
      const only = { ...out.matches[0], before: [...(out.matches[0].before || [])], after: [...(out.matches[0].after || [])] };
      out.matches = [only];
      while (!fits(out) && (only.before.length || only.after.length)) {
        if (only.after.length >= only.before.length) only.after.pop(); else only.before.shift();
      }
      if (!fits(out) && typeof only.text === 'string') shorten(only, 'text', '...');
    }
  } else if (typeof out.content === 'string' && Number.isInteger(out.start_line)) {
    const lines = out.content.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    while (lines.length > 1 && bytes({ ...out, content: lines.join('\n') + '\n' }) > limit - 200) lines.pop();
    out.content = lines.join('\n') + '\n';
    out.end_line = out.start_line + lines.length - 1;
    out.note = 'Output limited to fit one result. Continue with start_line ' + (out.end_line + 1) + '.';
    if (!fits(out)) shorten(out, 'content', '...[line shortened]\n');
  } else if (typeof out.content === 'string' || typeof out.markdown === 'string') {
    out.note = 'The text was shortened to fit one result. Ask for less at a time.';
    shorten(out, typeof out.content === 'string' ? 'content' : 'markdown', '\n...[shortened]');
  } else if (typeof out.diff === 'string') {
    // git_diff returns the diff that was asked for; edit_file returns a preview of what it changed.
    // A note that is already there (an edit outside the work folders has no checkpoint) still matters; add to it.
    out.note = (typeof out.note === 'string' && out.note ? out.note + ' ' : '') + (Object.hasOwn(out, 'empty') ? 'The diff was shortened to fit one result. Narrow git_diff with path to see the rest.'
      : 'The whole edit was applied; only this preview of it was shortened.');
    shorten(out, 'diff', '\n...[diff shortened]');
  } else if (Array.isArray(out.checkpoints)) {
    // A rollback works from the newest checkpoint, so the oldest are the ones to leave out.
    out.checkpoints = [...out.checkpoints];
    out.note = 'Only the newest checkpoints are listed, to fit one result.';
    while (out.checkpoints.length > 1 && !fits(out)) out.checkpoints.shift();
    if (!fits(out) && out.checkpoints.length === 1) {
      const only = { ...out.checkpoints[0], files: [...(out.checkpoints[0].files || [])] };
      out.checkpoints = [only];
      while (only.files.length > 0 && !fits(out)) only.files.pop();
    }
  } else if (Array.isArray(out.files) || Array.isArray(out.entries)) {
    const key = Array.isArray(out.files) ? 'files' : 'entries';
    out[key] = [...out[key]];
    // git_status takes no pattern or path, so its list is narrowed in another way.
    out.note = Object.hasOwn(out, 'clean') ? 'There are more changed files than fit in one result. Use git_diff with a path, or run a narrower git status with run_command, to see the rest.'
      : 'The list was shortened to fit. Narrow the pattern or path to see the rest.';
    while (out[key].length > 0 && !fits(out)) out[key].pop();
  } else if (typeof out.stdout === 'string' || typeof out.stderr === 'string') {
    // A note that is already there (the 85 second stop of run_tests) still matters; add to it.
    out.note = (typeof out.note === 'string' && out.note ? out.note + ' ' : '') + 'The output was shortened to fit one result. Send it to a file and read that in parts.';
    // stderr keeps a quarter of the room, or all that stdout leaves free when that is more; it is cut,
    // and marked as cut, only when it is over that. stdout gets everything that is left.
    if (typeof out.stderr === 'string') {
      const share = Math.max(limit / 4, limit - bytes({ ...out, stderr: '' }));
      if (bytes(out.stderr) > share) shorten(out, 'stderr', '\n...[shortened]', () => bytes(out.stderr) <= share);
    }
    if (typeof out.stdout === 'string' && !fits(out)) shorten(out, 'stdout', '\n...[shortened]');
  } else {
    // Any other list (branches, MCP tools): drop entries from the end of the largest one.
    const key = Object.keys(out).filter(name => Array.isArray(out[name])).sort((a, b) => bytes(out[b]) - bytes(out[a]))[0];
    if (key) {
      out[key] = [...out[key]];
      out.note = 'The list was shortened to fit one result.';
      while (out[key].length > 0 && !fits(out)) out[key].pop();
    }
  }
  // Whatever its shape, nothing larger than the limit leaves this function.
  return fits(out) ? out : { truncated: true, note: 'The result was too large to deliver and could not be shortened. Ask for less at a time.' };
}

async function harnessFiles(config, operation, args, signal, deps = {}) {
  if (!config.capabilities.includes('files')) throw Error('File access is not enabled for this computer.');
  const needsFile = operation === 'edit_file' || operation === 'read_lines';
  if (needsFile && (typeof args.path !== 'string' || !args.path)) throw Error('Provide a file path.');
  // Confinement comes first, exactly as for read_file and write_file; search roots are confined too.
  // Only an edit can go on outside the work folders, and only with the owner's approval on the job.
  const place = operation === 'edit_file' ? await located(config, args.path) : null;
  if (place && !place.inside) return harnessOutsideEdit(config, place, args, signal, deps);
  const target = place ? place.real : await scoped(config, args.path || '.');
  const redact = harnessRedactor(deps);
  try {
    // Every edit is its own checkpoint, so checkpoint_rollback can undo exactly one of them. The
    // conversation's list is made only when the tool is about to write: an edit that cannot be made
    // (its text is not in the file) must not take the place of another conversation's checkpoints.
    let checkpoint = null;
    const onWrite = operation === 'edit_file' && harnessCheckpointDir(deps) ? {
      before: async file => { if (!checkpoint) { checkpoint = harnessCheckpointer(deps); checkpoint.beginTurn(); } return checkpoint.before(file); },
    } : undefined;
    let result;
    try { result = await harnessFileTool(config, operation, target, args, signal, deps.searchTimeoutMs, onWrite); }
    catch (error) { if (checkpoint) await checkpoint.discard().catch(() => {}); throw error; }
    const checkpointId = checkpoint ? checkpoint.currentId() : null;
    // The write happened: note what it left in the file, so a rollback can see a later change by somebody else.
    if (checkpointId !== null) await checkpoint.written(result.path, result.sha256).catch(() => {});
    return fitHarnessResult(redact.deep(checkpointId === null ? result : { ...result, checkpoint_id: checkpointId }));
  } catch (error) {
    if (signal?.aborted || error.code === 'ABORTED') throw Error('Task cancelled.');
    // A failed edit quotes the closest line of the file, so errors are redacted like results.
    throw Error(redact(String(error.message || error)));
  }
}

// Checkpoints: copies of files taken just before edit_file and write_file change them, kept in the
// companion's private state folder and only ever restored to the paths they were taken from.
// Each conversation has its own list, so a rollback in one task can never undo another task's edits.
// The worker names the real folder for every job; a caller that names none gets no checkpoints,
// so nothing is ever written to the owner's state folder by accident.
const HARNESS_CHECKPOINT_LIMIT = 100;
// A companion runs for weeks: only the conversations used most recently keep their copies.
const HARNESS_CHECKPOINT_SCOPES = 24;
const harnessCheckpointers = new Map();
// One id sequence for the whole process, taken from the clock. An id is never given out twice: not after a
// conversation's list was dropped, and not by a companion started later. So an id the model kept from
// earlier in a conversation either still means the same edit or is unknown.
let harnessCheckpointLast = 0;
function harnessCheckpointId() {
  harnessCheckpointLast = Math.max(harnessCheckpointLast + 1, Date.now());
  return harnessCheckpointLast;
}
function harnessCheckpointDir(deps) {
  if (typeof deps?.checkpointDir === 'string' && deps.checkpointDir) return deps.checkpointDir;
  return typeof deps?.homeDir === 'string' && deps.homeDir ? path.join(deps.homeDir, '.pure-studio', 'checkpoints') : null;
}
/**
 * The checkpoint list of the job's conversation, or null when no folder is named for checkpoints.
 * Only a write makes a list: with `create` false a conversation that never wrote gets null too, so
 * that looking (checkpoint_list, git, tests) can never push another conversation's copies out.
 */
function harnessCheckpointer(deps, { create = true } = {}) {
  const dir = harnessCheckpointDir(deps);
  if (!dir) return null;
  const scope = hash(String(deps.checkpointScope || 'shared')).slice(0, 32), key = dir + '\n' + scope;
  let checkpointer = harnessCheckpointers.get(key);
  if (!checkpointer && !create) return null;
  // Taken out and put back, so the map stays ordered from least to most recently used.
  if (checkpointer) harnessCheckpointers.delete(key);
  else checkpointer = harnessExec.createCheckpointer({
    transport: harnessTransport.createLocalTransport({ cwd: os.homedir() }), dir: path.join(dir, 'companion-' + process.pid), sessionId: scope, limit: HARNESS_CHECKPOINT_LIMIT,
    nextId: harnessCheckpointId,
    // Removed with Node, not a shell command, so it works the same on Windows.
    remove: (target, { recursive = false } = {}) => fs.rm(target, { recursive, force: true }),
  });
  harnessCheckpointers.set(key, checkpointer);
  for (const [oldest, stale] of harnessCheckpointers) {
    if (harnessCheckpointers.size <= HARNESS_CHECKPOINT_SCOPES) break;
    harnessCheckpointers.delete(oldest); stale.dispose().catch(() => {});
  }
  return checkpointer;
}
/** Copies left by an earlier companion process can no longer be rolled back to; remove them when the worker starts. */
async function clearStaleCheckpoints(dir = path.join(STATE, 'checkpoints')) {
  const names = await fs.readdir(dir).catch(() => []);
  for (const name of names) if (/^companion-\d+$/.test(name) && name !== 'companion-' + process.pid) await fs.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
}
/** The copies this process took are of no use once it stops; remove them and forget the lists. */
async function removeOwnCheckpoints(dir = path.join(STATE, 'checkpoints')) {
  for (const key of [...harnessCheckpointers.keys()]) if (key.startsWith(dir + '\n')) harnessCheckpointers.delete(key);
  await fs.rm(path.join(dir, 'companion-' + process.pid), { recursive: true, force: true }).catch(() => {});
}
/**
 * Whether a checkpointed path may be written or removed now. Work folders can change after a checkpoint
 * was taken, and a file can have been replaced by a folder or a link. A folder cannot be written as a
 * file, and writing through a link would change another file, so only a regular file inside a work
 * folder is written over. A missing file is judged by the nearest folder that still exists.
 */
async function restorable(config, target) {
  const inside = real => config.roots.some(root => within(root, real));
  const missing = error => ['ENOENT', 'ENOTDIR'].includes(error.code);
  let info = null;
  try { info = await fs.lstat(target); } catch (error) { if (!missing(error)) throw error; }
  if (info) {
    if (!info.isFile()) return false;
    // A folder on the way may itself be a link that leads outside.
    try { return inside(await fs.realpath(target)); } catch { return false; }
  }
  for (let folder = path.dirname(target); ; folder = path.dirname(folder)) {
    let real;
    try { real = await fs.realpath(folder); }
    catch (error) {
      if (!missing(error) || path.dirname(folder) === folder) return false;
      // Something is there but leads nowhere (a broken link): the restore would have to go through it.
      if (await fs.lstat(folder).then(() => true, () => false)) return false;
      continue;
    }
    // A file now stands where one of the folders was: nothing can be written below it.
    if (!(await fs.stat(real)).isDirectory()) return false;
    return inside(path.join(real, path.relative(folder, target)));
  }
}
/** Whether the file holds exactly the bytes with this sha256 now. A missing file has not been changed; one that cannot be read counts as changed. */
async function unchangedSince(file, sha256) {
  const sum = createHash('sha256');
  // Read as a stream: the file may have grown far beyond what fits in memory since the edit.
  try { for await (const chunk of require('node:fs').createReadStream(file)) sum.update(chunk); }
  catch (error) { return ['ENOENT', 'ENOTDIR'].includes(error.code); }
  return sum.digest('hex') === sha256;
}

// Companion operation -> the harness tool that implements it, and the permission it needs.
const HARNESS_EXEC_TOOLS = {
  git_status: 'shell', git_diff: 'shell', git_branch: 'shell', git_commit: 'shell', git_push: 'shell', run_tests: 'shell', run_lint: 'shell',
  checkpoint_list: 'files', checkpoint_rollback: 'files',
};
// A job is abandoned after 95 seconds, so a command must stop (and say so) before that.
const HARNESS_EXEC_TIMEOUT_MS = 85000;

/**
 * git, checkpoint and project-command operations: the same tools the Studio CLI runs, in a paired work folder.
 * With `cardOnly` (git_commit and git_push) nothing is run: the tool's plan is returned as the owner's
 * approval card. It takes the same way in as the run, so every refusal and its wording are the same.
 */
async function harnessExecTool(config, operation, args, signal, deps = {}, { cardOnly = false } = {}) {
  const needs = HARNESS_EXEC_TOOLS[operation];
  if (!config.capabilities.includes(needs)) throw Error(needs === 'shell' ? 'Commands are not enabled for this computer.' : 'File access is not enabled for this computer.');
  const { cwd: folder, ...input } = args;
  if (folder !== undefined && (typeof folder !== 'string' || !folder)) throw Error('Provide cwd as a folder inside the paired work folders.');
  // These tools run their commands through sh, which a Windows computer does not have.
  if (needs === 'shell' && (deps.platform || process.platform) === 'win32') throw Error('The git, test and lint tools are not available on Windows yet. Use run_command.');
  const cwd = await scoped(config, folder || '.');
  const local = harnessTransport.createLocalTransport({ cwd, spawnImpl: deps.spawnImpl });
  const limit = Number(deps.execTimeoutMs) > 0 ? Math.min(Number(deps.execTimeoutMs), HARNESS_EXEC_TIMEOUT_MS) : HARNESS_EXEC_TIMEOUT_MS;
  const transport = { ...local, exec: (command, options = {}) => local.exec(command, { ...options, timeoutMs: Math.min(Number(options.timeoutMs) || limit, limit) }) };
  // Only the two checkpoint operations use the conversation's list, and they never start one.
  let checkpoint;
  if (operation.startsWith('checkpoint_')) {
    if (!harnessCheckpointDir(deps)) throw Error('Checkpoints are not available here.');
    checkpoint = harnessCheckpointer(deps, { create: false }) || undefined;
    if (!checkpoint && operation === 'checkpoint_list') return { checkpoints: [] };
    if (!checkpoint) throw Error('There is nothing to roll back: no files have been written in this session.');
  }
  const { force, ...toolInput } = input;
  const tool = harnessExec.tools({ transport, config: {}, deps: {}, checkpoint }).find(item => item.name === operation);
  const redact = harnessRedactor(deps);
  try {
    if (operation === 'checkpoint_rollback') {
      // Checked before anything is restored, so that a rollback which cannot be whole changes nothing.
      const all = checkpoint.list(), first = toolInput.id === undefined || toolInput.id === null ? all.length - 1 : all.findIndex(row => row.id === Number(toolInput.id));
      const undone = first < 0 ? [] : all.slice(first);
      for (const row of undone) for (const file of row.files)
        if (!(await restorable(config, file.path))) throw Error('Checkpoint ' + row.id + ' holds ' + file.path + ', which cannot be put back: a folder or a link is in its place, a file is in the way of its folder, or it is outside the paired work folders. Nothing was restored.');
      // Another conversation, a command or the owner may have changed a file after this conversation wrote it:
      // since its last write, or between two of its writes when the rollback goes back past both. Putting the
      // old copy back would erase that change without a word, so it has to be asked for, with every file named.
      if (force !== true && undone.length) {
        const changed = new Set(checkpoint.changedBetween(undone[0].id));
        for (const [file, left] of checkpoint.left(undone[0].id)) if (left && !changed.has(file) && !(await unchangedSince(file, left))) changed.add(file);
        if (changed.size) {
          // The message is cut at 2,000 characters further on, and what to do next must survive that.
          const shown = []; let room = 1200;
          for (const file of changed) { const name = file.length > 300 ? '...' + file.slice(-300) : file; if (shown.length && name.length > room) break; shown.push(name); room -= name.length + 2; }
          const one = changed.size === 1;
          throw Error(shown.join(', ') + (shown.length < changed.size ? ' and ' + (changed.size - shown.length) + ' more' : '') + (one ? ' was' : ' were') + ' changed after the last edit this conversation made to ' + (one ? 'it' : 'them') +
            ', or cannot be read now (another task, a command or the owner did that). Nothing was restored. To put the checkpointed content back anyway, call checkpoint_rollback again with force: true.');
        }
      }
    }
    // The owner's card for a commit or a push, or the check that what is about to run is still that card.
    // The check is made only when one exact card was approved: for these commands Studio is the gate.
    const approval = operation === 'git_commit' || operation === 'git_push' ? jobApproval(deps) : null;
    if (cardOnly || (approval && Object.hasOwn(approval, 'fingerprint'))) {
      const card = await harnessGitCard(operation, tool, toolInput, cwd, signal);
      if (signal?.aborted) throw Error('Task cancelled.');
      if (cardOnly) return deliverCard(redact, card);
      requireSameCard(approval, card);
    }
    const result = await tool.run(toolInput, { signal, toolCallId: 'companion', emit() {} });
    if (signal?.aborted) throw Error('Task cancelled.');
    const noted = (operation === 'run_tests' || operation === 'run_lint') && result.timed_out
      ? { ...result, note: 'Stopped at the 85 second limit. Start it with command_start and read it with command_check.' } : result;
    return fitHarnessResult(redact.deep(noted));
  } catch (error) {
    if (signal?.aborted || error.code === 'ABORTED') throw Error('Task cancelled.');
    throw Error(redact(String(error.message || error)).slice(0, 2000));
  }
}

// ---------------------------------------------------------------------------------------------
// The owner's yes: approval cards, and the check that what runs is what the card showed
// ---------------------------------------------------------------------------------------------

// Studio asks the owner before ssh_exec, git_commit and git_push run, and before write_file or
// edit_file change a file outside the paired work folders. Studio decides when to ask, keeps the
// answer and enforces it. This computer makes the card, because only it knows the ssh host and key,
// the branch a push really names and the file on disk, and it checks at run time that it is about
// to do exactly what the card showed.

// Reported in every poll so Studio asks for a card only from a companion that can make one.
const APPROVAL_PROTOCOL = 1;
const APPROVAL_OPERATIONS = ['ssh_exec', 'git_commit', 'git_push', 'write_file', 'edit_file'];
const APPROVAL_CHANGED = 'What this would do has changed since the owner approved it, so nothing was run. Ask again to get a fresh approval.';
const OUTSIDE_FOLDERS = 'This path is outside the paired work folders.';
const OUTSIDE_NOTE = 'This file is outside the paired work folders, so no checkpoint was taken and checkpoint_rollback will not undo this write.';
// An existing file larger than this is not turned into a diff for a card; write_file replaces all of it anyway.
const CARD_DIFF_BYTES = 2 * 1024 * 1024;
// A file outside the work folders that is larger than this is not read at all; it is the limit read_file has.
const OUTSIDE_FILE_BYTES = 20971520;
// How much of `git status --short` a card shows. The fingerprint is taken of all of it.
const CARD_STATUS_CHARS = 4000;

/**
 * The approval Studio attached to this job, or null. It is read from the job alone: a key named
 * "approval", "fingerprint" or "grant" among an operation's args comes from a model and is never looked at.
 * { fingerprint } means the owner approved one exact card; { grant: 'run', folder } means the owner
 * approved this kind of operation for the rest of the task.
 */
function jobApproval(deps) {
  const approval = deps?.approval;
  if (!approval || typeof approval !== 'object' || Array.isArray(approval)) return null;
  // Whatever stands under "fingerprint" is compared with the card; anything but the same text fails.
  if (Object.hasOwn(approval, 'fingerprint')) return { fingerprint: approval.fingerprint };
  if (approval.grant === 'run') return { grant: 'run', folder: approval.folder };
  return null;
}

/** Stop when the owner approved one exact card and what is about to run is no longer that card. */
function requireSameCard(approval, card) {
  if (approval && Object.hasOwn(approval, 'fingerprint') && approval.fingerprint !== card.fingerprint) throw Error(APPROVAL_CHANGED);
}

/**
 * The card for commands: each one as the argv that would be started, in order. The fingerprint is the
 * sha256 of a canonical JSON of everything that defines the effect; `defining` adds what the argv
 * alone does not say (the status a commit was planned on, the commit a push would send).
 */
function commandCard(operation, commands, details = '', defining = {}) {
  return { operation, kind: 'command', commands, ...(details ? { details } : {}), fingerprint: canonicalDigest({ operation, commands, ...defining }) };
}

/** The status text for a card: whole lines up to a length that reads well, then how many lines were left out. */
function cardStatus(status) {
  const lines = String(status).replace(/\n+$/, '').split('\n'), shown = [];
  let size = 0;
  for (const line of lines) {
    if (shown.length && size + line.length + 1 > CARD_STATUS_CHARS) break;
    shown.push(line); size += line.length + 1;
  }
  const left = lines.length - shown.length;
  return shown.join('\n') + (left ? '\n...and ' + left + ' more ' + (left === 1 ? 'line' : 'lines') : '');
}

/**
 * The card for git_commit or git_push, from the tool's own plan (harness-tools-exec.cjs): nothing is
 * staged, committed or pushed. `cwd` is the real folder the commands run in.
 */
async function harnessGitCard(operation, tool, input, cwd, signal) {
  const planned = await tool.plan(input, { signal, toolCallId: 'companion', emit() {} });
  const commands = planned.commands.map(command => ({ argv: command.argv, cwd }));
  if (operation === 'git_commit') return commandCard(operation, commands, cardStatus(planned.status), { status: planned.status });
  const subject = planned.subject ? ': ' + planned.subject.slice(0, 300) : ' (the commit has no subject line)';
  return commandCard(operation, commands, 'Branch ' + planned.branch + ' is at commit ' + planned.commit + subject, { commit: planned.commit });
}

/**
 * Where a path really leads (symlinks resolved) and whether that is inside a paired work folder.
 * It reads a path exactly as scoped() does. scoped() refuses what is outside; a write that the owner
 * may have approved has to know the real place before it can be refused or let through.
 */
async function located(config, value = '.', { create = false } = {}) {
  if (typeof value !== 'string' || value.length > 4096 || value.includes('\0')) throw Error('Invalid local path.');
  const candidate = path.resolve(config.roots[0], value);
  let real;
  try { real = await fs.realpath(candidate); }
  catch (error) {
    if (!create || error.code !== 'ENOENT') throw error;
    real = path.join(await fs.realpath(path.dirname(candidate)), path.basename(candidate));
  }
  return { real, inside: config.roots.some(root => within(root, real)) };
}

/**
 * Whether a grant for `folder` and everything below it covers the real target. Both are compared by
 * their real locations, so a link inside the folder that points elsewhere is not covered. A folder
 * that is missing, is not a folder, or is not given as an absolute path covers nothing.
 */
async function grantCovers(folder, real) {
  if (typeof folder !== 'string' || !folder || folder.length > 4096 || folder.includes('\0') || !path.isAbsolute(folder)) return false;
  try {
    const granted = await fs.realpath(folder);
    return (await fs.stat(granted)).isDirectory() && within(granted, real);
  } catch { return false; }
}

/**
 * A diff for a write_file whose old content is not shown line by line: every line of the new content, as added.
 * write_file replaces the whole file, so this is all the owner needs to see to know what the file will hold.
 * It has the two header lines and the hunk line of a unified diff, so it reads and is drawn like one.
 */
function replacementDiff(file, why, content) {
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return ['--- a/' + file, '+++ b/' + file, '@@ ' + why + ' @@', ...lines.map(line => '+' + line)].join('\n');
}

/**
 * What write_file or edit_file would leave in a file, worked out without writing anything: every
 * check the operation makes first, the content afterwards and a fingerprint of exactly that change
 * (the real path, the sha256 of the bytes there now or null, the sha256 of the new content).
 * `place` comes from located(). The approval card shows this plan, and the write that follows makes
 * this change and no other.
 */
async function harnessWritePlan(config, operation, place, args, signal) {
  const fingerprint = (before, after) => canonicalDigest({ operation, path: place.real, before, after });
  if (operation === 'write_file') {
    if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > 30000) throw Error('File content must be text up to 30 KB per write.');
    // Outside the work folders the path is the model's choice and nobody has said yes to anything yet:
    // a device or a pipe is never opened, and a very large file is never read into memory.
    if (!place.inside) {
      let found = null; try { found = await fs.stat(place.real); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (found && !found.isFile()) throw Error('This path is not an ordinary file, so it cannot be written through Studio.');
      if (found && found.size > OUTSIDE_FILE_BYTES) throw Error('The file at this path is larger than 20 MB, so it cannot be replaced through Studio.');
    }
    let previous; try { previous = await fs.readFile(place.real); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if ((previous && args.expected_sha256 !== hash(previous)) || (!previous && args.expected_sha256)) throw Error('The file changed. Read it first and supply its current SHA-256, or null for a new file.');
    const replaces = why => replacementDiff(place.real, why, args.content);
    return {
      operation, place, previous, content: args.content, newFile: !previous,
      fingerprint: fingerprint(previous ? hash(previous) : null, hash(args.content)),
      // The new content is always on the card in full. Only the old content can be left out, and the card says so.
      diff() {
        if (previous && previous.length > CARD_DIFF_BYTES) return replaces('the existing file (' + previous.length + ' bytes) is too large to show; all of it is replaced');
        if (previous && harnessFs.isBinary(previous)) return replaces('the existing file (' + previous.length + ' bytes) is binary and is not shown; all of it is replaced');
        return harnessUtil.unifiedDiff(previous ? previous.toString('utf8') : '', args.content, place.real);
      },
      // For a change too long to show as a diff: the new content alone.
      ...(previous ? { replacement: () => replaces('the existing file (' + previous.length + ' bytes) is not shown here; all of it is replaced') } : {}),
    };
  }
  // edit_file is planned by the harness tool that also makes the edit. Its transport reads and writes
  // inside the work folders and, for a file outside them, that one file at its real location.
  const transport = harnessTransportFor(config, place.inside ? null : place.real);
  const tool = harnessFs.tools({ transport, config: { models: { main: null } } }).find(item => item.name === 'edit_file');
  const planned = await tool.plan({ path: place.real, edits: args.edits }, { signal, toolCallId: 'companion', emit() {} });
  return {
    operation, place, content: planned.after, newFile: false,
    fingerprint: fingerprint(planned.beforeSha256, hash(planned.after)),
    diff: () => harnessUtil.unifiedDiff(planned.before, planned.after, planned.file),
    // Writes the plan that was fingerprinted, not a fresh reading of the file.
    apply: () => tool.apply(planned),
  };
}

/** The card for a write: where it really lands, whether that is outside the work folders, and the diff. */
function writeCard(plan, diff = plan.diff()) {
  return { operation: plan.operation, kind: 'write', path: plan.place.real, outside: !plan.place.inside, new_file: plan.newFile, diff, bytes: Buffer.byteLength(plan.content), fingerprint: plan.fingerprint };
}

/**
 * The gate for a write outside the paired work folders. Without the owner's approval on the job it
 * is refused in the words it always was. An approval of one card lets through exactly the change that
 * card showed. A grant lets through files in its folder and below, by their real location.
 * Returns the plan of the write that may go ahead.
 */
async function approvedOutside(deps, place, makePlan) {
  const approval = jobApproval(deps);
  if (!approval) throw Error(OUTSIDE_FOLDERS);
  if (approval.grant === 'run') {
    if (!(await grantCovers(approval.folder, place.real))) throw Error(OUTSIDE_FOLDERS);
    return makePlan();
  }
  const plan = await makePlan();
  requireSameCard(approval, plan);
  return plan;
}

/**
 * The message of a failed edit or edit preview for a file outside the paired work folders. Inside them a
 * failed edit quotes the closest line of the file to help the model; outside, nothing of the file is
 * handed back, because nothing outside the work folders may be read through Studio.
 */
function outsideEditMessage(error, redact) {
  const text = String(error.message || error);
  if (error.code !== 'NO_MATCH') return redact(text);
  const which = /^Edit \d+: /.exec(text);
  return (which ? which[0] : '') + 'old_string was not found in the file. Nothing was written. The file is outside the paired work folders, so none of its text is shown here.';
}

/**
 * edit_file on a file outside the paired work folders, which only the owner's approval allows.
 * Every other rule of an edit stays: all edits or none, the file keeps its permissions and line endings.
 * No checkpoint is taken, because a rollback only ever restores inside the work folders; the result says so.
 */
async function harnessOutsideEdit(config, place, args, signal, deps = {}) {
  const redact = harnessRedactor(deps);
  try {
    const plan = await approvedOutside(deps, place, () => harnessWritePlan(config, 'edit_file', place, args, signal));
    if (signal?.aborted) throw Error('Task cancelled.');
    const result = await plan.apply();
    return fitHarnessResult(redact.deep({ ...result, note: OUTSIDE_NOTE }));
  } catch (error) {
    if (signal?.aborted || error.code === 'ABORTED') throw Error('Task cancelled.');
    throw Error(outsideEditMessage(error, redact));
  }
}

/**
 * write_file. Inside the paired work folders it does what it always did, and an approval on the job
 * changes nothing. Outside them it is refused unless the owner approved exactly this write, or
 * granted the folder for the task; it is then made with the same rules (30 KB, the SHA-256 of the
 * file being replaced) but without a checkpoint, and the result says so.
 */
async function harnessWriteFile(config, args, signal, deps = {}) {
  const place = await located(config, args.path || '.', { create: true });
  const makePlan = () => harnessWritePlan(config, 'write_file', place, args, signal);
  const plan = place.inside ? await makePlan() : await approvedOutside(deps, place, makePlan);
  const filename = place.real, previous = plan.previous;
  // Kept so checkpoint_rollback can undo this write; a write is never refused because the copy failed.
  // It is taken only after the checks above and dropped when the write fails, so every checkpoint is a real write.
  // A write outside the work folders has none: a rollback only ever restores inside them.
  let checkpoint = null, checkpointId = null, uncovered = false;
  if (place.inside) {
    try { checkpoint = harnessCheckpointer(deps); if (checkpoint) { checkpoint.beginTurn(); await checkpoint.before(filename); checkpointId = checkpoint.currentId(); } }
    catch {
      // No copy, so no checkpoint: an empty one would let a later rollback report success and undo nothing.
      if (checkpoint) await checkpoint.discard().catch(() => {});
      checkpoint = null; checkpointId = null; uncovered = true;
    }
  }
  const temporary = filename + '.studio-' + randomUUID();
  try {
    await fs.writeFile(temporary, args.content, { flag:'wx',mode:0o600 });
    if (!previous) await fs.link(temporary,filename);
    else { if (hash(await fs.readFile(filename))!==args.expected_sha256) throw Error('The file changed while this write was prepared. Read it again.'); await fs.rename(temporary,filename); }
  } catch (error) { if (checkpoint) await checkpoint.discard().catch(() => {}); throw error; }
  finally { await fs.rm(temporary,{force:true}); }
  if (checkpoint) await checkpoint.written(filename, hash(args.content)).catch(() => {});
  return { path: filename, bytes: Buffer.byteLength(args.content), sha256: hash(args.content), written: true, ...(checkpointId ? { checkpoint_id: checkpointId } : {}),
    ...(uncovered ? { note: 'No checkpoint could be taken for this write, so checkpoint_rollback will not undo it.' } : {}),
    ...(place.inside ? {} : { note: OUTSIDE_NOTE }) };
}

/** The card for write_file or edit_file, inside the work folders or outside them. Nothing is written and no checkpoint is taken. */
async function harnessWriteCard(config, operation, args, signal, deps = {}) {
  if (!config.capabilities.includes('files')) throw Error('File access is not enabled for this computer.');
  if (operation === 'edit_file' && (typeof args.path !== 'string' || !args.path)) throw Error('Provide a file path.');
  const place = await located(config, args.path || '.', { create: operation === 'write_file' });
  const redact = harnessRedactor(deps);
  try {
    const plan = await harnessWritePlan(config, operation, place, args, signal);
    if (signal?.aborted) throw Error('Task cancelled.');
    try { return deliverCard(redact, writeCard(plan)); }
    catch (error) {
      // write_file replaces the whole file: when the change is too long to show as a diff, the card shows the new content alone.
      if (error.code !== 'CARD_TOO_LONG' || !plan.replacement) throw error;
      return deliverCard(redact, writeCard(plan, plan.replacement()));
    }
  } catch (error) {
    if (signal?.aborted || error.code === 'ABORTED') throw Error('Task cancelled.');
    if (error.code === 'CARD_TOO_LONG' || error.code === 'CARD_HIDDEN') throw Error(error.message);
    // The same words the operation itself would use: edit_file redacts its errors, write_file's are passed
    // on as they are. Outside the work folders a failed edit does not quote the file.
    if (operation !== 'edit_file') throw error;
    throw Error(place.inside ? redact(String(error.message || error)) : outsideEditMessage(error, redact));
  }
}

/**
 * The diff as the owner will see it. Text that looks like a secret is hidden, as in every result, so that a
 * secret in the existing file does not leave this computer. But what the write would ADD is what the owner
 * says yes to, and a card must never show less of that than will be written: when hiding would touch an added
 * line, or change the number of lines so that added lines can no longer be told apart, there is no card.
 * The first two lines are the file names of the diff, not content.
 */
function cardDiff(redact, diff) {
  const shown = redact(diff);
  if (shown === diff) return diff;
  const given = diff.split('\n'), hidden = shown.split('\n');
  if (given.length !== hidden.length || given.some((line, index) => index > 1 && line.startsWith('+') && line !== hidden[index]))
    throw Object.assign(Error('Part of what this would write looks like a secret, which an approval card cannot show, so the owner was not asked and nothing was written. The owner can make this change themselves.'), { code: 'CARD_HIDDEN' });
  return shown;
}

/**
 * A card as it leaves this computer. The owner's yes is for what the card shows, so nothing that decides
 * what will happen is ever hidden or cut: the command lines, the folder they run in and the path of a write
 * are sent exactly as they will be used (they come from the request Studio already holds and from this
 * computer's own settings), and a diff keeps every added line (see cardDiff). Only the details of a command
 * card, which describe and do not decide, are redacted and may be shortened. A card that does not fit in
 * one result is refused. The fingerprint is taken of the plan itself, before any of this.
 */
function deliverCard(redact, card, limit = HARNESS_RESULT_BYTES) {
  const out = { ...card };
  if (out.kind === 'write') out.diff = cardDiff(redact, String(out.diff));
  else if (typeof out.details === 'string') out.details = redact(out.details);
  const fits = () => Buffer.byteLength(JSON.stringify(out)) <= limit;
  if (fits()) return out;
  if (out.kind !== 'write' && typeof out.details === 'string' && out.details) {
    out.truncated = true;
    out.note = 'Only the details shown here were shortened to fit one result. The commands are complete.';
    shortenText(out, 'details', '\n...[shortened]', fits);
  }
  if (!fits()) throw Object.assign(Error(out.kind === 'write'
    ? 'This change is too long to show in full on an approval card, so the owner was not asked and nothing was written. Make it in smaller steps.'
    : 'This is too long to show in full on an approval card, so the owner was not asked and nothing was run. Shorten the command or the message, or put the work in a script and run that.'), { code: 'CARD_TOO_LONG' });
  return out;
}

/**
 * approval_preview: the card Studio shows the owner before one of the five operations runs.
 * It only looks. Nothing is written, staged, committed or pushed, no ssh connection is made and no
 * checkpoint is taken. Whatever the operation itself would refuse before acting is refused here in
 * the same words, so the owner is never asked about something that would then not run.
 * It needs the permission the operation needs: Commands for the three commands, Files for the two writes.
 */
async function harnessApprovalPreview(config, args, signal, deps = {}) {
  const operation = args?.operation, inner = args?.args === undefined ? {} : args.args;
  if (!APPROVAL_OPERATIONS.includes(operation) || !inner || typeof inner !== 'object' || Array.isArray(inner))
    throw Error('approval_preview needs "operation" (one of ' + APPROVAL_OPERATIONS.join(', ') + ') and the "args" that operation would get.');
  if (operation === 'ssh_exec') return deliverCard(harnessRedactor(deps), harnessSshPlan(config, inner, deps).card);
  if (operation === 'git_commit' || operation === 'git_push') return harnessExecTool(config, operation, inner, signal, deps, { cardOnly: true });
  return harnessWriteCard(config, operation, inner, signal, deps);
}

// Studio accepts PNG and JPEG attachments of up to 2,097,152 base64 characters.
const HARNESS_IMAGE_BYTES = 1500000;
/** Send an image from a work folder to Studio as an attachment the model can inspect. */
async function harnessImage(config, args) {
  if (!config.capabilities.includes('files')) throw Error('File access is not enabled for this computer.');
  if (typeof args.path !== 'string' || !args.path) throw Error('Provide the path of the image.');
  const filename = await scoped(config, args.path);
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw Error('Choose an image file.');
  if (stat.size > HARNESS_IMAGE_BYTES) throw Error('This image is ' + stat.size + ' bytes; the limit is ' + HARNESS_IMAGE_BYTES + '. Resize it first, for example with sips or convert.');
  const bytes = await fs.readFile(filename), mime = harnessFs.sniffImageType(bytes);
  if (!['image/png', 'image/jpeg'].includes(mime)) throw Error(mime ? 'Only PNG and JPEG images can be attached. Convert this ' + mime + ' file first.' : 'This file is not a PNG or JPEG image.');
  return { result: { path: filename, media_type: mime, bytes: bytes.length, image: 'Attached' }, artifacts: [{ name: path.basename(filename).slice(0, 160), mime, base64: bytes.toString('base64') }] };
}

/** Web search and page reads made from this computer with the owner's own settings in ~/.studio. */
async function harnessWebTool(config, operation, args, signal, deps = {}) {
  if (!config.capabilities.includes('shell')) throw Error('Commands are not enabled for this computer.');
  let loaded;
  try { loaded = harnessSettings(deps); }
  catch (error) { throw Error('The Studio settings in ~/.studio could not be read: ' + String(error.message || error).slice(0, 300)); }
  const tool = harnessWeb.tools({ config: loaded.settings, deps: { env: loaded.env, homeDir: loaded.homeDir, fetchImpl: deps.fetchImpl, lookupImpl: deps.lookupImpl, webTimeoutMs: deps.webTimeoutMs } }).find(item => item.name === operation);
  const redact = harnessRedactor(deps);
  try {
    const result = await tool.run(args, { signal, toolCallId: 'companion', emit() {} });
    if (signal?.aborted) throw Error('Task cancelled.');
    return fitHarnessResult(redact.deep(result));
  } catch (error) {
    if (signal?.aborted || error.code === 'ABORTED') throw Error('Task cancelled.');
    throw Error(redact(String(error.message || error)).slice(0, 2000));
  }
}

// MCP servers the owner set up for the Studio CLI under "mcpServers" in ~/.studio/config.json.
// Each one is started on first use and kept while the worker runs, on its own: a server that stopped
// is started again on the next call, one whose settings changed is replaced, and one that cannot start
// is tried again later (after a minute, then less and less often) without disturbing the others.
const HARNESS_MCP_CONNECT_MS = 30000, HARNESS_MCP_RETRY_MS = 60000, HARNESS_MCP_RETRY_MAX_MS = 1800000;
const harnessMcpServers = new Map();   // server name -> { key, client, connecting, started, settled, failed }
const harnessMcpFailures = new Map();  // server key -> starts that failed in a row
async function stopHarnessMcp(name) {
  const entry = harnessMcpServers.get(name);
  harnessMcpServers.delete(name);
  if (entry) await entry.client.close().catch(() => {});
}
async function closeHarnessMcp() {
  harnessMcpFailures.clear();
  await Promise.all([...harnessMcpServers.keys()].map(stopHarnessMcp));
}
/** Every configured server as [name, entry], after starting the ones that are not running. */
async function harnessMcpEntries(signal, deps = {}) {
  let loaded;
  try { loaded = harnessSettings(deps); }
  catch (error) { throw Error('The Studio settings in ~/.studio could not be read: ' + String(error.message || error).slice(0, 300)); }
  const servers = loaded.settings.mcpServers && typeof loaded.settings.mcpServers === 'object' ? loaded.settings.mcpServers : {};
  const clock = deps.now || Date.now, retryMs = deps.mcpRetryMs ?? HARNESS_MCP_RETRY_MS, connectMs = deps.mcpConnectMs ?? HARNESS_MCP_CONNECT_MS;
  const keyOf = name => loaded.homeDir + '\n' + name + '\n' + JSON.stringify(servers[name]);
  for (const [name, entry] of [...harnessMcpServers]) {
    const changed = !Object.hasOwn(servers, name) || entry.key !== keyOf(name);
    // Not on every call: a server may be broken for good, and each try costs the job that makes it some time.
    const pause = Math.min(retryMs * 2 ** Math.max(0, (harnessMcpFailures.get(entry.key) || 1) - 1), HARNESS_MCP_RETRY_MAX_MS);
    if (changed || (entry.failed && clock() - entry.settled >= pause)) await stopHarnessMcp(name);
  }
  if (!Object.keys(servers).length) throw Error('No MCP servers are set up on this computer. The owner can add them under "mcpServers" in ~/.studio/config.json.');
  for (const name of Object.keys(servers).sort()) {
    if (harnessMcpServers.has(name)) continue;
    const key = keyOf(name);
    const client = harnessMcp.createMcpClient({ servers: { [name]: servers[name] }, env: loaded.env, spawnImpl: deps.spawnImpl, fetchImpl: deps.fetchImpl, timeoutMs: HARNESS_EXEC_TIMEOUT_MS });
    const entry = { key, client, started: clock(), settled: null, failed: null, connecting: null };
    entry.connecting = client.connect().then(outcome => outcome.failed[0]?.error || null, error => String(error?.message || error)).then(failure => {
      entry.failed = failure; entry.settled = clock();
      // Stopped while it was starting (removed, changed, or the worker is closing): that is not a failed start.
      if (harnessMcpServers.get(name) !== entry) return;
      if (failure) harnessMcpFailures.set(key, (harnessMcpFailures.get(key) || 0) + 1); else harnessMcpFailures.delete(key);
    });
    harnessMcpServers.set(name, entry);
  }
  // A server can take a while to start. A job waits for the ones that began a moment ago, never long
  // enough to run into its own limit, and the start goes on after it; Stop is answered at once.
  // Each server has its own limit, counted from its own start: one that used its time up is not waited for again.
  const waited = [...harnessMcpServers.values()].filter(entry => entry.settled === null)
    .map(entry => ({ entry, left: entry.started + connectMs - clock() })).filter(row => row.left > 0);
  if (waited.length) {
    const timers = []; let onAbort;
    const outcome = await Promise.race([
      Promise.all(waited.map(row => Promise.race([row.entry.connecting, new Promise(resolve => { timers.push(setTimeout(resolve, row.left)); })]))).then(() => 'ready'),
      new Promise(resolve => { onAbort = () => resolve('stopped'); if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true }); }),
    ]).finally(() => { timers.forEach(clearTimeout); signal?.removeEventListener('abort', onAbort); });
    if (outcome === 'stopped') throw Error('Task cancelled.');
  }
  return [...harnessMcpServers.entries()].sort(([first], [second]) => first.localeCompare(second));
}
async function harnessMcpTool(config, operation, args, signal, deps = {}) {
  if (!config.capabilities.includes('shell')) throw Error('Commands are not enabled for this computer.');
  const redact = harnessRedactor(deps);
  let used = null;
  try {
    const entries = await harnessMcpEntries(signal, deps);
    if (signal?.aborted) throw Error('Task cancelled.');
    const tools = [], names = new Set(), prefixes = new Set(), unavailable = [];
    for (const [name, entry] of entries) {
      // A tool is named after its server. Two servers whose names read the same would share tool names, and
      // which of them answered would depend on which was running. The later one in order is left out, in
      // whatever state either is, so a tool name always reaches the same server.
      const prefix = harnessMcp.toolPrefix(name);
      if (prefixes.has(prefix)) { unavailable.push({ name, error: 'Its tool names (' + prefix + '...) are the same as another server\'s. Rename one of the two servers in ~/.studio/config.json.' }); continue; }
      prefixes.add(prefix);
      if (entry.settled === null) unavailable.push({ name, error: 'Still starting. Try again in a moment.' });
      else if (entry.failed) unavailable.push({ name, error: String(entry.failed).slice(0, 300) });
      else {
        // Tool names carry the server's name; two servers can only clash when their names read the same.
        const own = entry.client.tools(), taken = own.find(tool => names.has(tool.name));
        if (taken) unavailable.push({ name, error: 'Its tool names (' + taken.name + ') are the same as another server\'s. Rename one of the two servers in ~/.studio/config.json.' });
        else for (const tool of own) { names.add(tool.name); tools.push({ server: name, tool }); }
      }
    }
    if (operation === 'mcp_tools') {
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const matching = tools.map(row => row.tool).filter(tool => !query || (tool.name + ' ' + (tool.description || '')).toLowerCase().includes(query));
      const offset = Math.max(0, Math.min(Number(args.offset) || 0, matching.length)), page = [];
      let size = 0;
      for (const tool of matching.slice(offset, offset + 20)) {
        const row = { name: tool.name, description: String(tool.description || '').slice(0, 600), input_schema: tool.input_schema };
        size += Buffer.byteLength(JSON.stringify(row));
        if (page.length && size > HARNESS_RESULT_BYTES - 4000) break;
        page.push(Buffer.byteLength(JSON.stringify(row)) > HARNESS_RESULT_BYTES - 4000 ? { name: row.name, description: row.description, note: 'The input schema is too large to list.' } : row);
      }
      // The page leaves 4,000 bytes free; the servers that are not available must fit in there, or the
      // result would be cut afterwards and next_offset would skip the tools that were dropped.
      const listed = [];
      let spent = 0;
      for (const row of unavailable) {
        const item = { name: String(row.name).slice(0, 80), error: row.error };
        spent += Buffer.byteLength(JSON.stringify(item)) + 1;
        if (spent > 3000) break;
        listed.push(item);
      }
      return fitHarnessResult(redact.deep({ tools: page, total: matching.length, next_offset: offset + page.length < matching.length ? offset + page.length : null,
        ...(unavailable.length ? { unavailable_servers: listed, ...(listed.length < unavailable.length ? { unavailable_more: unavailable.length - listed.length } : {}) } : {}) }));
    }
    const found = tools.find(row => row.tool.name === args.tool);
    if (!found) throw Error('There is no MCP tool named ' + JSON.stringify(String(args.tool).slice(0, 200)) + ' on this computer. List them with mcp_tools.' +
      (unavailable.length ? ' Not available right now: ' + unavailable.map(row => row.name + ' (' + row.error + ')').join('; ').slice(0, 600) : ''));
    used = found.server;
    const result = await found.tool.run(args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments) ? args.arguments : {}, { signal, toolCallId: 'companion', emit() {} });
    if (signal?.aborted) throw Error('Task cancelled.');
    return fitHarnessResult(redact.deep(result));
  } catch (error) {
    // A server that stopped cannot answer again: it is started afresh on the next call.
    const stopped = Boolean(used) && ['MCP_CLOSED', 'MCP_SPAWN'].includes(error.code);
    if (stopped) await stopHarnessMcp(used);
    if (signal?.aborted || error.code === 'ABORTED') throw Error('Task cancelled.');
    throw Error(redact(String(error.message || error)).slice(0, 2000) + (stopped ? ' It will be started again on the next call.' : ''));
  }
}

// Reads that may share one round trip. Nothing here changes a file or runs an arbitrary command.
const HARNESS_BATCH_OPERATIONS = new Set(['read_lines', 'grep_files', 'glob_files', 'list_files', 'git_status', 'git_diff', 'checkpoint_list']);
/** Run up to eight reads at once and return every outcome; one failure does not fail the others. */
async function harnessBatch(config, args, signal, hostedApproval, deps = {}) {
  const list = args.operations;
  if (!Array.isArray(list) || list.length < 1 || list.length > 8) throw Error('Provide operations as a list of 1 to 8 {operation,args} reads.');
  for (const item of list) {
    if (!item || typeof item !== 'object' || !HARNESS_BATCH_OPERATIONS.has(item.operation) || (item.args !== undefined && (!item.args || typeof item.args !== 'object' || Array.isArray(item.args))))
      throw Error('code_batch accepts only these reads: ' + [...HARNESS_BATCH_OPERATIONS].join(', ') + '.');
  }
  const each = Math.floor((HARNESS_RESULT_BYTES - 400) / list.length) - 120;
  const results = await Promise.all(list.map(async item => {
    try { return { operation: item.operation, ok: true, result: fitHarnessResult((await execute(config, item.operation, item.args || {}, signal, hostedApproval, deps)).result, each) }; }
    catch (error) { return { operation: item.operation, ok: false, error: String(error.message || error).slice(0, 600) }; }
  }));
  if (signal?.aborted) throw Error('Task cancelled.');
  return { results };
}

async function execute(config, operation, args, signal, hostedApproval, deps) {
  if (signal?.aborted) throw Error('Task cancelled.');
  if (suite.OPERATIONS.includes(operation)) {
    if (!config.capabilities.includes('suite')) throw Error('PureStudio Suite capability is not enabled for this Companion.');
    return {result:await suite.execute(operation,args,{
      signal, authorization:await suiteAuthorization(), hostedApproval, networkConsent:async()=>{
        const grant=await fs.readFile(SUITE_VPN,'utf8').then(JSON.parse).catch(()=>null);
        return grant?.device===config.device_id && Number.isSafeInteger(grant.until) && grant.until>Date.now() && grant.until<Date.now()+15*60*1000+1000;
      },
      prepareApproval:async plan=>prepareSuiteApproval(config,plan),
      consumeApproval:async (id,plan)=>consumeSuiteApproval(config,id,plan),
      trackAudit:async id=>writePrivate(path.join(SUITE_AUDITS,String(id)+'.json'),{device:config.device_id,id,at:new Date().toISOString()}),
      ownsAudit:async id=>{const row=await fs.readFile(path.join(SUITE_AUDITS,String(id)+'.json'),'utf8').then(JSON.parse).catch(()=>null);return row?.device===config.device_id&&row.id===id;}
    })};
  }
  if (operation === 'run_command') return { result: await shell(config, args, signal) };
  if (operation.startsWith('browser_')) {
    let page = await browser(config);
    const target=['browser_click','browser_fill','browser_upload','browser_download'].includes(operation)?await targetFor(page,args.selector):null;
    if (operation === 'browser_tabs') return { result: { tabs: await Promise.all(browserContext.pages().slice(0,20).map(async (item,index) => ({ index, url:item.url(), title:await item.title(), selected:item === selectedPage }))) } };
    if (operation === 'browser_select') { const pages=browserContext.pages(); if (!Number.isInteger(args.index)||args.index<0||args.index>=Math.min(20,pages.length)) throw Error('Choose a tab index from browser_tabs.'); selectedPage=pages[args.index]; page=selectedPage; await page.bringToFront(); }
    if (operation === 'browser_back') await page.goBack({ waitUntil:'domcontentloaded',timeout:45000 });
    if (operation === 'browser_scroll') { const pixels=Math.max(1,Math.min(2000,Number(args.pixels)||600)); if (!['up','down'].includes(args.direction)) throw Error('Choose up or down.'); await page.mouse.wheel(0,args.direction==='up'?-pixels:pixels); }
    if (operation === 'browser_open') { const url = new URL(args.url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('Use an HTTP or HTTPS page.'); await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 45000 }); }
    if (operation === 'browser_upload' || operation === 'browser_download') {
      if (!config.capabilities.includes('files')) throw Error('File access is required for browser uploads and downloads.');
      const filename=await scoped(config,args.path,{create:operation==='browser_download'});
      if (operation === 'browser_upload') { const stat=await fs.stat(filename); if (!stat.isFile()||stat.size>20971520) throw Error('Choose a file up to 20 MB.'); await target.setInputFiles(filename); }
      else {
        try { await fs.access(filename); throw Error('Choose a new download filename; existing files will not be replaced.'); } catch (error) { if (error.code!=='ENOENT') throw error; }
        const [download]=await Promise.all([page.waitForEvent('download',{timeout:45000}),target.click()]);
        const temporary=filename+'.studio-'+randomUUID();
        try { await download.saveAs(temporary); const stat=await fs.stat(temporary); if (stat.size>20971520) throw Error('Downloads are limited to 20 MB.'); await fs.link(temporary,filename); return {result:{path:filename,size:stat.size,downloaded:true,url:download.url()}}; }
        finally { await fs.rm(temporary,{force:true}); await download.delete().catch(()=>{}); }
      }
    }
    if (operation === 'browser_click') await target.click();
    if (operation === 'browser_fill') await target.fill(String(args.text || ''));
    if (operation === 'browser_key') await page.keyboard.press(String(args.key));
    if (operation === 'browser_screenshot') { const bytes = await page.screenshot({ type: 'jpeg', quality: 65, fullPage: false }); return { result: { url: page.url(), title: await page.title(), screenshot: 'Attached' }, artifacts: [{ name: 'browser-screenshot.jpg', mime: 'image/jpeg', base64: bytes.toString('base64') }] }; }
    return { result: await snapshot(page) };
  }
  if (operation === 'approval_preview') return { result: await harnessApprovalPreview(config, args, signal, deps) };
  if (operation === 'ssh_exec') { const result = await harnessSsh(config, args, signal, deps); return { result: fitHarnessResult(harnessRedactor(deps).deep(result)) }; }
  if (Object.hasOwn(HARNESS_FILE_TOOLS, operation)) return { result: await harnessFiles(config, operation, args, signal, deps) };
  if (Object.hasOwn(HARNESS_EXEC_TOOLS, operation)) return { result: await harnessExecTool(config, operation, args, signal, deps) };
  if (operation === 'read_image') return harnessImage(config, args);
  if (operation === 'code_batch') return { result: await harnessBatch(config, args, signal, hostedApproval, deps) };
  if (operation === 'web_fetch' || operation === 'web_search') return { result: await harnessWebTool(config, operation, args, signal, deps) };
  if (operation === 'mcp_tools' || operation === 'mcp_call') return { result: await harnessMcpTool(config, operation, args, signal, deps) };
  if (!config.capabilities.includes('files')) throw Error('File access is not enabled for this computer.');
  // write_file resolves its own path: it is the one operation here that the owner can approve for a file outside the work folders.
  if (operation === 'write_file') return { result: await harnessWriteFile(config, args, signal, deps) };
  const filename = await scoped(config, args.path || '.');
  if (operation === 'list_files') { const entries = await fs.readdir(filename, { withFileTypes: true }); return { result: { path: filename, entries: entries.slice(0, 300).map(e => ({ name: e.name, type: e.isDirectory() ? 'directory' : e.isSymbolicLink() ? 'symlink' : 'file' })), truncated: entries.length > 300 } }; }
  if (operation === 'read_file') {
    const stat = await fs.stat(filename); if (!stat.isFile() || stat.size > 20971520) throw Error('Choose a file up to 20 MB.');
    const bytes = await fs.readFile(filename), offset = Math.max(0, Math.min(Number(args.offset) || 0, bytes.length));
    if (bytes.subarray(0, 8192).includes(0)) throw Error('This file is binary. Use a command to inspect or convert it.');
    return { result: { path: filename, content: bytes.subarray(offset, offset + 28000).toString('utf8'), offset, next_offset: offset + 28000 < bytes.length ? offset + 28000 : null, size: bytes.length, sha256: hash(bytes) } };
  }
  throw Error('Unsupported computer operation.');
}
async function prepareSuiteApproval(config,plan){
 const id=randomUUID(),expires_at=new Date(Date.now()+10*60*1000).toISOString();
 await writePrivate(path.join(SUITE_APPROVALS,id+'.json'),{device:config.device_id,id,expires_at,fingerprint:plan.fingerprint,operation:plan.entry.name,description:plan.entry.desc,payload:plan.canonical});
 return {id,expires_at};
}
async function consumeSuiteApproval(config,id,plan){
 if(!/^[a-f0-9-]{36}$/.test(id))return false;
 const file=path.join(SUITE_APPROVALS,id+'.json');
 const row=await fs.readFile(file,'utf8').then(JSON.parse).catch(()=>null);
 if(!row||row.device!==config.device_id||row.fingerprint!==plan.fingerprint||row.operation!==plan.entry.name||!row.approved_at||Date.parse(row.expires_at)<=Date.now())return false;
 try{await fs.rename(file,file+'.used');}catch{return false;}
 await writePrivate(file+'.used',{device:row.device,id,fingerprint:row.fingerprint,consumed_at:new Date().toISOString()});
 return true;
}
async function confirmSuiteApproval(config,id){
 if(!process.stdin.isTTY||!process.stdout.isTTY||!(/^[a-f0-9-]{36}$/.test(id||'')))throw Error('Run suite-approve APPROVAL_ID directly in your Mac Terminal.');
 const file=path.join(SUITE_APPROVALS,id+'.json'),row=await fs.readFile(file,'utf8').then(JSON.parse).catch(()=>null);
 if(!row||row.device!==config.device_id||Date.parse(row.expires_at)<=Date.now()||row.approved_at)throw Error('The local Suite request is missing, expired or already approved.');
 console.log('Review the exact request. No action has run. '+row.description+'\n'+JSON.stringify(row.payload,null,2));
 const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
 let response;try{response=await rl.question('Type APPROVE '+id+' to authorize this one exact operation: ');}finally{rl.close();}
 if(response!=='APPROVE '+id)throw Error('No action approved.');
 await writePrivate(file,{...row,approved_at:new Date().toISOString()});
 console.log('One exact Suite action approved. Return to Admin Studio to continue the saved task.');
}
async function pair(opts) {
  if (!opts.site || !opts.code || !opts.root) throw Error('Provide --site, --code, and --root.');
  const roots = await Promise.all(String(opts.root).split(path.delimiter).map(p => fs.realpath(path.resolve(p))));
  for (const root of roots) if (!(await fs.stat(root)).isDirectory()) throw Error('Each work folder must be a directory.');
  const config = { site: siteUrl(opts.site), roots, capabilities: ['files', ...(opts.shell ? ['shell'] : []), ...(opts.browser ? ['browser'] : []), ...(opts.suite ? ['suite'] : [])] };
  const result = await api(config, 'device_exchange', { pairing_code: opts.code, roots, capabilities: config.capabilities, platform: process.platform + ' ' + os.release() });
  // ssh-disable is the owner's standing choice for this computer; pairing again must not undo it.
  const previous = await fs.readFile(CONFIG, 'utf8').then(JSON.parse).catch(() => null);
  await writePrivate(CONFIG, { ...config, capabilities: result.device.capabilities, device_token: result.device_token, device_id: result.device.id, name: result.device.name, ...(previous?.ssh === false ? { ssh: false } : {}) });
  process.stdout.write('Paired ' + result.device.name + '. Start it with: node companion.cjs start\n');
}
async function runJob(config, job) {
  const filename = path.join(STATE, 'journal', hash(job.id) + '.json');
  let journal; try { journal = JSON.parse(await fs.readFile(filename, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (journal?.finished) { await api(config, 'device_result', journal.payload); return; }
  if (journal?.started) {
    await api(config, 'device_result', { job_id: job.id, claim_token: job.claim_token, status: 'failed', result: { error: 'The companion restarted during this command. Its effect is uncertain; inspect the computer before trying again.' } }); return;
  }
  await writePrivate(filename, { started: true, job_id: job.id, at: new Date().toISOString() });
  const controller = new AbortController(); activeAbort=controller; let busy = false;
  const heartbeat = setInterval(async () => {
    if (busy) return; busy = true;
    try { const status = await api(config, 'device_poll', { busy_job_id: job.id, harness_protocol: HARNESS_PROTOCOL, approval_protocol: APPROVAL_PROTOCOL, ...(config.capabilities.includes('suite')?{suite_protocol:2}:{}) }, 20000); if (status.cancel_job_id === job.id) controller.abort(); }
    catch (error) { if ([401, 403].includes(error.status)) controller.abort(); }
    finally { busy = false; }
  }, 10000);
  const timer = setTimeout(() => controller.abort(), 95000);
  let payload;
  try { const result = await execute(config, job.operation, job.args || {}, controller.signal,job.suite_approval,{checkpointDir:path.join(STATE,'checkpoints'),checkpointScope:job.thread_id||job.run_id,approval:job.approval}); payload = { job_id: job.id, claim_token: job.claim_token, status: 'completed', ...result }; }
  catch (error) { payload = { job_id: job.id, claim_token: job.claim_token, status: 'failed', result: { error: String(error.message || 'Command failed.').slice(0, 2000), cancelled: controller.signal.aborted } }; }
  finally { clearInterval(heartbeat); clearTimeout(timer); activeAbort=undefined; }
  await writePrivate(filename, { started: true, finished: true, payload });
  // Results can safely be delivered again; execution is never retried here.
  for (let attempt = 0; attempt < 6; attempt++) {
    try { await api(config, 'device_result', payload); await fs.unlink(filename); return; }
    catch (error) { if ([401, 403].includes(error.status) || attempt === 5) throw error; await delay(Math.min(1000 * 2 ** attempt, 16000)); }
  }
}
async function start() {
  await acquireLock();try {return await startWorker();}finally{await releaseLock();}
}
const PHONE = path.join(STATE,'phone.json');
async function phoneRuntime(fetchImpl=fetch, dir=__dirname) {
  const window = { crypto:require('node:crypto').webcrypto, fetch:fetchImpl };
  const context = require('node:vm').createContext({window,TextEncoder,TextDecoder,DOMException,
    AbortController,AbortSignal,URL,atob,btoa,setTimeout,clearTimeout,queueMicrotask,performance});
  for (const filename of ['admin-studio-local-models.js','admin-studio-ollama.js','admin-studio-local-work.js','admin-studio-mac-link.js']) {
    const source = await fs.readFile(path.join(dir,filename),'utf8');
    require('node:vm').runInContext(source,context,{filename});
  }
  return window;
}
async function phoneSettings(config) {
  const saved = await fs.readFile(PHONE,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
  if (!saved) return;
  const data = JSON.parse(saved);
  if (data.device === config.device_id && /^[a-f0-9]{32}$/.test(data.code)) return data.code;
}
async function setupPhone(enable) {
  if (process.platform !== 'darwin') throw Error('Run this on your Mac.');
  const config = JSON.parse(await fs.readFile(CONFIG,'utf8'));
  let code;
  if (enable) {
    if (!config.device_id || !config.capabilities.includes('shell')) throw Error('Pair your Mac with command access first.');
    await phoneRuntime();
    await api({...config,site:siteUrl(config.site)},'device_mac',{action:'mac_take',slot:require('node:crypto').randomBytes(32).toString('hex')},12000);
    code = await phoneSettings(config) || require('node:crypto').randomBytes(16).toString('hex');
    await writePrivate(PHONE,{device:config.device_id,code});
  } else await fs.rm(PHONE,{force:true});
  await uninstallService();
  await installService();
  if (enable) console.log('Private iPhone pairing code (keep secret): '+code);
}
async function startPhone(config) {
  if (process.platform !== 'darwin' || !config.capabilities.includes('shell')) return;
  const resumeCode = await phoneSettings(config);
  if (!resumeCode) return;
  const runtime = await phoneRuntime();
  return runtime.PureStudioMacLink.host({service:runtime.PureStudioOllama,models:runtime.PureStudioLocalModels,
    resumeCode,background:true,api:(action,body,{signal})=>api(config,'device_mac',{action,...body},12000,signal),
    onStatus:(_,closed)=>{if(closed)console.error('Phone link stopped. Check pairing and restart the companion.');}});
}
async function startWorker() {
  const config = JSON.parse(await fs.readFile(CONFIG, 'utf8')); config.site = siteUrl(config.site);
  config.roots = await Promise.all(config.roots.map(root => fs.realpath(root)));
  process.stdout.write('PURE Studio companion online: ' + config.name + '\nFolders: ' + config.roots.join(', ') + '\nCapabilities: ' + config.capabilities.join(', ') +
    (config.capabilities.includes('shell') ? '\nStudio server tool (ssh_exec): ' + (config.ssh === false ? 'off' : 'on. Turn it off with: node companion.cjs ssh-disable') : '') + '\nPress Ctrl+C to stop access.\n');
  const phone = await startPhone(config);
  try {
  let stopped = false;
  process.once('SIGINT', () => { stopped = true; phone?.close(); activeAbort?.abort(); browserContext?.close().catch(() => {}); closeHarnessMcp(); });
  process.once('SIGTERM', () => { stopped = true; phone?.close(); activeAbort?.abort(); browserContext?.close().catch(() => {}); closeHarnessMcp(); });
  await clearStaleCheckpoints();
  // Deliver completed results from a prior network outage without re-executing.
  await fs.mkdir(path.join(STATE, 'journal'), { recursive: true, mode: 0o700 });
  for (const name of await fs.readdir(path.join(STATE, 'journal'))) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const file = path.join(STATE, 'journal', name), record = JSON.parse(await fs.readFile(file, 'utf8'));
    if (record.finished) { try { await api(config, 'device_result', record.payload); await fs.unlink(file); } catch {} }
  }
  while (!stopped) {
    try { const response = await api(config, 'device_poll', { harness_protocol: HARNESS_PROTOCOL, approval_protocol: APPROVAL_PROTOCOL, ...(config.capabilities.includes('suite')?{suite_protocol:2}:{}) }, 25000); if (response.job) await runJob(config, response.job); else await delay(response.poll_interval_ms || 4000); }
    catch (error) { if ([401, 403].includes(error.status)) {process.stderr.write('This computer was disconnected. Pair it again from Studio.\n');await browserContext?.close().catch(()=>{});return;} process.stderr.write('Connection interrupted; reconnecting.\n'); await delay(8000); }
  }
  // MCP servers are child processes: left running they would keep this process alive after it was disconnected.
  } finally { phone?.close(); await closeHarnessMcp(); await removeOwnCheckpoints(); }
}
function desktopSelection(ids) {
  if (!ids.length) return ['*'];
  if (ids.some(id=>!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(id)))
    throw Error('Use setup-desktop without arguments for desktop access, or specify valid bundle identifiers.');
  return [...new Set(ids)];
}
async function setupDesktop(ids) {
  const selected = desktopSelection(ids);
  if (process.platform !== 'darwin') throw Error('Desktop setup requires macOS.');
  await fs.mkdir(STATE,{recursive:true,mode:0o700});
  const file = path.join(STATE,'pure-desktop'), tmp=file+'.'+randomUUID();
  const build = spawnSync('/usr/bin/xcrun',['swiftc','-O',path.join(__dirname,'pure-desktop.swift'),'-o',tmp],{stdio:'inherit'});
  if (build.status !== 0) { await fs.rm(tmp,{force:true}); throw Error('Install Xcode Command Line Tools and retry desktop setup.'); }
  await fs.chmod(tmp,0o700);
  await fs.rename(tmp,file);
  await writePrivate(path.join(STATE,'desktop-apps.json'),selected);
  if (spawnSync(file,['authorize'],{stdio:'inherit'}).status !== 0) throw Error('Review desktop permissions in System Settings.');
}
// ssh_exec comes with the Commands permission: a model that has it can already run `ssh` with the same
// key through run_command, so a second switch would add a step without adding a barrier. ssh-disable
// turns the server tool off on this computer and ssh-enable turns it back on, asked in a terminal.
// Only withholding the Commands permission (or the key) is a barrier.
async function enableSsh() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Enable SSH directly in your Terminal, not through a model.');
  const config=JSON.parse(await fs.readFile(CONFIG,'utf8'));
  if(!config.capabilities.includes('shell'))throw Error('Pair this computer with command access first.');
  const {settings}=harnessSettings();
  const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
  let answer;try{answer=await rl.question('Studio will be able to run any command on '+settings.ssh.host+' with the SSH key on this computer.\nThis turns the server tool back on after ssh-disable. It is not a security barrier: a model that may run commands on this computer can already use the same key without it.\nType ENABLE: ');}finally{rl.close();}
  if(answer!=='ENABLE')throw Error('SSH was not enabled.');
  await writePrivate(CONFIG,{...config,ssh:true});
  console.log('SSH to the server is enabled on this computer. Restart the Companion. Turn it off with: node companion.cjs ssh-disable');
}
async function main() {
  const opts = options(process.argv.slice(2)), command = opts._[0];
  if (command === 'enable-phone' || command === 'disable-phone') return setupPhone(command === 'enable-phone');
  if (command === 'setup-desktop') return setupDesktop(opts._.slice(1));
  if (command === 'suite-approve') {const config=JSON.parse(await fs.readFile(CONFIG,'utf8'));return confirmSuiteApproval(config,opts._[1]);}
  if (command === 'suite-enable') {
    const config=JSON.parse(await fs.readFile(CONFIG,'utf8'));
    config.site=siteUrl(config.site);
    const status=await api(config,'device_suite_status',{});
    if(!status.granted)throw Error('Allow Suite access on this existing Mac in Admin Studio first.');
    config.capabilities=[...new Set([...config.capabilities,'suite'])];
    await writePrivate(CONFIG,config);
    console.log('Suite capability enabled. Existing pairing and device token preserved. Restart the Companion.');return;
  }
  if (command === 'suite-vpn') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Confirm VPN directly in your Mac Terminal, not through a model.');
    const config=JSON.parse(await fs.readFile(CONFIG,'utf8'));
    if(!config.capabilities.includes('suite'))throw Error('Pair with Suite capability first.');
    const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
    let answer;try{answer=await rl.question('Confirm Proton VPN is connected and approve requested public PURE audits for 15 minutes. Type CONFIRM: ');}finally{rl.close();}
    if(answer!=='CONFIRM')throw Error('No VPN approval was saved.');
    await writePrivate(SUITE_VPN,{device:config.device_id,until:Date.now()+15*60*1000});
    console.log('PureStudio public audit permission expires in 15 minutes.');return;
  }
  if (command === 'suite-vpn-revoke') {await fs.rm(SUITE_VPN,{force:true});console.log('PureStudio public audit approval revoked.');return;}
  if (command === 'ssh-enable') return enableSsh();
  if (command === 'ssh-disable') {
    const config=JSON.parse(await fs.readFile(CONFIG,'utf8'));
    config.ssh=false;
    await writePrivate(CONFIG,config);
    console.log('SSH to the server is disabled on this computer. Restart the Companion.');return;
  }
  if (command === 'pair') return pair(opts);
  if (command === 'start') return start();
  if (command === 'install-service') return installService();
  if (command === 'uninstall-service') return uninstallService();
  if (command === 'status') { const c = JSON.parse(await fs.readFile(CONFIG, 'utf8')); process.stdout.write(JSON.stringify({ site: c.site, name: c.name, roots: c.roots, capabilities: c.capabilities, ssh: c.capabilities.includes('shell') && c.ssh !== false }, null, 2) + '\n'); return; }
  if (command === 'forget') { await fs.rm(CONFIG, { force: true }); await fs.rm(path.join(STATE, 'checkpoints'), { recursive: true, force: true }); process.stdout.write('Local pairing removed. Also disconnect this computer in Studio.\n'); return; }
  process.stdout.write('PURE Studio companion\n\nPair: node companion.cjs pair --site https://www.moleculedept.com --code CODE --root /your/work/folder [--shell] [--browser] [--suite]\nSuite audit consent: node companion.cjs suite-vpn\nDesktop: node companion.cjs setup-desktop (all Mac apps)\nServer SSH: node companion.cjs ssh-disable (turn the Studio server tool off) | ssh-enable\nRun:  node companion.cjs start\nInfo: node companion.cjs status\n\nShell access executes commands with your operating-system user permissions.\nBrowser access uses a separate persistent profile; sign into services in that window.\nCode tools (edit_file, grep_files, glob_files, read_lines, read_image, checkpoints, code_batch) need file access and stay inside the work folders.\nGit, test and lint tools, web search, local MCP servers and ssh_exec (the Studio server) come with --shell. Turn the server tool off with ssh-disable.\nSSH runs commands on the server set by STUDIO_SSH_HOST with the key in VPS_SSH_KEY (default ~/.ssh/studio).\n');
}
if (require.main === module && isMainThread) main().catch(error => { process.stderr.write(String(error.message || error) + '\n'); process.exitCode = 1; });
module.exports = { HARNESS_PROTOCOL, APPROVAL_PROTOCOL, HARNESS_RESULT_BYTES, fitHarnessResult, clearStaleCheckpoints, removeOwnCheckpoints, closeHarnessMcp, phoneRuntime, desktopSelection, options, siteUrl, scoped, within, execute, shell, runJob, snapshot, targetFor, makeServicePlist };
