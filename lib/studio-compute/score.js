'use strict';

function score(value) {
  if (typeof value!=='string'||value.length>16000||!value.trim().startsWith('{'))return false;
  try {
    const row=JSON.parse(value);
    const {notes,tempo,instrument}=row;
    return Object.keys(row).length===3&&['sine','bell','pluck'].includes(instrument)&&
      Number.isInteger(tempo)&&tempo>=30&&tempo<=240&&Array.isArray(notes)&&notes.length>0&&notes.length<=256&&
      notes.every(n=>Array.isArray(n)&&n.length===2&&Number.isInteger(n[0])&&(n[0]===0||n[0]>=24&&n[0]<=96)&&
        Number.isFinite(n[1])&&n[1]>=0.125&&n[1]<=16)&&notes.some(n=>n[0])&&
      notes.reduce((duration,n)=>duration+n[1],0)*60/tempo<=120;
  } catch {return false;}
}
module.exports={score};
