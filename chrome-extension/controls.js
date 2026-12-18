const $=id=>document.getElementById(id);
const origins=['http://*/*','https://*/*'];
let render=0;
$('version').textContent='Version '+chrome.runtime.getManifest().version;
async function show(){
  const change=++render;
  const [{token,stopped,last,bridgePollAt,bridgePollError},granted,{uploadRequest}]=await Promise.all([
    chrome.storage.local.get(['token','stopped','last','bridgePollAt','bridgePollError']),
    chrome.permissions.contains({origins}), chrome.storage.session.get('uploadRequest')
  ]);
  if (change!==render) return;
  const paired=Boolean(token), active=paired&&granted&&!stopped;
  $('setup').hidden=paired;
  $('access').hidden=!paired||granted;
  $('controls').hidden=!paired;
  $('site').textContent=granted?'Site access: On all sites':'Site access: Restricted by Chrome';
  $('start').hidden=!paired||!granted||!stopped;
  $('reconnect').hidden=!active;
  $('stop').hidden=!paired||Boolean(stopped);
  $('upload').hidden=!active||!uploadRequest;
  const age=Date.now()-Number(bridgePollAt||0);
  $('connection').textContent=!paired ? (/Pairing no longer valid/.test(last||'')?'Pairing expired. Use a new Studio code.':'Not paired.') :
    stopped?'Browser work is stopped.':!granted?'Chrome is withholding site access.':
    bridgePollError?'Cannot reach Studio. Try Reconnect Studio.':
    age>=0&&age<90000?'Connected to Studio.':'Waiting for Studio to respond…';
  if(uploadRequest)$('request').textContent='Studio needs '+uploadRequest.name+' for '+uploadRequest.origin+'.';
}
async function message(op,code){const r=await chrome.runtime.sendMessage({op,code});if(r?.error)throw Error(r.error);}
async function grant(){if(!await chrome.permissions.request({origins}))throw Error('Website access was not granted. Check PURE Studio site access in Chrome.');}
function click(id,fn){$(id).onclick=async()=>{try{$('status').textContent='';await fn();await show();}catch(error){$('status').textContent=error.message;}};}
click('pair',async()=>{await grant();await message('pair',$('code').value.trim());$('code').value='';});
click('grant',async()=>{await grant();await message('activate');});
click('start',async()=>message('start'));
click('reconnect',async()=>message('activate'));
click('stop',async()=>message('stop'));
$('file').onchange=async()=>{
  try{
    const f=$('file').files[0],{uploadRequest:r}=await chrome.storage.session.get('uploadRequest');
    if(!r||!f||f.name!==r.name||f.size>5*1048576||!await chrome.permissions.contains({origins:[r.origin+'/*']}))throw Error('Choose the requested file (up to 5 MiB). Use Companion or the website file picker for larger files.');
    const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(f);});
    // A newer request must never receive an earlier file.
    const latest=(await chrome.storage.session.get('uploadRequest')).uploadRequest;
    if(!latest||latest.run!==r.run||latest.origin!==r.origin||latest.name!==r.name)throw Error('The upload request changed. Choose the file again.');
    await chrome.storage.session.set({upload:{...r,mime:f.type,data}});
    $('status').textContent='File ready. Continue in Studio.';$('file').value='';
  }catch(error){$('status').textContent=error.message;}
};
chrome.storage.onChanged.addListener(()=>void show());
chrome.permissions.onAdded.addListener(()=>void show());
chrome.permissions.onRemoved.addListener(()=>void show());
void show();
