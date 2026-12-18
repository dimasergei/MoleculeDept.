'use strict';
const {mint}=require('../lib/product-review-link');
const {inventoryDb}=require('../lib/inventory-db');
(async()=>{
  const product=process.argv[2];
  if(!product||process.argv.length!==3||process.stdin.isTTY)
    throw Error('Provide the product slug as the only argument and the private code on piped stdin; never put the code in arguments.');
  let code='';
  process.stdin.setEncoding('utf8');
  for await(const part of process.stdin){code+=part;if(code.length>80) throw Error('Invalid private code input.');}
  const url=await mint({code:code.trim().toLowerCase(),product,db:inventoryDb()});
  process.stdout.write(url+'\n');
})().catch(error=>{process.stderr.write((error.message||'Unable to prepare private link.')+'\n');process.exitCode=1;});
