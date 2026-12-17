const $=id=>document.getElementById(id);
const origins=['http://*/*','https://*/*'];
async function show(){
  const {token,stopped}=await chrome.storage.local.get(['token','stopped']);
  const granted=await chrome.permissions.contains({origins});
  const {uploadRequest}=await chrome.storage.session.get('uploadRequest');
  $('setup').hidden=Boolean(token);$('access').hidden=!token||granted;
  $('resume').hidden=!token||!granted||!stopped;
  $('upload').hidden=!token||!granted||Boolean(stopped)||!uploadRequest;
  $('quiet').hidden=!token||!granted||Boolean(stopped)||Boolean(uploadRequest);
  if(uploadRequest)$('request').textContent='Studio needs '+uploadRequest.name+' for '+uploadRequest.origin+'.';
}
async function message(op,code){const r=await chrome.runtime.sendMessage({op,code});if(r?.error)throw Error(r.error);}
async function grant(){if(!await chrome.permissions.contains({origins})&&!await chrome.permissions.request({origins}))throw Error('Website access was not granted');}
function click(id,fn){$(id).onclick=async()=>{try{$('status').textContent='';await fn();await show();}catch(error){$('status').textContent=error.message;}};}
click('pair',async()=>{await grant();await message('pair',$('code').value.trim());$('code').value='';});
click('grant',async()=>{await grant();await message('activate');});
click('start',async()=>message('start'));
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
chrome.storage.onChanged.addListener(()=>void show());void show();
