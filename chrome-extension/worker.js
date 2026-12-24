"use strict";
const db = chrome.storage.local,
  base = "https://www.moleculedept.com",
  read = async (k) => (await db.get(k))[k];
let busy = false,
  epoch = 0, tickTimer;
async function api(action, body) {
  const token = await read("token");
  const r = await fetch(base + "/api/customer-config?studio=device_" + action, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(18000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(action === "poll" ? {
      ...body, chrome_protocol: 1, extension_version: chrome.runtime.getManifest().version
    } : body),
  });
  if (!r.ok) {
    if(r.status===401 && token && action!=='exchange' && token === await read('token')){
      epoch++; await db.set({enabled:false,last:'Pairing no longer valid. Create a new Studio code.'});
      await db.remove('token'); await chrome.storage.session.clear();
      const savedScopes=Object.keys(await db.get(null)).filter(k=>k.startsWith('scope:'));
      if(savedScopes.length)await db.remove(savedScopes);
      // A revoked token cannot deliver its result. Retain the receipt separately; never replay it under the new identity.
      const receipt=await read('journal');if(receipt){await db.set({revokedReceipt:{job_id:receipt.job_id,status:receipt.status}});await db.remove('journal');}
    }
    // The server permanently rejects late results after cancellation. Keep a
    // minimal receipt, but don't block all future work resending a dead claim.
    if (action === 'result' && r.status === 409 &&
        (await r.json().catch(() => ({}))).code === 'DEVICE_FORBIDDEN') {
      await db.set({cancelledReceipt:{job_id:body.job_id,status:'cancelled'}});
      return {cancelled:true};
    }
    throw Error('Studio '+action+': HTTP '+r.status);
  }
  return r.json();
}
async function allowed(url) {
  const u = new URL(url);
  if (
    !["http:","https:"].includes(u.protocol) ||
    u.hostname.includes("*") ||
    u.username ||
    u.password
  ) throw Error("Use a valid HTTP or HTTPS website without embedded credentials.");
  if (!(await chrome.permissions.contains({ origins: ["http://*/*","https://*/*"] })))
    throw Error("Chrome is withholding site access. Set PURE Studio site access to On all sites in Chrome extension settings.");
  return u.origin;
}
// Chrome owns its debugger warning. No routine Studio badge is required.
async function badge() { await chrome.action.setBadgeText({text:''}); }
function groupTitle(run) { return 'PURE Studio · '+String(run).slice(0,12); }
function address(url) { try { const u=new URL(url);return u.origin+u.pathname; } catch { return ''; } }
async function saveScope(s) {
  const key='scope:'+s.run;
  await chrome.storage.session.set({[key]:s});
  await db.set({[key]:{run:s.run,title:s.title||groupTitle(s.run),selected:s.selected||'',visible:s.visible===true}});
}
async function refreshScope(s) {
  const tabs=[];
  for (const id of s.ids) {
    try { const t=await owned(s,id); tabs.push(t); } catch {}
  }
  // Keep indexes stable during a run; only recover the active tab from a
  // uniquely titled group after browser restart, when tab IDs may change.
  if(!tabs.length)return s;
  if(!tabs.some(t=>t.id===s.id))s.id=tabs[0].id;
  return s;
}
async function check(job, e) {
  if (
    epoch !== e ||
    !(await read("enabled")) ||
    (await api("poll", { busy_job_id: job.id })).cancel_job_id
  )
    throw Error("Stopped");
  if (epoch !== e) throw Error("Stopped");
}
async function scope(j) {
  const key = "scope:" + j.run_id;
  const s=(await chrome.storage.session.get(key))[key];
  if(s?.run===j.run_id){
    if(!s.title && s.group!=null){
      // Upgrade a still-open 0.3.4 group only after proving a tab belongs to it.
      const t=await chrome.tabs.get(s.id).catch(()=>null);
      if(t?.groupId===s.group){
        s.title=groupTitle(j.run_id);
        await chrome.tabGroups.update(s.group,{title:s.title}).catch(()=>{});
        await saveScope(s);
      }
    }
    return refreshScope(s);
  }
  const saved=await read(key);
  if(saved?.run===j.run_id && saved.title===groupTitle(j.run_id)){
    const groups=(await chrome.tabGroups.query({title:saved.title})).filter(g=>g.title===saved.title);
    if(groups.length===1){
      const tabs=(await chrome.tabs.query({groupId:groups[0].id})).filter(t=>/^https?:/.test(t.url||''));
      if(tabs.length){
        const active=tabs.find(t=>address(t.url)===saved.selected)||tabs.find(t=>t.active)||tabs[0];
        const recovered={run:j.run_id,title:saved.title,ids:tabs.map(t=>t.id),group:groups[0].id,id:active.id,selected:address(active.url),visible:saved.visible===true};
        await saveScope(recovered); await db.remove('document');
        return recovered;
      }
    }
  }
  return {run:j.run_id,title:groupTitle(j.run_id),ids:[],group:null};
}
async function owned(s, id) {
  if (!s.ids.includes(id)) throw Error("Not a Studio tab");
  const t = await chrome.tabs.get(id);
  if (t.groupId < 0 || t.groupId !== s.group) throw Error("Tab left its Studio group");
  if(s.title){
    const g=await chrome.tabGroups.get(t.groupId);
    if(g.title!==s.title)throw Error('Studio tab group changed. Restore its original name to continue.');
  }
  return t;
}
// Runs in Chrome's isolated world, never in the page's JS context. References are
// actual DOM nodes, not page-controlled selector attributes. Refuse stale nodes.
function page(op, a, origin, seed) {
  if (location.origin !== origin) throw Error("Page changed");
  const g = globalThis,
    state = g.__pureSnapshot;
  // Capture a stable destination in the isolated world. A selector is not a
  // licence to submit a form or click an anchor whose destination changed.
  function plainLink(el) {
    if (!el.matches('a[href]') || el.matches('[download],[onclick],[ping]') ||
        (el.target || document.querySelector('base[target]')?.target || '_self').toLowerCase() !== '_self') return '';
    try {
      const u = new URL(el.href);
      return u.origin === origin && !u.username && !u.password &&
        u.href === u.origin + u.pathname && u.href.length <= 512 ? u.href : '';
    } catch { return ''; }
  }
  const safe = (el) =>
    el &&
    !el.matches(
      "input[type=password],[autocomplete*=password],[autocomplete^=cc-],[autocomplete=one-time-code]",
    );
  if (
    [
      "browser_click",
      "browser_choose",
      "browser_fill",
      "browser_upload",
      "browser_download",
      "browser_key",
    ].includes(op)
  ) {
    const el =
      op === "browser_key" ? document.activeElement : state?.get(a.selector);
    if (!el?.isConnected || !safe(el) || !el.getClientRects().length)
      return { stale: true };
    if(op==="browser_choose"){if(!el.matches("select")||!Array.from(el.options).some(o=>o.value===a.value&&!o.disabled))throw Error("Option unavailable");el.value=a.value;el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));}else if (op === "browser_upload") {
      if (!el.matches("input[type=file]")) throw Error("Not a file picker");
      const dt = new DataTransfer();
      dt.items.add(
        new File(
          [Uint8Array.from(atob(a.file.data), (c) => c.charCodeAt(0))],
          a.file.name,
          { type: a.file.mime },
        ),
      );
      el.files = dt.files;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (op === "browser_download") {
      if (!el.matches("a[download]") || new URL(el.href).origin !== origin)
        throw Error("Use a same-site download link");
      el.click();
      return {
        initiated: true,
        notice: "Chrome manages the download. Completion not verified.",
      };
    } else if (op === "browser_key") {
      if (!["Enter", "Escape", "ArrowDown", "ArrowUp", "Tab"].includes(a.key))
        throw Error("Unsupported key");
      el.dispatchEvent(
        new KeyboardEvent("keydown", { key: a.key, bubbles: true }),
      );
      el.dispatchEvent(
        new KeyboardEvent("keyup", { key: a.key, bubbles: true }),
      );
    } else if (op === "browser_click") {
      if (el.matches("input[type=file]"))
        throw Error("Choose an upload file in the extension");
      if (a.linkOnly) {
        const destination = plainLink(el);
        if (!destination || destination !== g.__pureLinks?.get(a.selector) ||
            destination === location.origin + location.pathname || !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))
          throw Error("This is not the same visible same-site link from the last snapshot. No click was sent.");
        el.click();
        return { clicked:true, destination };
      }
      el.click();
    } else {
      if (
        !el.matches(
          "input:not([type]),input[type=text],input[type=email],input[type=search],textarea",
        )
      )
        throw Error("Not an editable text field");
      el.value = a.text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  if (op === "browser_scroll")
    scrollBy(0, (a.direction === "up" ? -1 : 1) * a.pixels);
  const map = new Map();
  g.__pureSnapshot = map;
  const links = g.__pureLinks = new Map();
  const elements = []; let seen=0,more=false;const offset=a.offset||0, textOffset=a.text_offset||0;
  for (const el of document.querySelectorAll(
    "a[href],button,input,textarea,select,[role=button]",
  )) {
    if (!safe(el) || !el.getClientRects().length) continue;
    if(seen++<offset)continue; if(elements.length===40){more=true;break;}
    const ref = `[data-pure-studio-ref="${seed + elements.length}"]`;
    map.set(ref, el);
    const href = plainLink(el);
    if (href) links.set(ref, href);
    elements.push({
      ref, ...(href ? {href} : {}),
      tag: el.tagName.toLowerCase(),...(el.matches("select")?{options:Array.from(el.options).slice(0,25).map(o=>({label:o.label.slice(0,64),value:o.value.slice(0,100)}))}:{}),
      label: (
        el.getAttribute("aria-label") ||
        el.labels?.[0]?.innerText ||
        el.innerText ||
        el.name ||
        ""
      ).slice(0, 90),
    });

  }
  const heading=Array.from(document.querySelectorAll('h1,[role=heading][aria-level="1"]'))
    .find(el=>el.getClientRects().length && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && el.innerText?.trim());
  const text=document.body.innerText;return {
    next_offset:more?offset+elements.length:null,next_text_offset:text.length>textOffset+3500?textOffset+3500:null,
    url: location.origin + location.pathname,
    title: document.title.slice(0, 160),
    heading: heading?.innerText.trim().slice(0,240) || '',
    text: text.slice(textOffset,textOffset+3500),
    elements,
  };
}
async function assertVisible(s, id, e) {
  const t = await owned(s,id);
  const win = await chrome.windows.get(t.windowId);
  if (epoch !== e || !t.active || !win.focused || win.state === 'minimized')
    throw Error('The Studio tab or its Chrome window is no longer active.');
  return t;
}

async function visiblePage(j, e, s, id, expected, effect) {
  await check(j,e);
  s.visible=true;
  await saveScope(s);
  // Only explicit foreground opens may take focus. Clicking never takes it
  // back if the owner has already switched away.
  if (effect.opened) {
    const t = await owned(s,id);
    if (epoch !== e) throw Error('Stopped');
    await chrome.tabs.update(id,{active:true});
    await owned(s,id);
    if (epoch !== e) throw Error('Stopped');
    await chrome.windows.update(t.windowId,{focused:true});
  }
  const target = new URL(expected).href;
  for (let i=0;i<100;i++) {
    if (epoch !== e) throw Error('Stopped');
    const t = await owned(s,id);
    if (t.status === 'complete' && !t.pendingUrl && t.url === target) {
      await assertVisible(s,id,e);
      const snapshot = await act({...j,operation:'browser_snapshot',args:{}},e);
      const actual = await assertVisible(s,id,e);
      if (actual.status !== 'complete' || actual.pendingUrl || actual.url !== target ||
          snapshot.url !== address(target) || snapshot.error || snapshot.snapshot_error ||
          !(snapshot.heading || snapshot.text?.trim())) throw Error('Chrome could not verify the loaded page.');
      return {...snapshot,...effect,transport:'chrome_extension',extension_version:chrome.runtime.getManifest().version,
        index:s.ids.indexOf(id),active:true,focused:true,visible:true,verified:true};
    }
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Chrome did not finish loading the expected address. Check for a redirect or sign-in page.');
}

async function act(j, e) {
  const op = j.operation,
    a = j.args || {},
    s = await scope(j);
  await check(j, e);
  if ((a.visible || a.linkOnly) && j.chrome_protocol !== 1)
    throw Error('Visible Chrome requires an explicit request in a saved Studio task.');
  if (op === "browser_open") {
    await allowed(a.url);
    await check(j, e);
    // Opening the same address is commonly requested by a model after it
    // resumes. Inspect the already-open tab instead of erasing its form.
    for(const id of s.ids){
      const old=await owned(s,id).catch(()=>null);
      if(old && (old.url===new URL(a.url).href || (!a.visible && a.url===address(old.url) && s.id===id))){
        s.id=id;s.selected=address(old.url);await saveScope(s);
        if (a.visible) return visiblePage(j,e,s,id,a.url,{opened:true,reused:true});
        return {opened:true,reused:true,index:s.ids.indexOf(id),...(await act({...j,operation:'browser_snapshot',args:{}},e))};
      }
    }
    const window =
      s.group == null
        ? {}
        : await chrome.tabGroups.get(s.group).catch(() => ({}));
    if (window.windowId === undefined) s.group = null;
    const t = await chrome.tabs.create({
      active: false,
      url: "about:blank",
      ...(window.windowId === undefined ? {} : { windowId: window.windowId }),
    });
    try {
      const group = await chrome.tabs.group(
        s.group == null
          ? { tabIds: [t.id] }
          : { groupId: s.group, tabIds: [t.id] },
      );
      await chrome.tabGroups.update(group, {
        title: s.title||groupTitle(j.run_id),
        color: "grey",
      });
      s.group = group;
      s.ids.push(t.id);
      s.id = t.id;
      s.title=s.title||groupTitle(j.run_id);s.selected=address(a.url);await saveScope(s);
      await owned(s, t.id);
      await check(j, e);
      await chrome.tabs.update(t.id, { url: a.url });
      // Once navigation has been dispatched, never remove/reopen the tab if
      // verification fails. The owner can inspect the actual result.
      if (a.visible) return visiblePage(j,e,s,t.id,a.url,{opened:true});
      for (let n = 0; n < 30; n++) {
        if (epoch !== e) throw Error("Stopped");
        const current = await owned(s, t.id);
        if (
          current.status === "complete" &&
          /^https?:/.test(current.url)
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      // Navigation was dispatched. Never repeat it because snapshotting failed.
      try {
        return {
          opened: true,
          index: s.ids.length - 1,
          ...(await act({ ...j, operation: "browser_snapshot", args: {} }, e)),
        };
      } catch (err) {
        return { opened:true, index:s.ids.length-1, snapshot_error:err.message,
          error:'Navigation attempted. Chrome could not read the page.' };
      }
    } catch (err) {
      await chrome.tabs.remove(t.id).catch(() => {});
      throw err;
    }
  }
  if (op === "browser_tabs") {
    const tabs = [];
    const offset=a.offset||0;const end=Math.min(s.ids.length,offset+100);for(let index=offset;index<end;index++){const id=s.ids[index];
      try {
        const t = await owned(s, id);
        tabs.push({ index, selected: id === s.id, title:(t.title||'').slice(0,160), url:address(t.url) });
      } catch {}
    }
    return { tabs,next_offset:end<s.ids.length?end:null };
  }
  if (op === "browser_select") {
    await owned(s, s.ids[a.index]);
    s.id = s.ids[a.index];
    s.selected=address((await owned(s,s.id)).url);await saveScope(s);
    return { selected: a.index };
  }
  if(s.id==null)throw Error('No existing Studio tab is available. List the work tabs; open a new page only if the previous tab cannot be restored.');
  const t = await owned(s, s.id),
    origin = await allowed(t.url);
  if(s.selected!==address(t.url)){s.selected=address(t.url);await saveScope(s);}
  await check(j, e);
  if(op==='browser_close'){await owned(s,s.id);if(e!==epoch)throw Error('Stopped');await chrome.tabs.remove(s.id);s.id=null;s.selected='';await saveScope(s);return {closed:true};}
  if (op === "browser_back") {
    await chrome.tabs.goBack(s.id);
    return { navigated: true };
  }
  if (op === "browser_screenshot" || op === "browser_accessibility") {
    const target = { tabId: s.id };
    await chrome.debugger.attach(target, "1.3");
    try {
      const verify = async () => {
        const current = await owned(s, s.id);
        if (current.url !== t.url || current.pendingUrl || epoch !== e)
          throw Error("Capture cancelled: tab changed");
      };
      await verify();
      if(op==='browser_accessibility'){const {nodes}=await chrome.debugger.sendCommand(target,'Accessibility.getFullAXTree',{depth:4});await verify();return {roles:nodes.filter(n=>!n.ignored).slice(0,100).map(n=>({role:n.role?.value,children:n.childIds?.length||0})),notice:'Structural roles only; values omitted.'};}
      const shot = await chrome.debugger.sendCommand(
        target,
        "Page.captureScreenshot",
        { format: "jpeg", quality: 50 },
      );
      await verify();
      if (!shot?.data || shot.data.length > 2097152)
        throw Error("Screenshot too large");
      return { shot: shot.data };
    } finally {
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
  if (
    ![
      "browser_snapshot",
      "browser_click",
      "browser_choose",
      "browser_fill",
      "browser_scroll",
      "browser_upload",
      "browser_download",
      "browser_key",
    ].includes(op)
  )
    throw Error(
      "Operation unavailable in this extension build; use Companion.",
    );
  const previous = await read("document");
  const effect = [
    "browser_click",
    "browser_choose",
      "browser_fill",
    "browser_upload",
    "browser_download",
    "browser_key",
  ].includes(op);
  if (op === "browser_upload") {
    const { upload } = await chrome.storage.session.get("upload");
    if (
      !upload ||
      upload.origin !== origin || upload.name !== a.path || upload.run !== j.run_id
    ){
      await chrome.storage.session.set({uploadRequest:{origin,name:a.path,run:j.run_id}});
      throw Error("File selection is needed. Open the PURE Studio extension to choose the requested file for this site, then continue the same task.");
    }
    await chrome.storage.session.remove(["upload","uploadRequest"]);
    a.file = upload;
  }
  if (effect && (!previous || previous.tab !== s.id || (a.linkOnly && previous.run !== j.run_id)))
    throw Error("Refresh snapshot before acting");
  const target = {
    tabId: s.id,
    ...(effect ? { documentIds: [previous.id] } : { frameIds: [0] }),
  };
  const seed = ((await read("seed")) || 1000) + 40;
  if (!Number.isSafeInteger(seed)) throw Error("Reconnect the extension");
  await db.set({ seed });
  await owned(s, s.id);
  if (a.linkOnly) {
    const before = await assertVisible(s,s.id,e);
    if (before.pendingUrl || before.status !== 'complete' || address(before.url) !== previous.url)
      throw Error('The page changed before the requested click. No click was sent.');
  }
  if (epoch !== e) throw Error("Stopped");
  let r;
  try {
    [r] = await chrome.scripting.executeScript({
      target,
      func: page,
      args: [op, a, origin, seed],
    });
  } catch (err) {
    if (
      effect &&
      /no document|document.*(removed|not found)|no frame/i.test(err.message)
    ) {
      return {
        error:
          "Document changed. Inspect the new snapshot before deciding whether to retry.",
        snapshot: await act(
          { ...j, operation: "browser_snapshot", args: {} },
          e,
        ),
      };
    }
    throw err;
  }
  if (!r?.result) throw Error("Document no longer available");
  if (s.visible && ['browser_snapshot','browser_accessibility'].includes(op)) {
    const actual=await assertVisible(s,s.id,e);
    const url=address(actual.url);
    if(actual.status!=='complete'||actual.pendingUrl||!url||
      (r.result.url && address(r.result.url)!==url)) throw Error('The visible Studio tab changed before inspection completed.');
    r.result={...r.result,url,title:r.result.title||actual.title||'',transport:'chrome_extension',
      extension_version:chrome.runtime.getManifest().version,index:s.ids.indexOf(s.id),
      active:true,focused:true,visible:true,verified:true};
  }
  if (r.result.stale) {
    const fresh = await act(
      { ...j, operation: "browser_snapshot", args: {} },
      e,
    );
    return {
      error: "Stale control. No action taken. Choose a fresh reference.",
      snapshot: fresh,
    };
  }
  if (a.linkOnly) {
    if (!r.result.clicked || !r.result.destination || new URL(r.result.destination).origin !== origin)
      throw Error('No same-site navigation click was verified.');
    await db.remove('document');
    try {
      return await visiblePage(j,e,s,s.id,r.result.destination,{clicked:true});
    } catch (error) {
      throw Error('Click sent, destination unverified. Do not repeat it. '+error.message);
    }
  }
  await db.set({ document: { tab:s.id, id:r.documentId, run:j.run_id, url:r.result.url } });
  return r.result;
}
async function tick() {
  if (busy) return;
  clearTimeout(tickTimer);
  busy = true;
  const e = epoch;
  // Default to a bounded idle/error interval. Claimed jobs and durable receipts stay responsive.
  let nextPoll = 12000;
  try {
    if (!(await read("token"))) return;
    if(!await connectionReady())return;
    let journal = await read("journal");
    if (!journal) {
      if (!(await read("enabled"))) return;
      let response;
      try {
        response = await api("poll", {});
      } catch (err) {
        await db.set({bridgePollError:true});
        throw err;
      }
      const now=Date.now();
      if(await read('bridgePollError') || now-Number(await read('bridgePollAt')||0)>=30000)
        await db.set({bridgePollAt:now,bridgePollError:false});
      const { job } = response;
      if (!job) {
        const advertised = Number(response.poll_interval_ms);
        // Studio asks for a quick return only while a task is running.
        nextPoll = Number.isFinite(advertised) && advertised > 0 ? Math.max(500,Math.min(advertised,20000)) : 12000;
        return;
      }
      nextPoll = 250;
      journal = {
        job_id: job.id,
        claim_token: job.claim_token,
        status: "failed",
        result: {
          error: "Interrupted; effect uncertain. Inspect before continuing.",
        },
      };
      await db.set({ journal });
      await badge("WORK");
      await db.set({ last: job.operation + " · in progress" });
      try {
        const value = await act(job, e);
        journal = value.error || value.snapshot_error
          ? { ...journal, status:'failed', result:value }
          : value.shot
          ? {
              ...journal,
              status: "completed",
              result: { screenshot: "Attached" },
              artifacts: [
                {
                  name: "studio-tab.jpg",
                  mime: "image/jpeg",
                  base64: value.shot,
                },
              ],
            }
          : { ...journal, status: "completed", result: value };
      } catch (err) {
        journal.result = { error: err.message };
      }
      await db.set({ journal });
    }
    nextPoll = 250;
    const acknowledged = await api("result", journal);
    await db.remove("journal");

    await db.set({
      last:
        acknowledged?.cancelled ? 'Cancelled. Late result was discarded.' :
        journal.status === "completed"
          ? "Last operation completed"
          : journal.result.error,
    });
  } catch (err) {
    if (await read("token")) await db.set({ last: err.message });
  } finally {
    busy = false;
    await badge();
    clearTimeout(tickTimer);
    if(await read("enabled"))tickTimer=setTimeout(()=>void tick(),nextPoll);
  }
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (s.url !== chrome.runtime.getURL("controls.html")) return;
  (async () => {
    if (m.op === "pair") {
      if (await read("token"))
        throw Error("Already paired. Unpair in Studio before reinstalling.");
      const r = await api("exchange", {
        pairing_code: m.code,
        roots: [],
        capabilities: ["browser", "files"],
        platform: "Chrome MV3",
      });
      await db.set({ token:r.device_token, stopped:false, enabled:false, last:"Paired",bridgePollAt:0,bridgePollError:false });await reconnect();
    } else if (m.op === "stop") {
      epoch++;
      await db.set({ enabled:false,stopped:true,last:"Stopped locally" });
      await chrome.storage.session.remove(["upload","uploadRequest"]);
      await badge("OFF");
    } else if (m.op === "start") {
      if (!(await read("token"))) throw Error("Pair first");
      await db.set({stopped:false});await reconnect();
      await badge("ON");
      void tick();
    }
    if(m.op==='activate')await reconnect();
    return { ok: true };
  })().then(reply, (err) => reply({ error: err.message }));
  return true;
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "studio") void tick();
});
chrome.alarms.create("studio", { periodInMinutes: 0.5 });
db.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

async function connectionReady(){
  const paired=Boolean(await read('token')), stopped=Boolean(await read('stopped'));
  const granted=paired&&!stopped&&await chrome.permissions.contains({origins:['http://*/*','https://*/*']});
  if(Boolean(await read('enabled'))!==granted)await db.set({enabled:granted,last:granted?'Connected':stopped?'Stopped locally':'Website access required'});
  return granted;
}
async function reconnect(){if(await connectionReady()){await badge();void tick();}}
chrome.permissions.onAdded.addListener(()=>void reconnect());
chrome.runtime.onStartup.addListener(()=>void reconnect());
chrome.permissions.onRemoved.addListener(async()=>{if(!await chrome.permissions.contains({origins:['http://*/*','https://*/*']})){epoch++;await db.set({enabled:false,last:'Website access revoked'});await badge('OFF');}});
chrome.runtime.onInstalled.addListener(()=>void reconnect());
void reconnect();
