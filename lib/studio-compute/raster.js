'use strict';

// File names and declared MIME types are untrusted. Keep unrelated native
// loaders (SVG, PDF, TIFF, HEIF, etc.) away from worker inputs and receipts.
function check(ok) {if(!ok)throw Error('Invalid raster image.');}
function image(data,mime,maxPixels=16777216) {
  check(Buffer.isBuffer(data)&&data.length>=24&&data.length<=20*1024*1024);
  if(mime==='image/png'){
    check(data.toString('hex',0,16)==='89504e470d0a1a0a0000000d49484452'&&
      data.toString('hex',data.length-12)==='0000000049454e44ae426082');
    const width=data.readUInt32BE(16),height=data.readUInt32BE(20);
    check(width>0&&height>0&&width*height<=maxPixels);
  }else if(mime==='image/jpeg'){
    check(data.toString('hex',0,3)==='ffd8ff'&&data.readUInt16BE(data.length-2)===0xffd9);
  }else if(mime==='image/webp'){
    check(data.readUInt32BE(0)===0x52494646&&data.readUInt32LE(4)===data.length-8&&
      data.readUInt32BE(8)===0x57454250&&['56503820','5650384c','56503858'].includes(data.toString('hex',12,16)));
  }else check(false);
  return require('studio-sharp')(data,{limitInputPixels:maxPixels,failOn:'warning'});
}
module.exports={image};
