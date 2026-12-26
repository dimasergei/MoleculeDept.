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
const HARNESS_PROTOCOL = 1;
// Companion operation -> the harness file tool that implements it.
const HARNESS_FILE_TOOLS = { edit_file: 'edit_file', grep_files: 'grep', glob_files: 'glob', read_lines: 'read_file' };
// Studio rejects a result over 48,000 BYTES of JSON, and a rejected result can never be delivered.
// Every harness result is cut to this many serialised bytes (not characters) before it is sent.
const HARNESS_RESULT_BYTES = 40000;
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

async function harnessSsh(config, args, signal, deps = {}) {
  if (!config.capabilities.includes('shell')) throw Error('Commands are not enabled for this computer.');
  // SSH stays off until the owner runs ssh-enable. That keeps it off by default; it is not a
  // security boundary, because a model with the Commands permission can already run ssh itself.
  if (config.ssh !== true) throw Error('SSH to the server is not enabled on this computer. Run: node companion.cjs ssh-enable');
  if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 16000) throw Error('Provide a command.');
  // ssh would read a leading "-" as one of its own options and act on THIS computer, not on the server.
  if (args.command.trimStart().startsWith('-')) throw Error('Provide a command for the server. It must not start with "-".');
  let loaded;
  try { loaded = harnessSettings(deps); }
  catch (error) { throw Error('The Studio settings in ~/.studio could not be read: ' + String(error.message || error).slice(0, 300)); }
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
 */
function harnessTransportFor(config) {
  const local = harnessTransport.createLocalTransport({ cwd: config.roots[0] });
  /** The real location of a path (symlinks resolved), or null when it is missing or outside the work folders. */
  async function confined(target) {
    try { const real = await fs.realpath(local.resolve(target)); return config.roots.some(root => within(root, real)) ? real : null; }
    catch { return null; }
  }
  async function guarded(target) {
    const real = await confined(target);
    if (!real) throw new harnessUtil.HarnessError('ENOENT', 'This path is outside the paired work folders.');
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
async function harnessFileTool(config, operation, target, args, signal, searchTimeoutMs = HARNESS_SEARCH_TIMEOUT_MS) {
  const transport = harnessTransportFor(config);
  const tool = harnessFs.tools({ transport, config: { models: { main: null } }, searchTimeoutMs }).find(item => item.name === HARNESS_FILE_TOOLS[operation]);
  const input = operation === 'edit_file' ? { path: target, edits: args.edits }
    : operation === 'read_lines' ? { path: target, start_line: args.start_line, end_line: args.end_line }
    : operation === 'glob_files' ? { pattern: args.pattern, path: target }
    : { pattern: args.pattern, path: target, glob: args.glob, ignore_case: args.ignore_case, context: args.context, max_results: args.max_results };
  // The tools treat a missing argument and an undefined one differently in places; send only what was given.
  for (const key of Object.keys(input)) if (input[key] === undefined) delete input[key];
  return tool.run(input, { signal, toolCallId: 'companion', emit() {} });
}

/**
 * Shorten an oversized result instead of failing it, and say where to continue.
 * The limit is on the BYTES of the serialised result: a control character costs six bytes in JSON
 * and a CJK character three, so counting characters is not enough.
 */
function fitHarnessResult(result) {
  const bytes = value => Buffer.byteLength(JSON.stringify(value));
  const fits = value => bytes(value) <= HARNESS_RESULT_BYTES;
  if (fits(result)) return result;
  const out = { ...result, truncated: true };

  /** Cut holder[key] to its longest beginning (plus `marker`) for which `ok()` holds. */
  function shorten(holder, key, marker, ok = () => fits(out)) {
    const full = holder[key];
    let keep = 0, tooMany = full.length;
    while (keep < tooMany) {
      const middle = Math.ceil((keep + tooMany) / 2);
      holder[key] = full.slice(0, middle) + marker;
      if (ok()) keep = middle; else tooMany = middle - 1;
    }
    holder[key] = full.slice(0, keep) + marker;
  }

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
    while (lines.length > 1 && bytes({ ...out, content: lines.join('\n') + '\n' }) > HARNESS_RESULT_BYTES - 200) lines.pop();
    out.content = lines.join('\n') + '\n';
    out.end_line = out.start_line + lines.length - 1;
    out.note = 'Output limited to fit one result. Continue with start_line ' + (out.end_line + 1) + '.';
    if (!fits(out)) shorten(out, 'content', '...[line shortened]\n');
  } else if (typeof out.diff === 'string') {
    shorten(out, 'diff', '\n...[diff shortened; the whole edit was applied]');
  } else if (typeof out.stdout === 'string' || typeof out.stderr === 'string') {
    out.note = 'The output was shortened to fit one result. Send it to a file on the server and read it in parts.';
    // stderr may use a quarter of the room; stdout gets everything that is left.
    if (typeof out.stderr === 'string') shorten(out, 'stderr', '\n...[shortened]', () => bytes(out.stderr) <= HARNESS_RESULT_BYTES / 4);
    if (typeof out.stdout === 'string' && !fits(out)) shorten(out, 'stdout', '\n...[shortened]');
  }
  // Whatever its shape, nothing larger than the limit leaves this function.
  return fits(out) ? out : { truncated: true, note: 'The result was too large to deliver and could not be shortened. Ask for less at a time.' };
}

async function harnessFiles(config, operation, args, signal, deps = {}) {
  if (!config.capabilities.includes('files')) throw Error('File access is not enabled for this computer.');
  const needsFile = operation === 'edit_file' || operation === 'read_lines';
  if (needsFile && (typeof args.path !== 'string' || !args.path)) throw Error('Provide a file path.');
  // Confinement comes first, exactly as for read_file and write_file; search roots are confined too.
  const target = await scoped(config, args.path || '.');
  const redact = harnessRedactor(deps);
  try {
    const result = await harnessFileTool(config, operation, target, args, signal, deps.searchTimeoutMs);
    return fitHarnessResult(redact.deep(result));
  } catch (error) {
    if (signal?.aborted || error.code === 'ABORTED') throw Error('Task cancelled.');
    // A failed edit quotes the closest line of the file, so errors are redacted like results.
    throw Error(redact(String(error.message || error)));
  }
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
  if (operation === 'ssh_exec') { const result = await harnessSsh(config, args, signal, deps); return { result: fitHarnessResult(harnessRedactor(deps).deep(result)) }; }
  if (Object.hasOwn(HARNESS_FILE_TOOLS, operation)) return { result: await harnessFiles(config, operation, args, signal, deps) };
  if (!config.capabilities.includes('files')) throw Error('File access is not enabled for this computer.');
  const filename = await scoped(config, args.path || '.', { create: operation === 'write_file' });
  if (operation === 'list_files') { const entries = await fs.readdir(filename, { withFileTypes: true }); return { result: { path: filename, entries: entries.slice(0, 300).map(e => ({ name: e.name, type: e.isDirectory() ? 'directory' : e.isSymbolicLink() ? 'symlink' : 'file' })), truncated: entries.length > 300 } }; }
  if (operation === 'read_file') {
    const stat = await fs.stat(filename); if (!stat.isFile() || stat.size > 20971520) throw Error('Choose a file up to 20 MB.');
    const bytes = await fs.readFile(filename), offset = Math.max(0, Math.min(Number(args.offset) || 0, bytes.length));
    if (bytes.subarray(0, 8192).includes(0)) throw Error('This file is binary. Use a command to inspect or convert it.');
    return { result: { path: filename, content: bytes.subarray(offset, offset + 28000).toString('utf8'), offset, next_offset: offset + 28000 < bytes.length ? offset + 28000 : null, size: bytes.length, sha256: hash(bytes) } };
  }
  if (operation === 'write_file') {
    if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > 30000) throw Error('File content must be text up to 30 KB per write.');
    let previous; try { previous = await fs.readFile(filename); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if ((previous && args.expected_sha256 !== hash(previous)) || (!previous && args.expected_sha256)) throw Error('The file changed. Read it first and supply its current SHA-256, or null for a new file.');
    const temporary = filename + '.studio-' + randomUUID();
    try {
      await fs.writeFile(temporary, args.content, { flag:'wx',mode:0o600 });
      if (!previous) await fs.link(temporary,filename);
      else { if (hash(await fs.readFile(filename))!==args.expected_sha256) throw Error('The file changed while this write was prepared. Read it again.'); await fs.rename(temporary,filename); }
    } finally { await fs.rm(temporary,{force:true}); }
    return { result: { path: filename, bytes: Buffer.byteLength(args.content), sha256: hash(args.content), written: true } };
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
  await writePrivate(CONFIG, { ...config, capabilities: result.device.capabilities, device_token: result.device_token, device_id: result.device.id, name: result.device.name });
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
    try { const status = await api(config, 'device_poll', { busy_job_id: job.id, harness_protocol: HARNESS_PROTOCOL, ...(config.capabilities.includes('suite')?{suite_protocol:2}:{}) }, 20000); if (status.cancel_job_id === job.id) controller.abort(); }
    catch (error) { if ([401, 403].includes(error.status)) controller.abort(); }
    finally { busy = false; }
  }, 10000);
  const timer = setTimeout(() => controller.abort(), 95000);
  let payload;
  try { const result = await execute(config, job.operation, job.args || {}, controller.signal,job.suite_approval); payload = { job_id: job.id, claim_token: job.claim_token, status: 'completed', ...result }; }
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
  process.stdout.write('PURE Studio companion online: ' + config.name + '\nFolders: ' + config.roots.join(', ') + '\nCapabilities: ' + config.capabilities.join(', ') + '\nPress Ctrl+C to stop access.\n');
  const phone = await startPhone(config);
  try {
  let stopped = false;
  process.once('SIGINT', () => { stopped = true; phone?.close(); activeAbort?.abort(); browserContext?.close().catch(() => {}); });
  process.once('SIGTERM', () => { stopped = true; phone?.close(); activeAbort?.abort(); browserContext?.close().catch(() => {}); });
  // Deliver completed results from a prior network outage without re-executing.
  await fs.mkdir(path.join(STATE, 'journal'), { recursive: true, mode: 0o700 });
  for (const name of await fs.readdir(path.join(STATE, 'journal'))) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const file = path.join(STATE, 'journal', name), record = JSON.parse(await fs.readFile(file, 'utf8'));
    if (record.finished) { try { await api(config, 'device_result', record.payload); await fs.unlink(file); } catch {} }
  }
  while (!stopped) {
    try { const response = await api(config, 'device_poll', { harness_protocol: HARNESS_PROTOCOL, ...(config.capabilities.includes('suite')?{suite_protocol:2}:{}) }, 25000); if (response.job) await runJob(config, response.job); else await delay(response.poll_interval_ms || 4000); }
    catch (error) { if ([401, 403].includes(error.status)) {process.stderr.write('This computer was disconnected. Pair it again from Studio.\n');await browserContext?.close().catch(()=>{});return;} process.stderr.write('Connection interrupted; reconnecting.\n'); await delay(8000); }
  }
  } finally { phone?.close(); }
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
// ssh-enable keeps SSH to the server OFF until the owner asks for it, and asks in a terminal so it is
// not switched on by accident. It is a convenience switch, NOT a security boundary: ssh_exec needs the
// Commands permission, and a model that has it can already run `ssh` with the same key through
// run_command, or rewrite device.json. Only withholding the Commands permission (or the key) is a barrier.
async function enableSsh() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Enable SSH directly in your Terminal, not through a model.');
  const config=JSON.parse(await fs.readFile(CONFIG,'utf8'));
  if(!config.capabilities.includes('shell'))throw Error('Pair this computer with command access first.');
  const {settings}=harnessSettings();
  const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
  let answer;try{answer=await rl.question('Studio will be able to run any command on '+settings.ssh.host+' with the SSH key on this computer.\nThis switch only keeps SSH off until you ask for it. It is not a security barrier: a model that may run commands on this computer can already use the same key without it.\nType ENABLE: ');}finally{rl.close();}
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
    delete config.ssh;
    await writePrivate(CONFIG,config);
    console.log('SSH to the server is disabled on this computer. Restart the Companion.');return;
  }
  if (command === 'pair') return pair(opts);
  if (command === 'start') return start();
  if (command === 'install-service') return installService();
  if (command === 'uninstall-service') return uninstallService();
  if (command === 'status') { const c = JSON.parse(await fs.readFile(CONFIG, 'utf8')); process.stdout.write(JSON.stringify({ site: c.site, name: c.name, roots: c.roots, capabilities: c.capabilities, ssh: c.ssh === true }, null, 2) + '\n'); return; }
  if (command === 'forget') { await fs.rm(CONFIG, { force: true }); process.stdout.write('Local pairing removed. Also disconnect this computer in Studio.\n'); return; }
  process.stdout.write('PURE Studio companion\n\nPair: node companion.cjs pair --site https://www.moleculedept.com --code CODE --root /your/work/folder [--shell] [--browser] [--suite]\nSuite audit consent: node companion.cjs suite-vpn\nDesktop: node companion.cjs setup-desktop (all Mac apps)\nServer SSH: node companion.cjs ssh-enable (confirm in this Terminal; needs --shell) | ssh-disable\nRun:  node companion.cjs start\nInfo: node companion.cjs status\n\nShell access executes commands with your operating-system user permissions.\nBrowser access uses a separate persistent profile; sign into services in that window.\nCode tools (edit_file, grep_files, glob_files, read_lines) need file access and stay inside the work folders.\nSSH runs commands on the server set by STUDIO_SSH_HOST with the key in VPS_SSH_KEY (default ~/.ssh/studio).\n');
}
if (require.main === module && isMainThread) main().catch(error => { process.stderr.write(String(error.message || error) + '\n'); process.exitCode = 1; });
module.exports = { HARNESS_PROTOCOL, fitHarnessResult, phoneRuntime, desktopSelection, options, siteUrl, scoped, within, execute, shell, runJob, snapshot, targetFor, makeServicePlist };
