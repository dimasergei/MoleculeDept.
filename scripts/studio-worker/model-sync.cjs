'use strict';
const {randomBytes}=require('node:crypto');
const {digest}=require('../../lib/studio-compute/profiles');
const policy=require('../../lib/studio-compute/library-policy');
const {inspect,execute}=require('./containers.cjs');

async function verify(image,signal) {
  await inspect(image);
  const {exitCode,stdout}=await execute({image,entrypoint:'/usr/local/bin/node',
    command:['/opt/studio/gateway.cjs','library-check'],input:'',seconds:20,signal});
  if(exitCode!==0||stdout.toString()!==JSON.stringify({schema:1,engine:'gguf-library-v1',device:'cpu'}))
    throw Error('Expected the reviewed offline GGUF library image.');
}
function synchronizer(config,api,secret,engines,checkImage=verify){
  const p=policy.policy(config.model_library);
  const owner=digest(p);
  let tested=false;
  if(p.worker!==config.worker||!engines.compatible||!engines.cache)throw Error('Missing model library bindings.');
  async function check(signal) {
    if(!tested)await checkImage(p.image,signal);
    tested=true;
    return owner;
  }
  async function sync(signal) {
    await check(signal);
    const challenge=randomBytes(32).toString('base64url');
    const reply=await api.request({op:'models',data:{challenge,policy:owner}},signal);
    const rows=policy.accept(p,secret,challenge,reply);
    const active=Object.fromEntries(reply.plans.map(plan=>{const {id,digest}=policy.review(p,plan);return [id,digest];}));
    return {owner,active,rows:rows.map(({profile,binding})=>{
      if(profile.engine==='compatible')require('./local-gguf.cjs').check(profile,binding,config.model_directory);
      return {profile,binding,engine:engines[profile.engine]};
    })};
  }
  return {check,sync};
}
module.exports={synchronizer,verify};
