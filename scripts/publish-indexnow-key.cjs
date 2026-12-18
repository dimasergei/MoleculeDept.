'use strict';

const {readFileSync,writeFileSync,lstatSync} = require('node:fs');
const {join} = require('node:path');

function publishIndexNowKey(out, env = process.env, io={readFileSync,writeFileSync,lstatSync}) {
  const key = env.INDEXNOW_SITE_KEY;
  if (!key || (env.VERCEL_ENV && env.VERCEL_ENV !== 'production')) return;
  if (key.length < 8 || key.length > 128 || /[^a-zA-Z0-9-]/.test(key)) {
    throw new Error('INDEXNOW_SITE_KEY must contain 8–128 ASCII letters, numbers or hyphens.');
  }
  // Missing deployment metadata never publishes an ownership signal from a local build.
  if (env.VERCEL_ENV !== 'production') return;
  const file=join(out,key+'.txt');
  try { io.writeFileSync(file,key,{encoding:'utf8',flag:'wx'}); }
  catch(error){
    if(error.code!=='EEXIST')throw error;
    if(!io.lstatSync(file).isFile()||io.readFileSync(file,'utf8')!==key)
      throw Error('IndexNow verification path is occupied by a different build artifact.');
  }
}

module.exports = {publishIndexNowKey};
