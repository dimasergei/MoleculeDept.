'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

// The archived vial SVGs have separate vector layers for the old wordmark,
// the three-bar icon, the compound, the quantity and the research notice.
function iconOnly(source,file) {
  const svg = source.replace(/<svg\b[^>]*\baria-label="PURE">[\s\S]*?<\/svg>/,'')
    .replace('<title id="title">PURE ','<title id="title">')
    .replace('Matte black PURE label','Matte black label');
  if (svg.includes('aria-label="PURE"') || svg.includes('vial wordmark') ||
      !svg.includes('M8 12H16L8 44H0Z M21 1H29L16 54H8Z M31 8H38L29 47H22Z')) {
    throw Error('Unexpected vial artwork layers in '+file);
  }
  return svg;
}

// Some librsvg builds silently omit embedded WebP images. Decode the two
// shared studio plates once and draw the original vectors over the pixels.
const plates = new Map();
async function publishVial({root,out,file,image,width,height}) {
  const svg = iconOnly(fs.readFileSync(path.join(root,file),'utf8'),file);
  const photo = svg.match(/<image\b[^>]*?xlink:href="data:image\/webp;base64,([^"]+)"\s*\/>/);
  if (!photo || !width || !height) throw Error('Missing vial photograph or dimensions in '+file);
  if (!plates.has(photo[1])) {
    const plate = await sharp(Buffer.from(photo[1],'base64')).removeAlpha().raw().toBuffer({resolveWithObject:true});
    if (plate.info.width!==1081 || plate.info.height!==1455) throw Error('Unexpected vial plate size in '+file);
    plates.set(photo[1],plate);
  }
  const {data,info} = plates.get(photo[1]);
  const ink = Buffer.from(svg.replace(photo[0],''));
  const {data:pixels,info:raw} = await sharp(data,{raw:info}).composite([{input:ink}]).raw().toBuffer({resolveWithObject:true});
  // Check the old type area against the unprinted plate and the surviving
  // icon against the black label. A missing background or ink fails the build.
  let white=0;
  for(let y=617;y<751;y+=4)for(let x=338;x<753;x+=4) {
    const i=y*info.width+x;
    if (pixels[i*raw.channels]!==data[i*info.channels]) throw Error('Unexpected top label ink in '+file);
  }
  for(let y=949;y<1026;y+=2)for(let x=698;x<753;x+=2) {
    if (pixels[(y*raw.width+x)*raw.channels]>210)white++;
  }
  if(white<100)throw Error('Missing vial icon in '+file);
  const saved = await sharp(pixels,{raw}).removeAlpha().resize(width,height,{fit:'fill'})
    .png({compressionLevel:3}).toFile(path.join(out,image));
  if (saved.width!==width || saved.height!==height) throw Error('Incorrect preview size in '+file);
  const target=path.join(out,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,svg);
}

// In the original Retatrutide photograph, the label and paperboard are
// continuous along the vial's axis and the diagonal studio light respectively.
// Carry only those textures through the two former lettering bands.
async function labPhoto(file) {
  const {data,info} = await sharp(fs.readFileSync(file)).removeAlpha().raw().toBuffer({resolveWithObject:true});
  if (path.basename(file)!=='6a492dffe24498fc.webp' || info.width!==1450 || info.height!==791 || info.channels!==3) {
    throw Error('Review updated studio photograph before applying its print mask.');
  }
  const clamp=v=>Math.max(0,Math.min(1,v));
  const index=(x,y)=>(y*info.width+x)*info.channels;
  function band(left,top,right,bottom,dy,box=false) {
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++) {
      const blend=clamp(Math.min(x-left,right-x,y-top,bottom-y)/6);
      const a=index(x,y), lit=index(x,y-dy),shade=index(x,y+dy),rim=index(x,top-1);
      // Preserve the direction and penumbra of the diagonal shadow.
      const shadow=box ? clamp(.5+(y-298-.803*(x-730))/11) : 1;
      const falloff=box ? clamp((800-x)/20)*clamp((bottom-y)/(bottom-top)) : 0;
      for(let k=0;k<3;k++){
        const dark=data[shade+k]*(1-falloff)+data[rim+k]*falloff;
        const value=data[lit+k]*(1-shadow)+dark*shadow;
        data[a+k]=Math.round(data[a+k]*(1-blend)+value*blend);
      }
    }
  }
  band(493,419,672,477,53);
  band(739,359,983,431,77,true);
  await sharp(data,{raw:info}).webp({quality:96,effort:4}).toFile(file);
}

async function publishHeroPhotos({root,out,assetDir,artwork,visual}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root,'assets/products-pure/manifest.json'),'utf8'));
  // Keep the exact strengths depicted in the original three portrait shots.
  const sizes={'bpc-157':'5mg','ghk-cu':'50mg',nad:'500mg'};
  for(const [id,source] of Object.entries(visual.vials)){
    const row=manifest.find(item=>item.product_id===id && item.size===sizes[id]);
    const preview=row && artwork.get('/'+row.file);
    if(!preview)throw Error('Missing matching portrait vial for '+id);
    const dest=path.join(assetDir,path.basename(source));
    const {width,height}=await sharp(fs.readFileSync(dest)).metadata();
    const saved=await sharp(path.join(out,preview.image)).resize(width,height,{fit:'fill'}).webp({quality:94}).toFile(dest);
    if(saved.width!==width || saved.height!==height) throw Error('Incorrect portrait size for '+id);
  }
  await labPhoto(path.join(assetDir,path.basename(visual.lab)));
}

module.exports={publishVial,publishHeroPhotos};
