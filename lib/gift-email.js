'use strict';
const brand = require('../config/brand.json');
const html=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
module.exports=function giftEmail(row,origin,reference){
 const design=['ocean','iris','ruby','graphite'].includes(row.payment?.design)?row.payment.design:'ocean';
 const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:row.amount_cents%100?2:0}).format(row.amount_cents/100);
 const url=html(origin)+'/gift-cards?cards=1';
 return `<!doctype html><html lang="en"><body style="margin:0;padding:24px 10px;background:#fff;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif">
 <table role="presentation" width="100%" style="margin:auto;max-width:540px;border-spacing:0;text-align:center">
 <tr><td style="padding:18px 0;font-size:20px;font-weight:600;letter-spacing:-.5px">${html(brand.name)} Gift Card</td></tr>
 <tr><td><img src="${html(origin)}/images/studio/gift-${design}.jpg" width="540" style="width:100%;display:block;border-radius:22px" alt="${html(brand.name)} Gift Card"></td></tr>
 <tr><td style="padding:20px;word-break:break-word">
 <p style="font-size:34px;font-weight:600;letter-spacing:-1.1px;margin:5px 0 18px">${dollars} USD</p>
 ${row.recipient_name?'<p style="font-size:18px">For '+html(row.recipient_name)+'</p>':''}
 ${row.note?'<p style="font-size:19px;line-height:1.45">“'+html(row.note).replace(/\r?\n/g,'<br>')+'”</p>':''}
 <p style="font-size:16px;line-height:1.48">Sign in with this email address to claim your gift as store credit.</p>
 <a href="${url}" style="display:inline-block;margin:10px 0 26px;padding:15px 25px;border-radius:32px;background:#0071e3;color:white;font-size:17px;text-decoration:none">View gift card</a>
 <p style="font-size:12px;color:#606065">Gift reference ${html(reference)}</p></td></tr></table></body></html>`;
};
