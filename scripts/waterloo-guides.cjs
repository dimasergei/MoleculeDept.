'use strict';
function enhance(doc) {
  if (doc.querySelector('link[rel="canonical"]')?.href !== 'https://getpurelabs.com/local') throw Error('Unexpected Waterloo page');
  const box=doc.querySelector('#local-questions-title').closest('section');
  if (box.querySelector('#waterloo-records')) return;
  box.insertAdjacentHTML('beforeend', `<details id="waterloo-records"><summary>How can a Waterloo lab verify a BPC-157 report?</summary><p>Ask for the lot assigned to the shipment and the corresponding certificate. Check the material name as well as the lot. For example, the same code appears on two different samples in our <a href="/research-documentation/bpc-157-vs-tb-500#sample-reports">BPC-157 and TB-500 report comparison</a>. Record the report ID and the lot on the package separately.</p></details>
<details id="waterloo-receiving"><summary>Does PURE offer local pickup in Waterloo?</summary><p>No. PURE ships by carrier from Waterloo, Ontario. For a lab or campus address, confirm the receiving department, delivery address and any receiving hours. See the <a href="/delivery/ontario/kitchener-waterloo">Kitchener–Waterloo receiving guide</a> and <a href="/research-documentation/storage-records-for-research-peptides#report-date-and-expiry">how to read dates on the paperwork</a>.</p></details>`);
  const source=doc.querySelector('script[type="application/ld+json"]');
  const data=JSON.parse(source.textContent);
  const faq=data['@graph'].find(n=>n['@type']==='FAQPage');
  faq.mainEntity=[...box.querySelectorAll('details')].map(d=>({
    '@type':'Question',name:d.querySelector('summary').textContent.trim(),
    acceptedAnswer:{'@type':'Answer',text:d.querySelector('p').textContent.trim()}
  }));
  faq.dateModified='2026-12-16';
  source.textContent=JSON.stringify(data).replaceAll('<','\\u003c');
}
module.exports={enhance};
