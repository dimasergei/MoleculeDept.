'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {catalogBackInk,catalogInk}=require('../nextzy-app/lib/ink.js');

function bounds(d){
 const points=[...d.matchAll(/(-?[0-9.]+) (-?[0-9.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]);
 return [0,1].map(axis=>[Math.min(...points.map(p=>p[axis])),Math.max(...points.map(p=>p[axis]))]);
}

for(const shape of ['vial','water'])test(shape+' back has only the center mark and fine print',()=>{
 const rear=catalogBackInk(shape);
 const front=catalogInk(shape,'Example material','10 mg',null);
 assert.deepEqual(Object.keys(rear).sort(),['height','logo','notice','paper','width']);
 assert.equal(rear.paper,front.paper);
 assert.deepEqual(rear,catalogBackInk(shape,'UNUSED CODE','UNUSED STRENGTH'));
 const [mx,my]=bounds(rear.logo),[tx,ty]=bounds(rear.notice);
 assert(Math.abs((mx[0]+mx[1])/2-rear.width/2)<2);
 assert(Math.abs((my[0]+my[1])/2-rear.height/2)<2);
 assert(Math.abs((tx[0]+tx[1])/2-rear.width/2)<6);
 assert(ty[0]>rear.height*.82&&ty[1]<rear.height*.91);
 assert(ty[1]-ty[0] < (my[1]-my[0]) / 3);
 assert.notEqual(front.title,catalogInk(shape,'Different material','10 mg',null).title);
 assert.notEqual(front.spec,catalogInk(shape,'Example material','20 mg',null).spec);
});
