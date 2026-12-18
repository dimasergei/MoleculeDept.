'use strict';
const {isAllowedOrigin,enforceRateLimit} = require('./checkout-security');
const {verify}=require('./product-review-link');
const products = new Map(require('./catalog.json').map(item => [item.id,item.name]));
function bad(message) { throw Object.assign(Error(message),{status:400}); }
function field(data,key,max) {
  const value = data[key];
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length>max || /[\0-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
    bad('Enter a valid '+key+' of up to '+max+' characters.');
  }
  return value.trim();
}
async function cleanPhoto(input) {
  if (input == null) return null;
  if (typeof input !== 'string' || input.length>180000 || !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]+$/.test(input)) bad('Choose a supported photo.');
  try {
    const sharp = require('sharp');
    const picture = sharp(Buffer.from(input.split(',')[1],'base64'),{limitInputPixels:640*640,failOn:'warning'});
    const meta = await picture.metadata();
    if (meta.format !== 'jpeg' || meta.pages>1) throw Error();
    // Decode pixels and re-encode without ICC, EXIF, location, or trailing bytes.
    const jpeg = await picture.rotate().resize(420,420,{fit:'inside',withoutEnlargement:true}).jpeg({quality:70}).toBuffer();
    if (jpeg.length>67000) throw Error();
    return 'data:image/jpeg;base64,'+jpeg.toString('base64');
  } catch { bad('Choose a smaller, readable photo.'); }
}

async function handle(req,res,deps={}) {
  const env = deps.env || process.env;
  res.setHeader('Cache-Control','private, no-store');
  if (req.method !== 'POST') return res.status(405).json({error:'Use the review form.'});
  try {
    if (!isAllowedOrigin(req.headers.origin,env.SITE_URL)) return res.status(403).json({error:'Origin not allowed.'});
    if (String(req.headers['content-type']).split(';')[0] !== 'application/json') return res.status(415).json({error:'JSON required.'});
    const raw = typeof req.body==='string' ? req.body : JSON.stringify(req.body);
    if (!raw || Buffer.byteLength(raw)>196608) return res.status(413).json({error:'Reduce the photo size.'});
    let body;
    try { body=JSON.parse(raw); } catch { bad('Invalid review.'); }
    const signed = body?.review_link != null;
    const invite = signed ? verify(body.review_link,{env,now:(deps.now||Date.now)()}) : null;
    const code = signed ? invite?.code || '' : typeof body?.code==='string' ? body.code.trim().toLowerCase() : '';
    if(signed&&(!invite||body.code!=null||body.action==='stop')) bad('Check your private product review link.');
    if (!/^[a-f0-9]{32}$/.test(code) || !['items','submit','stop'].includes(body.action)) bad('Check the private code in your email.');
    const db = deps.db || require('./inventory-db').inventoryDb();
    const limiter = deps.limit || enforceRateLimit;
    const client = require('./guest-checkout').networkKey(req, env);
    await limiter(db,'product-review:'+body.action+':'+client,env.CHECKOUT_RATE_LIMIT_SECRET);
    const review = {};
    if (body.action==='submit') {
      if (!products.has(body.product_id) || (signed&&body.product_id!==invite.product) || !Number.isInteger(body.rating) || body.rating<1 || body.rating>5 || body.consent!==true) {
        bad('Select the item and star rating, then confirm publication consent.');
      }
      Object.assign(review,{product_id:body.product_id,rating:body.rating,consent:true,
        nickname:field(body,'nickname',40),headline:field(body,'headline',100),feedback:field(body,'feedback',1500)});
      if (/@|https?:|www\./i.test(review.nickname)) bad('Use a public nickname without contact information.');
      review.photo = await cleanPhoto(body.photo);
    }
    const {data,error} = await db.rpc('commerce_guest_product_review',{p_code:code,p_action:body.action,p_review:review});
    if (error?.code==='22023') return res.status(409).json({error:'Check your code. This item may already be reviewed or the invitation may have expired.'});
    if (error || !data) throw Error();
    if (body.action==='items') return res.status(200).json({items:data.ids.filter(id=>products.has(id)&&(!signed||id===invite.product)).map(id=>({id,name:products.get(id)}))});
    return res.status(200).json(body.action==='stop'?{stopped:true}:{status:'pending'});
  } catch (error) {
    if (error.status===400) return res.status(400).json({error:error.message});
    if (error.status===429) return res.status(429).json({error:'Too many attempts. Please try again later.'});
    return res.status(503).json({error:'Reviews are temporarily unavailable. Please try again later.'});
  }
}
module.exports={handle};
