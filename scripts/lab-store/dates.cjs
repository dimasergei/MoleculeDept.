'use strict';

// When the words of each page last changed, for search engines. A page keeps its
// date until its content is different, so a rebuild alone never looks like news.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const file = path.join(__dirname, 'page-dates.json');
const known = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const seen = {};

function changed(route, body) {
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 12), [before, date] = known[route] || [];
  seen[route] = [hash, before === hash ? date : new Date().toISOString().slice(0, 10)];
  return seen[route][1];
}
// Committed with the change that moved a date. The site build itself only reads it.
const save = () => fs.writeFileSync(file, '{\n' + Object.keys(seen).sort().map(route => `  ${JSON.stringify(route)}: ${JSON.stringify(seen[route])}`).join(',\n') + '\n}\n');
module.exports = {changed, save, known, seen};
