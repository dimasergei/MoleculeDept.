'use strict';
const config=require('../vercel.json');
const {assertMirror}=require('./shared-product-rollout.cjs');
const plan=assertMirror(config);
console.log('Verified pinned USD size and viewer routing for '+plan.size+' products.');
