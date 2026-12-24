'use strict';

// Tells Bing and the other IndexNow engines which pages changed. ChatGPT and
// Copilot search with Bing. Run it once a release is live:
//   node scripts/lab-store/announce.cjs          pages dated today
//   node scripts/lab-store/announce.cjs --all    every page
const {origin, indexNowKey: key} = require('../../config/brand.json');

const listed = xml => [...xml.matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)</g)].map(([, address, date]) => ({address, date}));

async function announce({everything = false, today = new Date().toISOString().slice(0, 10), send = fetch} = {}) {
  const keyLocation = `${origin}/${key}.txt`, live = await send(keyLocation);
  if (!live.ok || (await live.text()).trim() !== key) throw Error('The key file is not live yet: ' + keyLocation);
  const pages = listed(await (await send(origin + '/sitemap.xml')).text()), urlList = pages.filter(page => everything || page.date === today).map(page => page.address);
  if (!urlList.length) return {sent: 0};
  const answer = await send('https://api.indexnow.org/indexnow', {method: 'POST', headers: {'Content-Type': 'application/json; charset=utf-8'}, body: JSON.stringify({host: new URL(origin).host, key, keyLocation, urlList})});
  if (!answer.ok) throw Error(`IndexNow answered ${answer.status}: ${(await answer.text()).slice(0, 200)}`);
  return {sent: urlList.length};
}
module.exports = {announce};
if (require.main === module) announce({everything: process.argv.includes('--all')}).then(({sent}) => console.log(`Announced ${sent} pages.`), error => {console.error(error.message); process.exitCode = 1;});
