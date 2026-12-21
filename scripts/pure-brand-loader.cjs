'use strict';
const {javascript,data}=require('./pure-brand.cjs');
module.exports = function brandLoader(source) {
  const file=this.resourcePath;
  if (!file.endsWith('.json')) return javascript(source,file);
  return file.endsWith('public-navigation-submenus.json')?data(source,true):source;
};
