'use strict';

const fs=require('node:fs');
const path=require('node:path');

const configPath=path.join(__dirname,'..','vercel.json');
const config=JSON.parse(fs.readFileSync(configPath,'utf8'));
const sourceOf=rule=>String(rule?.source||rule?.src||'');

config.routes=[
 {
  source:'/shop',
  statusCode:410,
  headers:{
   'Cache-Control':'no-store',
   'X-Robots-Tag':'noindex, nofollow'
  }
 },
 ...(Array.isArray(config.routes)?config.routes.filter(rule=>sourceOf(rule)!=='/shop'):[])
];
config.rewrites=(Array.isArray(config.rewrites)?config.rewrites:[]).filter(rule=>sourceOf(rule)!=='/shop');
config.redirects=(Array.isArray(config.redirects)?config.redirects:[]).filter(rule=>sourceOf(rule)!=='/shop');

const route=config.routes.find(rule=>sourceOf(rule)==='/shop');
if(!route||Number(route.statusCode??route.status)!==410)throw new Error('/shop must return HTTP 410.');
if(config.rewrites.some(rule=>sourceOf(rule)==='/shop')||config.redirects.some(rule=>sourceOf(rule)==='/shop')){
 throw new Error('/shop must not rewrite or redirect.');
}

fs.writeFileSync(configPath,JSON.stringify(config,null,2)+'\n');
console.log(JSON.stringify({retiredShopStatus:410,rewrites:0,redirects:0},null,2));
