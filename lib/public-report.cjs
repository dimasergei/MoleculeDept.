'use strict';

const {validReport} = require('../supplier-coas.js');
const {reports} = require('../data/supplier-coas.json');

const maxBytes = 4 * 1024 * 1024;
const signature = Buffer.from('%PDF-');
const pdfFiles = new Map();

// Only published supplier records can supply a URL. Never construct a path
// from request data or forward caller headers, cookies or credentials.
for (const row of reports) {
  if (!validReport(row) || (row.document_type && row.document_type !== 'pdf') ||
      !/^[a-z0-9-]+$/.test(row.id)) continue;
  const url = new URL(row.document_url);
  if (url.href !== row.document_url || url.search || url.hash) continue;
  const accepted =
    (url.origin === 'https://pub-82f90d490a8048aa9629f0ae3ea6f567.r2.dev' && /^\/COA\/[^/]+\.pdf$/.test(url.pathname)) ||
    (url.origin === 'https://api.purityanalytics.com' && /^\/verify\/coa\/coa_[0-9a-f]{32}\/pdf$/.test(url.pathname));
  if (accepted) pdfFiles.set(row.id, pdfFiles.has(row.id) ? null : url.href);
}

async function readPdf(url) {
  const response = await fetch(url, {
    method:'GET', headers:{Accept:'application/pdf'}, redirect:'error',
    credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(9000)
  });
  if (response.status !== 200 || response.redirected || (response.url && response.url !== url) ||
      !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('Report unavailable');
  }
  // Inspect the decoded stream as well. Content-Length can be omitted or
  // describe compressed bytes. Never send a partial file to the viewer.
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > maxBytes) throw new Error('Report too large');
    chunks.push(chunk);
  }
  const pdf = Buffer.concat(chunks, length);
  if (!pdf.subarray(0,signature.length).equals(signature)) throw new Error('Invalid PDF');
  return pdf;
}

async function handle(req,res,params) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  if (req.method !== 'GET') {
    res.setHeader('Allow','GET');
    return res.status(405).end();
  }
  if (params.size !== 1) return res.status(400).end();
  const id = params.get('report_file');
  const url = pdfFiles.get(id);
  if (!url) return res.status(404).end();

  let pdf;
  try {
    pdf = await readPdf(url);
  } catch (error) {
    return res.status(error?.name === 'TimeoutError' ? 504 : 502).end();
  }
  res.setHeader('Cache-Control','public, max-age=60, s-maxage=300, must-revalidate');
  res.setHeader('Content-Type','application/octet-stream');
  res.setHeader('Content-Disposition','attachment; filename="report-'+id+'.pdf"');
  res.setHeader('Content-Length',String(pdf.length));
  return res.status(200).end(pdf);
}
module.exports={handle};
