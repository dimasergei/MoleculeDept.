'use strict';
const fs = require('node:fs');
const path = require('node:path');
const route = '/downloads/research/lot-code-pair-audit.html';
const title = 'Can you join records on a lot number alone?';
const description = 'Change the matching rule on 87 public records. Compare blank codes, exact text and product IDs, then reproduce the counts in Python.';

function summarize(rows) {
  const codes = new Map();
  const ids = new Set();
  for (const [id, product, code] of rows) {
    if (!id || ids.has(id) || !product || typeof code !== 'string') throw Error('Invalid record in join exercise');
    ids.add(id);
    if (!codes.has(code)) codes.set(code, new Map());
    const products = codes.get(code);
    products.set(product, (products.get(product) || 0) + 1);
  }
  const pairs = n => n * (n - 1) / 2;
  const blanks = [];
  const groups = [];
  for (const [code, products] of codes) {
    const counts = [...products.values()];
    const n = counts.reduce((a,b) => a+b,0);
    if (!code) blanks.push(n);
    else if (n > 1) groups.push({code, n, matches:pairs(n), same:counts.reduce((a,b)=>a+pairs(b),0)});
  }
  groups.sort((a,b) => b.n-a.n);
  return {
    groups, blank:blanks[0] || 0, blankPairs:pairs(blanks[0] || 0),
    matches:groups.reduce((sum,g)=>sum+g.matches,0),
    same:groups.reduce((sum,g)=>sum+g.same,0)
  };
}

const python = `import csv
from itertools import combinations

with open("supplier-lot-index-2026-12-16.csv", encoding="utf-8-sig", newline="") as f:
    rows = list(csv.DictReader(f))
assert len(rows) == len({r["report_id"] for r in rows}) == 87
pairs = [(a, b) for a, b in combinations(rows, 2)
         if a["lot_text"] == b["lot_text"]]
known = [(a, b) for a, b in pairs if a["lot_text"]]
same = [(a, b) for a, b in known if a["product_id"] == b["product_id"]]
print(len(pairs), len(known), len(same))
print("Different product IDs", len(known) - len(same))`;

function writeAudit(out, table, csv, origin) {
  if (table[0].slice(0,3).join() !== 'report_id,product_id,lot_text') throw Error('Unexpected join keys');
  const {groups, blank, blankPairs, matches, same} = summarize(table.slice(1));
  if (table.length !== 88 || blank !== 13 || matches !== 228 || same !== 3 ||
      groups.map(g=>g.n).join() !== '16,15,3') throw Error('Review the dated join exercise');
  const filename = path.join(out, route);
  const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const choices = [
    ['Treat blanks as equal', matches + blankPairs, 'The 13 empty fields add 78 pairs with no recorded code. A missing value supplies no evidence of a match.'],
    ['Match nonblank codes', matches, '225 of these pairs have different product IDs. A repeated lot code alone is a poor key for linking these records.'],
    ['Also match product IDs', same, 'Three pairs share both fields. Check the issuer and original documents before drawing any conclusion about batch identity.']
  ];
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Pure Labs</title>
<link rel="canonical" href="${origin + route}">
<meta name="description" content="${description}">
<style>
*{box-sizing:border-box}body{margin:auto;padding:36px 22px;max-width:804px;color:#142120;font:17px/1.55 system-ui,sans-serif}
header,footer{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;justify-content:space-between;font-size:14px}
header{border-bottom:1px solid #cbd5d3;padding-bottom:16px}h1,h2{letter-spacing:-.04em;line-height:1.07}
h1{font-size:clamp(35px,6vw,56px);max-width:19ch;margin:38px 0 16px}h2{margin-top:40px}
a{color:#005e55;text-underline-offset:3px}fieldset{min-width:0;margin:28px 0;padding:0;border:none}
legend{font-weight:650;padding:0 0 10px}input{width:18px;height:18px;margin:0 8px 0 0;vertical-align:middle;accent-color:#006558}
label{display:inline-block;width:calc(100% - 30px);padding:9px 0;cursor:pointer}input:checked+label{color:#005b50;font-weight:650}
article{display:none;background:#ebf6f2;padding:24px;margin-top:12px;border-radius:18px}
#r0:checked~.c0,#r1:checked~.c1,#r2:checked~.c2{display:block}
strong{font-size:48px;letter-spacing:-.04em;line-height:1}article p{margin:12px 0 0}
meter{display:block;width:100%;height:22px;margin-top:10px;accent-color:#006558}
table{border-collapse:collapse;width:100%;font-size:clamp(13px,2vw,16px);font-variant-numeric:tabular-nums}
td,th{text-align:right;border-bottom:1px solid #d3dcd9;padding:11px 4px}th:first-child{text-align:left}tfoot{font-weight:700}
details{margin:24px 0}summary{cursor:pointer;color:#005e55;font-weight:600}pre{background:#132522;color:white;overflow:auto;padding:18px;font-size:14px;border-radius:10px}
footer{border-top:1px solid #cbd5d3;margin-top:36px;padding-top:16px;color:#455752}
@media print{article{display:block;break-inside:avoid}pre{white-space:pre-wrap;color:black;background:white}input,label,legend{display:none}}
</style></head><body>
<header><b>Pure Labs</b><span>Data quality exercise · December 22, 2026</span></header>
<main><h1>${title}</h1>
<p>Two supplier reports show the same lot code. Are they about the same product? In this sample, matching nonblank codes produces <b>228 pairs</b>. In <b>225</b> of them, the product IDs differ.</p>
<fieldset><legend>Choose a matching rule</legend>
${choices.map(([label],i)=>`<input id="r${i}" name="rule" type="radio"${i===1?' checked':''}><label for="r${i}">${label}</label>`).join('\n')}
${choices.map(([label,n,text],i)=>`<article class="c${i}" aria-live="polite"><strong>${n}</strong> candidate pairs<meter aria-label="${label}" max="306" value="${n}"></meter><p>${text}</p></article>`).join('\n')}
</fieldset>
<h2>Where the pairs come from</h2>
<p>Start with the <a href="${origin + csv}" download>87 supplier reports in the CSV</a> dated December 16, 2026. Compare each report with every other report once. A code on 16 reports makes 16 × 15 ÷ 2 = 120 pairs. Dividing by two avoids counting both A–B and B–A.</p>
<table aria-label="Pair counts for each repeated, nonblank lot code"><thead><tr><th>Lot code</th><th>Reports</th><th>Pairs</th><th>Same<br>product ID</th></tr></thead><tbody>
${groups.map(g=>`<tr><th scope="row">${escape(g.code)}</th><td>${g.n}</td><td>${g.matches}</td><td>${g.same}</td></tr>`).join('\n')}
</tbody><tfoot><tr><th scope="row">Total</th><td>34</td><td>228</td><td>3</td></tr></tfoot></table>
<p>Another 40 reports have unique codes. The remaining 13 have no recorded code. Treating two empty strings as equal adds 13 × 12 ÷ 2 = 78 pairs, bringing the total to 306.</p>
<details><summary>Reproduce all three counts in Python</summary><p>Download the CSV above and run this code in the same folder using Python 3. It compares exact text and ignores the precomputed classification.</p><pre tabindex="0"><code>${escape(python)}</code></pre></details>
<h2>What can a match establish?</h2>
<p>The unit here is a pair of reports. One report can contribute to many pairs. This is why 225 out of 228 cannot be read as a percentage of reports or an error rate for the industry.</p>
<p>Even matching both fields cannot establish a shared production batch. These supplier references describe submitted samples. None is linked to Pure inventory or fulfilled orders.</p>
<p><a href="${origin}/research-documentation/report-traceability#repeated-lot-codes">Read the original report-level analysis</a> · <a href="${origin}/downloads/research/supplier-report-links.json">Check the source records</a></p>
</main><footer>Pure Labs is a commercial research supplier. AI assisted with this exercise. Laboratory research only. Not for human or animal use.</footer>
</body></html>`;
  fs.mkdirSync(path.dirname(filename),{recursive:true});
  fs.writeFileSync(filename,html);
}
module.exports = {route, writeAudit, summarize};
