'use strict';

// Normalize authored display copy only. Never edit order snapshots, reports,
// submitted forms, credentials, storage keys, file names or resource paths.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {parse} = require('parse5');
const ts = require('typescript');

const field = /^(?:name|alternateName|brand|siteName|short_name|title|headline|heading|text|label|caption|description|summary|keywords|alt|placeholder|aria-label|aria-description|content|children|innerHTML|textContent|innerText|articleBody)$/i;
const match = /(?:(?<![\w$@#/.=:\\+-])|(?<=\\[nr]))PURE(?![\w@/+-]|\.[\w])/g;
const copy = value => value.replace(match,'Pure');
const found = value => /(?:\b|\\[nr])PURE\b/.test(value);
const opaque = /^(?:key|id|value|nameId|command|code|sku|event|type|model|className|class|data-.*|href|src|url|action|endpoint|method|token|signature|secret|auth|messageId|nonce|integrity|hash|salt|storageKey|fileName|path|lot|serial|password|payload|accountId)$/i;

function edit(source, changes) {
  if (!changes.length) return source;
  let result='',cursor=0;
  for (const [start,end,value] of changes.sort((a,b)=>a[0]-b[0])) {
    if (start<cursor) throw Error('Overlapping brand edits');
    result+=source.slice(cursor,start)+value;
    cursor=end;
  }
  return result+source.slice(cursor);
}

// Change only the literal spans of JS, templates and JSX. Keep the original
// syntax, quoting, escape sequences, comments and byte offsets intact.
function javascript(source, file='store.js') {
  if (!found(source)) return source;
  const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);
  const changes=[];
  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      if (!found(node.text)) return;
      const p=node.parent;
      const name=p.name?.getText(tree).replace(/^['"]|['"]$/g,'') || '';
      if (opaque.test(name) || ts.isImportDeclaration(p) || ts.isExportDeclaration(p) ||
          ts.isElementAccessExpression(p) || ts.isTaggedTemplateExpression(p)) return;
      if (ts.isJsxAttribute(p) && !field.test(name)) return;
      if (p.name===node && !/\s/.test(node.text)) return;
      if (ts.isBinaryExpression(p) && !['+','||','&&','??'].includes(p.operatorToken.getText(tree)) &&
          !/(?:textContent|innerHTML|innerText|title|placeholder|ariaLabel)$/.test(p.left.getText(tree))) return;
      if (ts.isCallExpression(p) && /(?:getItem|setItem|removeItem|querySelector(?:All)?|getElementById|encode|digest|sign|verify|update|postMessage|dispatchEvent|fetch|require|import)$/.test(p.expression.getText(tree))) return;
      if (/^PURE (?:admin authentication|[\w ]+ v\d+$)/.test(node.text)) return;
      const ui=field.test(name) || ts.isJsxText(node) ||
        (ts.isBinaryExpression(p) && /(?:textContent|innerHTML|innerText|title|placeholder|ariaLabel)$/.test(p.left.getText(tree)));
      if (node.text==='PURE' && !ui) {
        let ancestor=p,display=false;
        for (let i=0;i<6 && ancestor;i++,ancestor=ancestor.parent) {
          if ((ts.isCallExpression(ancestor) && /^(?:heading|elem|text|label|title)$/.test(ancestor.expression.getText(tree))) ||
              (ts.isBinaryExpression(ancestor) && /\.(?:textContent|title|innerText|ariaLabel)$/.test(ancestor.left.getText(tree)))) display=true;
        }
        if (!display) return;
      }
      const start=ts.isJsxText(node)?node.pos:node.getStart(tree);
      const raw=source.slice(start,node.end);
      const next=copy(raw);
      if (raw!==next) changes.push([start,node.end,next]);
      return;
    }
    ts.forEachChild(node,visit);
  }
  visit(tree);
  return edit(source,changes);
}

function data(source, navigation=false) {
  if (!found(source)) return source;
  let root;
  try {root=JSON.parse(source);} catch {return source;}
  let changed=false;
  function walk(value,key) {
    if (typeof value==='string' && (field.test(key) || (navigation && /^(links|menus)$/.test(key)))) {
      const next=copy(value);
      if (next!==value) changed=true;
      return next;
    }
    if (Array.isArray(value)) return value.map(v=>walk(v,key));
    if (value && typeof value==='object') {
      for (const [k,v] of Object.entries(value)) if (!opaque.test(k)) value[k]=walk(v,k);
    }
    return value;
  }
  const next=walk(root,'');
  return changed?JSON.stringify(next).replace(/</g,'\\u003c'):source;
}

function css(source) {
  return source.replace(/(\bcontent\s*:\s*)(["'])([^\r\n"']*)\2/gi,
    (all,before,quote,value)=>before+quote+copy(value)+quote);
}

// parse5 provides exact source ranges. Splice only visible text and metadata
// values, leaving hydration order, links, attributes and escaped data in place.
function markup(source) {
  if (!found(source)) return source;
  const changes=[];
  const doc=parse(source,{sourceCodeLocationInfo:true});
  function replace(loc,fn=copy) {
    if (!loc) return;
    const raw=source.slice(loc.startOffset,loc.endOffset);
    if (!found(raw)) return;
    const next=fn(raw);
    if (raw!==next) changes.push([loc.startOffset,loc.endOffset,next]);
  }
  function walk(node) {
    const tag=node.tagName,loc=node.sourceCodeLocation;
    if (node.nodeName==='#text') {replace(loc);return;}
    if (/^(?:pre|code|kbd|samp|textarea)$/.test(tag)) return;
    const attrs=Object.fromEntries((node.attrs||[]).map(a=>[a.name,a.value]));
    if (tag==='script' || tag==='style') {
      const text=node.childNodes?.[0];
      if (!text || !found(text.value)) return;
      if (tag==='style') replace(text.sourceCodeLocation,css);
      else if (attrs.type==='application/ld+json') replace(text.sourceCodeLocation,s=>data(s));
      else if (attrs.id==='series-data') replace(text.sourceCodeLocation,s=>data(s,true));
      else if (/^self\.__next_f\.push\(/.test(text.value.trim())) {
        // Flight's embedded strings are length-prefixed. Both forms of the
        // display word use exactly four UTF-8 bytes.
        replace(text.sourceCodeLocation,s=>s.replace(/(\\?"(?:name|title|description|label|content|children|alt|aria-label|siteName|placeholder)\\?"\s*:\s*\\?")([^"\\]*)/g,(_,key,value)=>key+copy(value)));
      } else if (!attrs.src && !attrs.nonce && (!attrs.type || /^(?:text\/javascript|module|application\/javascript)$/.test(attrs.type))) {
        replace(text.sourceCodeLocation,s=>javascript(s));
      }
      return;
    }
    const meta=tag==='meta' && /^(?:(?:og|twitter):(?:site_name|title|description|image:alt)|description|keywords|author|application-name|apple-mobile-web-app-title)$/i.test(attrs.name||attrs.property||'');
    for (const key of ['title','alt','aria-label','aria-description','placeholder',...(meta?['content']:[])]) {
      if (attrs[key] && found(attrs[key])) replace(loc?.attrs?.[key]);
    }
    for (const child of node.childNodes||[]) walk(child);
    if (node.content) walk(node.content);
  }
  walk(doc);
  return edit(source,changes);
}

function transform(name,source) {
  if (!found(source)) return source;
  if (/\.(?:html|svg|xml)$/i.test(name)) return markup(source);
  if (/\.(?:js|mjs)$/i.test(name)) return javascript(source,name);
  if (name.endsWith('.css')) return css(source);
  if (/\.webmanifest$|(?:^|\/)(?:search-index|manifest|site|public-site-facts)\.json$/.test(name)) return data(source);
  return source;
}

function files(out) {
  const result=[];
  function add(dir) {
    for (const entry of fs.readdirSync(path.join(out,dir),{withFileTypes:true})) {
      const name=path.posix.join(dir,entry.name);
      if (entry.isDirectory()) {
        if (!/^(?:_next|downloads|vendor|third-party|node_modules|data|reports|certificates)$/.test(entry.name)) add(name);
      } else if (entry.isFile() && /\.(?:html|svg|xml|m?js|css|webmanifest)$|(?:^|\/)(?:search-index|manifest|site|public-site-facts)\.json$/.test(name) &&
        !/(?:^|\/)(?:admin-studio-core\.|(?:sw|service-worker)\.js$)/.test(name)) result.push(name);
    }
  }
  add('');
  return result;
}

function publish(out,{check=false}={}) {
  const names=files(out);
  const changed=[];
  const assets=new Map();
  const protectedAssets=new Set();
  const read=file=>fs.readFileSync(path.join(out,file),'utf8');
  // Integrity-protected dependencies must be branded at their source.
  for (const file of names.filter(f=>f.endsWith('.html'))) {
    const raw=read(file);
    if (/\bintegrity\s*=/i.test(raw)) {
      for (const [tag] of raw.matchAll(/<(?:script|link)\b[^>]*\bintegrity\s*=[^>]*>/gi)) {
        const url=tag.match(/\b(?:src|href)\s*=\s*["']\/?([^"'?#]+)/i)?.[1];
        if (url) protectedAssets.add(url);
      }
    }
  }
  for (const file of names.sort((a,b)=>Number(a.endsWith('.html'))-Number(b.endsWith('.html')))) {
    if (protectedAssets.has(file)) continue;
    const source=read(file);
    let next=transform(file,source);
    if (file.endsWith('.html') && assets.size) {
      next=next.replace(/<(?:script|link)\b[^>]*>/gi,tag=>tag.replace(/(\b(?:src|href)=["']\/)([^"'?#]+)(\?[^"'#]*)?(?=["'])/i,
        (all,prefix,url,query='')=>assets.has(url) && !query.includes('brandrev=') && (!query || /^\?v=[\w.-]+$/.test(query))
          ? prefix+url+query+(query?'&amp;':'?')+'brandrev='+assets.get(url) : all));
    }
    if (source===next) continue;
    changed.push(file);
    if (/\.(?:m?js|css)$/.test(file)) assets.set(file,createHash('sha256').update(next).digest('hex').slice(0,12));
    if (!check) fs.writeFileSync(path.join(out,file),next);
  }
  // The dynamic catalog fills this static shell with escaped form values at
  // request time. Treat only the template, never the visitor's submitted data.
  if (path.resolve(out)===path.resolve(__dirname,'../public-build')) {
    const shell=path.resolve(__dirname,'../lib/public-catalog-shell.html');
    if (fs.existsSync(shell)) {
      const source=fs.readFileSync(shell,'utf8');
      const next=markup(source);
      if (next!==source) {
        changed.push('lib/public-catalog-shell.html');
        if (!check) fs.writeFileSync(shell,next);
      }
    }
  }
  if (check && changed.length) throw Error('Unconverted Pure display copy: '+changed.slice(0,12).join(', '));
  console.log('Pure display review: '+names.length+' files checked, '+changed.length+' updated.');
  return changed;
}
module.exports={publish,markup,javascript,data,css};
if (require.main===module) publish(path.resolve(process.argv.slice(2).find(arg=>arg!=='--check') || 'public-build'),{check:process.argv.includes('--check')});
