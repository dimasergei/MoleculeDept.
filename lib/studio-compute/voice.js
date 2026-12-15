'use strict';
const {createHash}=require('node:crypto');
const {UUID}=require('./payload');
const {revision,repo,files,license}=require('../../scripts/studio-worker/voice/weights.json');
const sha=/^[a-f0-9]{64}$/;
const identity={model:'chatterbox-onnx-q4',workflow:'voice-en-labelled',version:revision,license,
  bytes:Object.values(files).reduce((n,f)=>n+f.size,0),source:'https://huggingface.co/'+repo+'/tree/'+revision};
const tag=(binding,reference)=>createHash('sha256').update('voice-v1\n'+binding+'\n'+reference).digest('hex');
const fail=()=>{throw Error('Review the local voice profile and authorization.');};
function verify(p) {
  const a=p.voice;
  if (p.location!=='local'||p.seconds<60||p.seconds>600||Object.entries(identity).some(([k,v])=>p[k]!==v)||
    !sha.test(a?.reference_tag||'')||!['self','licensed','synthetic'].includes(a.scope)||
    typeof a.expires_at!=='string'||!Number.isFinite(Date.parse(a.expires_at))||
    new Date(a.expires_at).toISOString()!==a.expires_at) fail();
  return {reference_tag:a.reference_tag,scope:a.scope,expires_at:a.expires_at};
}
function project(row,binding) {
  const a=binding.authorization;
  if(!a||typeof a.id!=='string'||!UUID.test(a.id)||typeof a.reference_sha256!=='string'||!sha.test(a.reference_sha256)||a.reviewed!==true||binding.license_reviewed!==true||
     binding.workflow!==identity.workflow||Object.entries(identity).some(([k,v])=>row[k]!=null&&row[k]!==v))fail();
  const voice={scope:a.scope,expires_at:a.expires_at,reference_tag:tag(row.binding_hash,a.reference_sha256)};
  return {...identity,voice:verify({...row,...identity,voice})};
}
function active(p,now=Date.now(),seconds=p.seconds) {
  return p.engine==='voice'&&p.location==='local'&&p.requires_voice_consent===true&&
    Date.parse(p.voice?.expires_at)>now+seconds*1000;
}
function authorized(p,input,now=Date.now(),seconds=p.seconds) {
  return active(p,now,seconds)&&input?.mime==='audio/wav'&&input.bytes>=48044&&input.bytes<=1000000&&
    sha.test(input.sha256)&&tag(p.binding_hash,input.sha256)===p.voice.reference_tag;
}
function script(text){
  return typeof text==='string'&&/^[ -~]{1,160}$/.test(text)&&/[a-zA-Z]/.test(text);
}
function disclosed(wav) {
  return Buffer.isBuffer(wav)&&wav.length>=80000&&wav.length<=1100000&&wav.toString('ascii',12,16)==='fmt '&&
    wav.readUInt16LE(22)===1&&wav.readUInt32LE(24)===24000&&wav.readUInt16LE(34)===16&&
    wav.toString('ascii',36,40)==='data'&&wav.readUInt32LE(40)===wav.length-44&&
    createHash('sha256').update(wav.subarray(44,48044)).digest('hex')==='716a98f0b33e83a0f4a3e78a85cf766cb0f9685fa94fde160b301dfd6c895a17';
}
module.exports={identity,verify,project,active,authorized,script,disclosed};
