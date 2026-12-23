'use strict';
// Answers shown below the product rails. Shipping, returns, volume pricing and
// gift card details follow their published policy pages, so update both.
const records=[
 ['What does the label show?','Check the printed identity and quantity against the selected format. Package images are illustrative. <a href="/#catalog">Browse the catalog</a>'],
 ['How can I check a report?','Match the product, quantity and lot number to the record. Supplier reports apply to the sample tested. They do not verify an individual order. <a href="/coas">Find a report</a>'],
 ['Where can I get help?','For a missing record, a label discrepancy or a question about an order, <a href="/customer-care">contact Pure</a>.']
];
const catalog=[
 ['What do the sizes mean?','A vial size is the labeled amount in one vial. For a blend, check whether the label gives one total or an amount for each component. Capsule listings show the capsule count and the amount in each capsule. Sprays, pens and creams list the amount or volume for each container, and some are also sold in packs.'],
 ['Can I combine sizes for volume pricing?','Yes. Different strengths of the same compound count toward one tier, starting at 10 units. Different compounds are counted separately. The percentages apply to the bulk list in the builder, which can differ from regular prices, so compare the final totals. <a href="/volume-pricing">See volume pricing</a>']
];
const ordering=[
 ['How long does delivery take?','U.S. orders ship from within the United States. Canadian orders are prepared in Waterloo, Ontario, typically within 1–3 business days after payment is confirmed, and transit is estimated at 3–7 business days after dispatch. Weekends, holidays and carrier delays can affect timing. <a href="/shipping-policy">Read the shipping policy</a>'],
 ['When is shipping free?','Economy and standard shipping in the U.S. and Canada, plus U.S. express, are free on eligible merchandise from US$100 or CA$150 after discounts. Checkout shows the services and rates for your address.'],
 ['Can I return an order?','Request a refund within 7 calendar days of receipt for unused, unopened products in their original packaging. Sale items are among the exclusions. If something arrives damaged or incorrect, contact us within 48 hours. <a href="/refund-policy">Read the refund policy</a>']
];
const giftCards=[
 ['How does a Pure Gift Card arrive?','By email, after payment is confirmed or on the delivery date you choose, whichever is later. You can pick a design, add a message and set a date within 28 days. Check the recipient’s email address before paying, because they need it to claim the gift.'],
 ['How is a gift card used?','The recipient signs in with the email that received the gift and claims it as store credit. The credit applies to eligible checkouts in U.S. dollars, and any unused balance stays in the account. Amounts run from $25 to $1,000 USD. <a href="/gift-cards">Choose a gift card</a>']
];
const help=(title,items)=>'<section class="family-help"><div class="family-wrap"><h2>'+title+'</h2>\n '+
 items.map(([question,answer])=>'<details name="answers"><summary>'+question+'</summary><p>'+answer+'</p></details>').join('\n ')+'</div></section>';
module.exports={help,records,catalog,ordering,giftCards};
