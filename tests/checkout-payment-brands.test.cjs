'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const js=fs.readFileSync('checkout-reference.js','utf8');
test('hosted checkout restores wallet artwork without inventing native wallet or bank collection',()=>{
 for(const asset of ['apple-mark-clean.svg','google-g-clean.svg'])assert.ok(js.includes(asset));
 for(const name of ['ApplePaySession','google.payments.api','chase-reference.png','bofa-reference.png','wf-reference.png','No Fees!'])assert.equal(js.includes(name),false);
 assert.match(js,/Cards|cards/);assert.match(js,/digital wallets depend on your country, device and provider eligibility/);
});
test('new checkout offers Card, configured native USDC and configured Interac without collecting raw card data',()=>{
 assert.match(js,/\['card',\.\.\.\(availableMethods\('crypto'\)\.length\?\['crypto'\]:\[\]\),\.\.\.\(paymentMethods\.some\(m=>paymentKind\(m\)==='interac'\)\?\['interac'\]:\[\]\)\]/);
 assert.match(js,/window\.DirectCheckout\.methodForVisit\(m\)&&m\.active!==false/);
 assert.match(js,/availableMethods=kind=>[\s\S]*?paymentMethods\.filter\(m=>paymentKind\(m\)===kind&&Array\.isArray\(m\.countries\)&&m\.countries\.includes\(shippingCountry\(\)\)\)/);
 assert.match(js,/Interac e-Transfer/);assert.match(js,/Your final total is shown before you place the order/);
 assert.doesNotMatch(js,/Interac e-Transfer \(CAD\)|Your final CAD total/);
 assert.doesNotMatch(js,/Card number|Card code|CVC|Link a new bank account|ByteNFT/);
 assert.match(js,/openHostedPayment/);assert.match(js,/SETUP PENDING/);
});
