'use strict';

// Trustpilot, once the store has a profile there. config/reviews.json is empty
// until then, and with nothing in it no page or email mentions Trustpilot.
// "profile" turns on the invitation in the order confirmation. The business unit
// ID, from the widget code Trustpilot gives the owner, turns on the widget.
const saved = require('../config/reviews.json').trustpilot;
const {escapeHtml} = require('./order-email-layout');

const profileOf = settings => /^https:\/\/www\.trustpilot\.com\/review\/[a-z0-9.-]+$/.test(settings.profile) ? settings.profile : '';

// The same words go to every customer, whatever we think they will say. Nothing is offered for a review.
function invitation(settings = saved) {
  const profile = profileOf(settings);
  if (!profile) return null;
  const url = profile.replace('/review/', '/evaluate/');
  const text = 'When your order has arrived, tell other laboratories how it went. Good or bad, every review helps.';
  return {url, text: `${text} Review us on Trustpilot: ${url}`,
    html: `<p data-review-invitation style="margin:24px 0 0;color:#444444;">${escapeHtml(text)} <a href="${escapeHtml(url)}" style="color:#111111;text-decoration:underline;">Review us on Trustpilot</a></p>`};
}
// Trustpilot draws the stars and the count itself. We never write either.
function widget(settings = saved) {
  const profile = profileOf(settings), {business_unit_id: unit, template_id: template} = settings;
  if (!profile || !/^[a-f0-9]{24}$/.test(unit) || !/^[a-f0-9]{24}$/.test(template)) return '';
  return `<section class="lab-section lab-reviews"><h2>Reviews</h2><div class="trustpilot-widget" data-locale="en-US" data-template-id="${template}" data-businessunit-id="${unit}" data-style-height="52px" data-style-width="100%"><a href="${profile}" target="_blank" rel="noopener">Read our reviews on Trustpilot</a></div>
<script async src="https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js"></script></section>`;
}
module.exports = {invitation, widget};
