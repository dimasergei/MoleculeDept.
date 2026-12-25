'use strict';
const {randomBytes, createHmac, timingSafeEqual} = require('node:crypto');
const config = require('../config/conversion.json').partner;
const {parseBody, isAllowedOrigin, enforceRateLimit} = require('./checkout-security');
const payouts = require('./partner-payouts');
const cryptoPayout = require('./partner-crypto-payout');
const CODE = /^[A-Z0-9][A-Z0-9_-]{2,23}$/;
const {CARD_TEST_COUPON,RETIRED_COUPON,HOLIDAY_COUPON}=require('./checkout-promotions');
const RESERVED=new Set(['BOGO',RETIRED_COUPON,'BLACKFRIDAY15','ADMIN','ALTAPURE','ALTAPURELABS','SUPPORT','GOLD','PLATINUM','MOLECULE','MOLECULEDEPT','MOLECULE-DEPT','MOLECULE_DEPT',CARD_TEST_COUPON,HOLIDAY_COUPON]);
function isReferralCode(value){return CODE.test(value||'')&&!RESERVED.has(value);}
function customCode(value){const code=String(value||'').trim().toUpperCase();if(!CODE.test(code)||RESERVED.has(code))throw Object.assign(Error('Use 3–24 letters, numbers, hyphens or underscores. This code may be reserved.'),{status:400});return code;}
function checked(result) { if(result.error) throw Object.assign(Error(result.error.code==='23505'?'That code is already taken. Choose another.':['22023','P0001'].includes(result.error.code)?'Check the details and your three-code limit.':'Partner records are temporarily unavailable.'),{status:['23505','22023','P0001'].includes(result.error.code)?409:503}); return result.data; }
function cookieToken(code, secret, now = Date.now()) {
  const payload = code+'.'+Math.floor(now/1000);
  return payload+'.'+createHmac('sha256', secret).update(payload).digest('hex');
}
function readCookie(header, secret, now = Date.now()) {
  if (!secret) return null;
  const raw = String(header||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('ap_ref='))?.slice(7);
  if (!raw || !/^[A-Z0-9][A-Z0-9_-]{2,23}\.\d{10}\.[a-f0-9]{64}$/.test(raw)) return null;
  const [code, stamp, signature] = raw.split('.'), age = Math.floor(now/1000)-Number(stamp);
  const expected = createHmac('sha256',secret).update(code+'.'+stamp).digest('hex');
  return age>=0 && age<=config.cookie_days*86400 && timingSafeEqual(Buffer.from(signature),Buffer.from(expected)) ? code : null;
}
async function lookup(db, code, userId) {
  if (!CODE.test(code||'')||RESERVED.has(code)) return null;
  const alias=checked(await db.from('commerce_partner_codes').select('partner_id').eq('code',code).maybeSingle());if(!alias)return null;
  const partner = checked(await db.from('commerce_partners').select('customer_id,code,status').eq('customer_id',alias.partner_id).eq('status','active').maybeSingle());
  return partner && partner.customer_id!==userId ? {...partner,code} : null;
}
async function guestAttribution(db, code) {
  // Guest email is unverified. Capture only the signed visit's active code here;
  // resolve purchase history and self-referral privately when payment completes.
  const partner=await lookup(db,code);
  return partner ? {version:'guest-referral-2026-12-v1',partner_id:partner.customer_id,code:partner.code} : null;
}
async function referral(db, userId, code, email) {
  const existing = checked(await db.from('commerce_referrals').select('partner_id').eq('customer_id',userId).maybeSingle());
  if (existing) {
    const p=checked(await db.from('commerce_partners').select('customer_id,code,status').eq('customer_id',existing.partner_id).eq('status','active').maybeSingle());
    return p ? {...p, first_order:false} : null;
  }
  const partner=await lookup(db,code,userId); if(!partner)return null;
  // The service-only lookup verifies this account's email and also recognizes
  // earlier guest orders. A new account must not reset referral eligibility.
  const context=checked(await db.rpc('commerce_referral_email_context',{p_customer:userId,p_email:email}));
  if(!context||typeof context.has_paid_history!=='boolean')throw Object.assign(Error('Partner records are temporarily unavailable.'),{status:503});
  if(context?.partner)return {...context.partner,first_order:false};
  return context?.has_paid_history ? null : {...partner,first_order:true};
}
function measurableVisit(headers, body) {
  return body.count_start === true && headers.dnt !== '1' && headers['sec-gpc'] !== '1'
    && !/prefetch|prerender/i.test([headers.purpose, headers['sec-purpose']].join(' '))
    && !/bot\b|crawler|spider|preview|headless|facebookexternalhit/i.test(headers['user-agent'] || '');
}
async function optionalMetric(db, name, args) {
  try {
    const result = await db.rpc(name, args);
    if (!result.error) return result.data;
  } catch {}
  console.warn('Partner measurement temporarily unavailable', name);
  return null;
}
// Who each partner is, for the owner's page. The page still opens when this cannot be read.
async function partnerPeople(db, ids) {
  const people = {};
  try {
    for (const row of checked(await db.from('commerce_partner_codes').select('partner_id,code').in('partner_id', ids).order('created_at', {ascending: true}))) (people[row.partner_id] ||= {codes: []}).codes.push(row.code);
    for (let offset = 0; offset < ids.length; offset += 8) {
      await Promise.all(ids.slice(offset, offset + 8).map(async id => {
        const {data, error} = await db.auth.admin.getUserById(id), user = data?.user;
        if (error || !user) return;
        const about = user.user_metadata || {}, text = value => typeof value === 'string' ? value.trim().slice(0, 160) : '';
        Object.assign(people[id] ||= {codes: []}, {name: text(about.full_name) || text(about.name), email: user.email || '', last_sign_in_at: user.last_sign_in_at || null});
      }));
    }
  } catch {console.warn('Partner names temporarily unavailable');}
  return people;
}
async function handle(req,res,params,deps={}) {
  const env=deps.env||process.env,db=deps.db||require('./inventory-db').inventoryDb();
  res.setHeader('Cache-Control','no-store');res.setHeader('Vary','Authorization');
  try {
    if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed.'});
    if(req.method==='POST' && (!isAllowedOrigin(req.headers.origin,env.SITE_URL)||String(req.headers['content-type']||'').split(';')[0]!=='application/json'))return res.status(403).json({error:'Request not allowed.'});
    const body=req.method==='POST'?parseBody(req.body):null;
    if(body?.action==='visit') {
      const p=await lookup(db,String(body.code||'').toUpperCase());
      if (p && env.CHECKOUT_RATE_LIMIT_SECRET && !readCookie(req.headers.cookie,env.CHECKOUT_RATE_LIMIT_SECRET)) {
        res.setHeader('Set-Cookie','ap_ref='+cookieToken(p.code,env.CHECKOUT_RATE_LIMIT_SECRET)+'; Max-Age='+config.cookie_days*86400+'; Path=/; Secure; HttpOnly; SameSite=Lax');
        if (measurableVisit(req.headers, body)) await optionalMetric(db, 'commerce_count_partner_start', {p_partner:p.customer_id});
      }
      return res.status(200).json({recorded:!!p});
    }
    if(params.get('partner')==='admin') {
      const admin=await require('./admin-auth').assertAdmin(req,{...deps,env,db});
      if(req.method==='POST') {
        if(body.action==='record_chargeback'){
          const invoice=body.invoice_id,reference=typeof body.reference==='string'?body.reference.trim():'';
          if(body.confirmed!==true||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invoice||'')||reference.length<8||reference.length>180)
            return res.status(400).json({error:'Confirm the chargeback and enter its invoice ID and processor reference.'});
          return res.status(200).json(checked(await db.rpc('commerce_reverse_partner_chargeback',{p_invoice:invoice,p_reference:reference})));
        }
        if(body.action==='set_status'){
          if(body.confirmed!==true||!/^[a-f0-9-]{36}$/i.test(body.partner_id||'')||!['active','suspended'].includes(body.status))
            return res.status(400).json({error:'Confirm the partner and the new status.'});
          return res.status(200).json({partner:checked(await db.rpc('commerce_partner_set_status',{p_partner:body.partner_id,p_status:body.status}))});
        }
        if(body.action==='read_bank'){if(!/^[a-f0-9-]{36}$/i.test(body.partner_id||'')||body.payout_purpose!==true)return res.status(400).json({error:'Confirm the partner and payout purpose.'});const value=checked(await db.rpc('commerce_partner_read_bank',{p_customer:body.partner_id}));return res.status(200).json({bank:value?require('./partner-bank').decrypt(value,body.partner_id,env):null});}
        const actor=admin.method==='session'?'admin:'+String(admin.actor_username||admin.username||'owner').slice(0,64):'admin-payout:legacy';
        return res.status(200).json(await payouts.adminAction(db,body,{env,fetchImpl:deps.fetchImpl||fetch,actor}));
      }
      if(params.has('month')){
        const month=params.get('month');
        if(!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month))return res.status(400).json({error:'Choose a month in YYYY-MM format.'});
        const from=new Date(month+'-01T00:00:00Z');
        const until=new Date(Date.UTC(from.getUTCFullYear(),from.getUTCMonth()+1,1));
        const fields=['id','partner_id','invoice_id','basis_cents','rate_bps','amount_cents','status','created_at'];
        const lines=[fields.join(',')];
        const csv=value=>'"'+String(value??'').replaceAll('"','""')+'"';
        const pageSize=500;
        for(let offset=0;;offset+=pageSize){
          const page=checked(await db.from('commerce_partner_commissions').select(fields.join(','))
            .gte('created_at',from.toISOString()).lt('created_at',until.toISOString()).order('id').range(offset,offset+pageSize-1));
          for(const row of page)lines.push(fields.map(field=>csv(row[field])).join(','));
          if(page.length<pageSize)break;
        }
        res.setHeader('Content-Type','text/csv; charset=utf-8');
        res.setHeader('Content-Disposition','attachment; filename="pure-commissions-'+month+'.csv"');
        return res.status(200).send(lines.join('\r\n')+'\r\n');
      }
      const rows=checked(await db.from('commerce_partners').select('customer_id,code,status,created_at').order('created_at',{ascending:false}).limit(200));
      const reports = rows.length ? await optionalMetric(db, 'commerce_partner_performance', {p_partners:rows.map(p => p.customer_id)}) : {};
      const people = rows.length ? await partnerPeople(db, rows.map(p => p.customer_id)) : {};
      const items=[];
      for(let offset=0;offset<rows.length;offset+=8){
        const group=await Promise.all(rows.slice(offset,offset+8).map(async p=>{
          checked(await db.rpc('commerce_refresh_partner',{p_customer:p.customer_id}));
          const [payoutOverview,summary,bank]=await Promise.all([
            payouts.overview(db,p.customer_id),
            db.rpc('commerce_partner_summary',{p_customer:p.customer_id}).then(checked),
            db.from('commerce_partner_banks').select('bank_name,account_type,country,last4,updated_at').eq('partner_id',p.customer_id).maybeSingle().then(checked)
          ]);
          return{...p,...people[p.customer_id],performance:reports?.[p.customer_id]||null,summary,bank,payout_preference:payoutOverview.preference,payouts:payoutOverview.batches};
        }));
        items.push(...group);
      }
      return res.status(200).json({partners:items,terms:config,...cryptoPayout.availability(env)});
    }
    const token=/^Bearer ([A-Za-z0-9._~-]{20,8192})$/.exec(req.headers.authorization||'');
    if(!token)return res.status(401).json({error:'Sign in to access your partner dashboard.'});
    const a=await db.auth.getUser(token[1]),u=a.data?.user;
    if(a.error||!u?.email_confirmed_at)return res.status(401).json({error:'Verify your email to join.'});
    if(req.method==='POST') {
      await (deps.rateLimit||enforceRateLimit)(db,'partner-settings:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);
      if(body.action==='add_code')return res.status(200).json(checked(await db.rpc('commerce_partner_add_code',{p_customer:u.id,p_code:customCode(body.code)})));
      if(body.action==='save_bank'){const bank=require('./partner-bank'),value=bank.normalize(body);checked(await db.rpc('commerce_partner_save_bank',{p_customer:u.id,p_encrypted:bank.encrypt(value,u.id,env),p_masked:bank.masked(value)}));return res.status(200).json({bank:bank.masked(value)});}
      if(body.action==='save_payout_preference')return res.status(200).json(await payouts.savePreference(db,u.id,body,config.version));
      if(body.action!=='join'||body.accepted!==true||body.terms_version!==config.version)return res.status(400).json({error:'Review and accept the partner terms.'});
      await (deps.rateLimit||enforceRateLimit)(db,'partner-join:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);
      const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const code=body.code?customCode(body.code):'AP-'+Array.from(randomBytes(12),x=>alphabet[x%alphabet.length]).join('');
      const account=checked(await db.rpc('commerce_join_partner',{p_customer:u.id,p_code:code,p_terms:config.version}));
      await require('./affiliate-invite').joined(db,req.headers.cookie);
      return res.status(200).json(account);
    }
    checked(await db.rpc('commerce_refresh_partner',{p_customer:u.id}));
    const partner=checked(await db.from('commerce_partners').select('code,status,created_at,terms_version').eq('customer_id',u.id).maybeSingle());
    const events=partner?checked(await db.from('commerce_partner_commissions').select('id,invoice_id,basis_cents,rate_bps,amount_cents,status,eligible_at,created_at,payout_reference').eq('partner_id',u.id).order('created_at',{ascending:false}).limit(200)):[];
    const summary=partner?checked(await db.rpc('commerce_partner_summary',{p_customer:u.id})):null;
    const codes=partner?checked(await db.from('commerce_partner_codes').select('code,created_at').eq('partner_id',u.id).order('created_at',{ascending:true})):[];
    const bank=partner?checked(await db.from('commerce_partner_banks').select('bank_name,account_type,country,last4,updated_at').eq('partner_id',u.id).maybeSingle()):null;
    const reports = partner ? await optionalMetric(db, 'commerce_partner_performance', {p_partners:[u.id]}) : null;
    const payoutOverview=partner?await payouts.overview(db,u.id):{preference:null,batches:[]};
    return res.status(200).json({partner,codes,performance:reports?.[u.id] || null,bank,bank_setup_available:/^[a-f0-9]{64}$/i.test(env.PARTNER_BANK_ENCRYPTION_KEY||''),events,summary,terms:config,
      payout_preference:payoutOverview.preference,payouts:payoutOverview.batches,...cryptoPayout.availability(env)});
  }catch(e){return res.status(e.status||503).json({error:e.expose===true||[400,409,429].includes(e.status)?e.message:'Partner records could not be loaded. Please retry.'});}
}
module.exports={handle,measurableVisit,partnerPeople,referral,lookup,guestAttribution,readCookie,cookieToken,CODE,customCode,isReferralCode};
