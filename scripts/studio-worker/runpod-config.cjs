'use strict';

// Build one private worker file from reviewed deployments and images already
// present on the operator host. No provider traffic, registry pulls or writes
// to the journal. Reading an existing journal requires the original signer.
const fs=require('node:fs/promises');
const path=require('node:path');
const {ID,profile}=require('../../lib/studio-compute/profiles');
const {storage}=require('../../lib/studio-compute/outputs');
const {configure}=require('../studio-worker.cjs');
const {link,verify}=require('./gateway/deployment.cjs');
const {journal}=require('./journal.cjs');
const {origin}=require('./client.cjs');
const {compile}=require('./catalogue.cjs');
function check(ok){if(!ok)throw Error('Check the deployment review, local images and private journal.');}
function fields(value,allowed){
  check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k)));
}
async function read(file){
  const stat=await fs.lstat(file);
  check(stat.isFile()&&stat.size>0&&stat.size<=128*1024);
  return JSON.parse(await fs.readFile(file,'utf8'));
}
async function readDeployment(file,deployment){
  fields(deployment,['gateway','policy','files']);
  const source=name=>{
    check(typeof name==='string'&&name&&name.length<=4096);
    return read(path.resolve(path.dirname(file),name));
  };
  const spec=await source(deployment.gateway);
  const limits=await source(deployment.policy);
  const files=deployment.files===undefined?undefined:await source(deployment.files);
  return {spec,limits,files};
}
async function attest(spec,limits,inspect=verify){
  const proof=await inspect(spec,limits.image);
  check(proof.image===limits.image&&proof.manifest===limits.manifest&&proof.mode===spec.mode&&
    proof.stack===spec.stack&&proof.workflow===spec.workflow);
}
async function privateDirectory(directory){
  const stat=await fs.lstat(directory);
  check(path.isAbsolute(directory)&&stat.isDirectory()&&stat.uid===process.getuid()&&
    (stat.mode&0o777)===0o700&&await fs.realpath(directory)===directory);
}
async function verifyJournal(directory,profiles,secret){
  await privateDirectory(directory);
  if(!(await fs.readdir(directory)).some(name=>name.endsWith('.json')))return;
  const active=new Map(profiles.map(p=>[p.id,p]));
  for await(const row of journal(directory,secret).entries()){
    // A deleted Pod may still need an account-scoped bill. Do not orphan
    // that duty by silently replacing its signer, worker or binding.
    check(row.kind===undefined);
    if(row.closed&&(!row.pod||row.settled))continue;
    const p=active.get(row.profile);
    check(p&&row.account===p.account&&row.fingerprint===p.fingerprint);
  }
}
async function prepare(file,{inspect=verify,secret}={}){
  const review=await read(file);
  fields(review,['server','storage_origin','worker','journal_directory','deployments']);
  const {worker,journal_directory,deployments}=review;
  check(typeof worker==='string'&&ID.test(worker)&&typeof review.server==='string'&&
    typeof journal_directory==='string'&&Array.isArray(deployments)&&deployments.length>0&&deployments.length<=80);
  const config={worker,server:origin(review.server),journal_directory,profiles:[],bindings:{}};
  if(review.storage_origin!==undefined)config.storage_origin=origin(review.storage_origin);
  for(const deployment of deployments){
    const {spec,limits,files}=await readDeployment(file,deployment);
    const linked=link(spec,limits,files);
    const id=limits.id;
    check(!Object.hasOwn(config.bindings,id));
    await attest(spec,limits,inspect);
    config.profiles.push(...linked.profiles);
    config.bindings[id]=linked.bindings[id];
  }
  // Check exactly the JSON the worker will reload. Optional in-memory
  // metadata without values does not exist in that file.
  const saved=JSON.parse(JSON.stringify(config));
  const profiles=configure(saved).profiles.map(profile);
  check(!profiles.some(storage)||config.storage_origin);
  await verifyJournal(journal_directory,profiles,secret);
  const {report}=compile([saved]);
  return {config:saved,report};
}
async function main([source,target,...extra],options){
  check(source&&target&&!extra.length);
  const {config,report}=await prepare(source,options);
  const output=path.join(await fs.realpath(path.dirname(target)),path.basename(target));
  check(!output.startsWith(config.journal_directory+path.sep));
  const encoded=JSON.stringify(config,null,2)+'\n';
  check(Buffer.byteLength(encoded)<=1024*1024);
  await fs.writeFile(output,encoded,{mode:0o600,flag:'wx'});
  return report;
}
if(require.main===module)main(process.argv.slice(2),{secret:process.env.STUDIO_COMPUTE_SECRET})
  .then(report=>console.log(JSON.stringify(report)))
  .catch(()=>{
    console.error('Use REVIEW.json NEW_WORKER.json. Check the reviewed images, policy, storage and journal. Preserve unresolved workers and their original signing keys.');
    process.exitCode=1;
  });
module.exports={prepare,main,verifyJournal,read,readDeployment,attest,privateDirectory};
