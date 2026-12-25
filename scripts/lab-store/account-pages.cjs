'use strict';

// The signed-in area: static pages that client/account.js fills in. They hold no
// customer data themselves and stay out of search.
const {support} = require('../../config/brand.json');
const terms = require('../../config/conversion.json').partner;
const states = require('../../nextzy-app/lib/us-states.json');

const secret = (label, autocomplete, length) => `<label>${label}<span class="lab-secret"><input name="password" type="password" autocomplete="${autocomplete}" required ${length}><button type="button" data-show aria-label="Show password">Show</button></span></label>`;
const email = label => `<label>${label}<input name="email" type="email" autocomplete="email" required maxlength="254"></label>`;
const problem = '<p class="lab-problem" role="alert" data-problem></p>';
const trap = '<label class="lab-trap" aria-hidden="true">Leave blank<input name="website" tabindex="-1" autocomplete="off"></label>';
const noscript = `<noscript><p>Turn on JavaScript to use your account, or email ${support}.</p></noscript>`;
const sent = `<div data-sent hidden><p>The link works once, for one hour. If you do not see the email, check your spam folder.</p><p class="lab-actions"><button class="lab-button" type="button" data-again>Send it again</button><button class="lab-button lab-plain" type="button" data-other>Use a different email</button></p><p role="status" data-again-status></p></div>`;

// One vial on the store color beside the form, as on a product page.
const sheet = (view, picture, heading, text, body) => `<div class="lab-entry" data-account="${view}"><div class="lab-entry-art" aria-hidden="true"><img src="${picture}" alt="" width="600" height="1200" loading="lazy"></div>
<section class="lab-form"><h1 tabindex="-1">${heading}</h1><p data-status role="status">${text}</p>${body}${noscript}</section></div>`;

const login = picture => sheet('login', picture, 'Sign in', 'Use the email address your orders go to.', `<form data-login>${email('Email')}${secret('Password', 'current-password', 'maxlength="72"')}
<p><a href="/account/password">Forgot your password?</a></p>${problem}<button class="lab-button">Sign in</button></form>
<div class="lab-or" data-google hidden><p>or</p><button class="lab-button lab-plain" type="button">Continue with Google</button></div>
<p class="lab-switch">New here? <a href="/account/signup" data-create>Create a login</a></p>`);

const signup = picture => sheet('signup', picture, 'Create a login', 'Enter your work email. We will send you a link to choose a password.', `<form data-link>${email('Work email')}
<label class="lab-check"><input type="checkbox" name="research" required><span>I am 21 or older, and the materials are for laboratory research only.</span></label>${trap}${problem}<button class="lab-button">Email me a link</button></form>${sent}
<p class="lab-switch">Already have a login? <a href="/account/login" data-signin>Sign in</a></p>`);

const password = picture => sheet('password', picture, 'Your password', 'Opening…', `<form data-password hidden>${secret('New password', 'new-password', 'minlength="12" maxlength="72"')}${problem}<button class="lab-button">Save password</button></form>
<form data-link hidden>${email('Email')}${trap}${problem}<button class="lab-button">Email me a link</button></form>${sent}
<p class="lab-switch"><a href="/account/login">Back to sign in</a></p>`);

const field = (label, name, attrs) => `<label>${label}<input name="${name}" ${attrs}></label>`;
const overview = () => `<div data-account="overview"><section class="lab-intro"><h1>Your account</h1><p data-status role="status">Loading your account…</p><p class="lab-actions" data-actions></p>${noscript}</section>
<div data-signed-in hidden><section class="lab-band lab-standing" data-lab aria-live="polite"><p>Checking your lab account…</p></section>
<section class="lab-section"><div class="lab-heading"><h2>Orders</h2><a href="/subscriptions">Monthly orders</a></div><ul class="lab-orders" data-orders></ul><p data-orders-status role="status">Loading your orders…</p></section>
<section class="lab-section lab-split lab-soft"><div><h2>Your details</h2><p>Checkout starts with these, so you only type them once.</p></div><form class="lab-form" data-details>
<div class="lab-pair">${field('First name', 'first_name', 'autocomplete="given-name" maxlength="60"')}${field('Last name', 'last_name', 'autocomplete="family-name" maxlength="60"')}</div>
<div class="lab-pair">${field('Organization', 'organization', 'autocomplete="organization" maxlength="180"')}${field('Phone', 'phone', 'type="tel" autocomplete="tel" maxlength="40"')}</div>
${field('Delivery address', 'line1', 'autocomplete="address-line1" maxlength="180"')}${field('Apartment, suite, floor', 'line2', 'autocomplete="address-line2" maxlength="180"')}
<div class="lab-pair lab-three">${field('City', 'city', 'autocomplete="address-level2" maxlength="80"')}<label>State<select name="region" autocomplete="address-level1"><option value="">Choose</option>${Object.entries(states).map(([code, name]) => `<option value="${code}">${name}</option>`).join('')}</select></label>${field('ZIP code', 'postal_code', 'autocomplete="postal-code" inputmode="numeric" maxlength="10"')}</div>
<button class="lab-button">Save details</button><p role="status" data-problem></p></form></section>
<section class="lab-section lab-split"><div><h2>Sign-in</h2></div><p class="lab-actions"><a class="lab-button lab-plain" href="/account/password">Change password</a><button class="lab-button lab-plain" type="button" data-signout>Sign out</button></p></section>
<section class="lab-section lab-split lab-soft"><div><h2>Affiliate program</h2></div><div><p>Earn ${terms.first_order_bps / 100}% when a laboratory you send places its first order.</p><p class="lab-actions"><a class="lab-button lab-plain" href="/account/partner">Partner account</a></p></div></section></div></div>`;

const order = () => `<div class="lab-pay" data-account="order"><section><h1>Your order</h1><p class="lab-pay-status" data-status role="status">Opening your order…</p>${noscript}<div class="lab-actions" data-actions></div><p role="alert" data-note></p>
<dl class="lab-facts" data-facts hidden></dl><p class="lab-switch"><a href="/account">All orders</a> <a href="mailto:${support}">Ask about this order</a></p></section>
<aside class="lab-summary" data-summary hidden aria-label="Order summary"><h2>Order summary</h2><p></p><ul></ul><dl></dl></aside></div>`;

const choose = (label, name, options, attrs = '') => `<label>${label}<select name="${name}"${attrs}>${options}</select></label>`;
const ledger = (label, head, name) => `<div class="lab-scroll" tabindex="0" role="region" aria-label="${label}" hidden><table><thead><tr>${head.map(cell => `<th scope="col">${cell}</th>`).join('')}</tr></thead><tbody data-${name}></tbody></table></div><p data-no-${name}>None yet.</p>`;
const partner = () => `<div data-account="partner"><section class="lab-intro"><h1>Partner account</h1><p data-status role="status">Loading your partner account…</p><p class="lab-actions" data-actions></p>${noscript}</section>
<section class="lab-section lab-split" data-joining hidden><div><h2>Join the affiliate program</h2><p>You earn ${terms.first_order_bps / 100}% of a customer’s first order and ${terms.repeat_order_bps / 100}% of every order after that. See <a href="/affiliates">how the program works</a>.</p></div><form class="lab-form" data-join><label>Your code (optional)<input name="code" minlength="3" maxlength="24" pattern="[A-Za-z0-9][A-Za-z0-9_\\-]+" title="3 to 24 letters, numbers, hyphens or underscores" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><p class="lab-fine">Customers can type it at checkout. Leave it empty and we choose one.</p>
<label class="lab-check"><input type="checkbox" name="accepted" required><span>I am 21 or older and accept the <a href="/partner-terms">partner terms</a>.</span></label>
<label class="lab-check"><input type="checkbox" name="conduct" required><span>I will say that I earn a commission, and never suggest use in people or animals.</span></label><button class="lab-button">Join</button><p role="status" data-note></p></form></section>
<div data-partner hidden><section class="lab-section lab-split lab-soft" data-sharing><div><h2>Your link</h2><p>When someone opens it and places a first order within 30 days, that order and later ones earn you commission. Say that you earn a commission wherever you post it, and never make claims about human use.</p></div>
<div class="lab-form"><form class="lab-form" data-share><div class="lab-pair">${choose('Opens on', 'page', '')}${choose('Code', 'code', '')}</div><label>Link<input name="link" readonly></label><p class="lab-actions"><button class="lab-button">Copy link</button><button type="button" class="lab-button lab-plain" data-post>Copy link with disclosure</button></p><p role="status" data-note></p></form>
<form class="lab-form" data-codes><label>Add another code<input name="new_code" required minlength="3" maxlength="24" pattern="[A-Za-z0-9][A-Za-z0-9_\\-]+" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><button class="lab-button lab-plain">Add code</button><p role="status" data-note></p></form></div></section>
<section class="lab-section lab-split"><div><h2>Your rates</h2><p>Commission counts the product total after discounts, without shipping and tax. The <a href="/partner-terms">partner terms</a> have the details.</p></div><dl class="lab-facts" data-rates></dl></section>
<section class="lab-section lab-split"><div><h2>Balance</h2><p>Commission from delivered orders is ready on the first of the next month. We pay balances of $100 or more once a month.</p></div><dl class="lab-facts" data-balance></dl></section>
<section class="lab-section lab-split"><div><h2>Last 30 days</h2></div><dl class="lab-facts" data-performance></dl></section>
<section class="lab-section lab-split lab-soft"><div><h2>How you are paid</h2><p data-method></p></div><form class="lab-form" data-payout hidden>${choose('Method', 'method', '')}
<fieldset data-for="bank"><legend class="lab-sr">Bank account</legend><div class="lab-pair">${field('Name on the account', 'holder', 'required autocomplete="name" minlength="2" maxlength="120"')}${field('Phone', 'phone', 'type="tel" required autocomplete="tel" minlength="7" maxlength="40"')}</div>
${field('Address on the account', 'address', 'required autocomplete="street-address" minlength="5" maxlength="300"')}
<div class="lab-pair">${field('Bank name', 'bank_name', 'required autocomplete="off" minlength="2" maxlength="120"')}${choose('Account type', 'account_type', '<option value="checking">Checking</option><option value="savings">Savings</option>')}</div>
${field('Routing number', 'routing_number', 'required inputmode="numeric" autocomplete="off" pattern="[0-9]{9}" title="Nine digits" maxlength="9"')}
<div class="lab-pair">${field('Account number', 'account_number', 'required inputmode="numeric" autocomplete="off" pattern="[0-9]{4,17}" title="4 to 17 digits" maxlength="17"')}${field('Account number again', 'confirm_account', 'required inputmode="numeric" autocomplete="off" pattern="[0-9]{4,17}" title="4 to 17 digits" maxlength="17"')}</div></fieldset>
<fieldset data-for="usdc_polygon" hidden disabled><legend class="lab-sr">USDC wallet</legend>${field('Wallet address on Polygon', 'wallet', 'required autocomplete="off" spellcheck="false" pattern="0x[0-9a-fA-F]{40}" title="0x and 40 characters"')}${field('Wallet address again', 'confirm_wallet', 'required autocomplete="off" spellcheck="false" pattern="0x[0-9a-fA-F]{40}" title="0x and 40 characters"')}</fieldset>
<label class="lab-check"><input type="checkbox" name="agree" required><span>I can receive money here, and I accept the <a href="/partner-terms">partner terms</a> for my payouts.</span></label><button class="lab-button">Save</button><p role="status" data-note></p><p class="lab-fine">Account numbers are encrypted. We only show the last four digits.</p></form></section>
<section class="lab-section"><h2>Commissions</h2>${ledger('Commissions', ['Date', 'Product sales', 'Rate', 'Commission', 'Status'], 'commissions')}</section>
<section class="lab-section"><h2>Payouts</h2>${ledger('Payouts', ['Date', 'Amount', 'Method', 'Reference', 'Status'], 'payouts')}</section></div></div>`;

// Vials whose label reads well at this size.
const accountPages = products => {
  const picture = id => products.find(product => product.id === id).variants.at(-1).image;
  return [
    {path: '/account', title: 'Your Account', description: 'Your orders, lab account and delivery details.', body: overview()},
    {path: '/account/login', title: 'Sign In', description: 'Sign in to your account.', body: login(picture('ghk-cu'))},
    {path: '/account/signup', title: 'Create a Login', description: 'Create a login with your work email.', body: signup(picture('bpc-157'))},
    {path: '/account/password', title: 'Choose a Password', description: 'Choose a new password for your login.', body: password(picture('semax'))},
    {path: '/account/partner', title: 'Partner Account', description: 'Your partner link, commission and payouts.', body: partner(), script: 'partner'},
    {path: '/account/purchases', title: 'Your Order', description: 'One order, its payment and its delivery.', body: order()}
  ];
};
module.exports = {accountPages};
