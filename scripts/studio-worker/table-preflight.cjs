'use strict';
const {checked}=require('../../lib/studio-compute/numeric-data');
function preflight({profile,route,input,args}){
  checked(profile,route,input,args);
}
module.exports={preflight};
