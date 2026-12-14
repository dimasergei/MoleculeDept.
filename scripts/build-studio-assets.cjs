'use strict';

// Assemble the existing modules at build time. Keep assets beside their source
// URLs so relative CSS resources resolve identically, and retain source order.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');

// These modules are represented by adjacent tags in admin-studio.html.
const taggedGroups = Object.freeze({
  css: ['admin-dashboard.css', 'admin-experience.css', 'admin-violet.css', 'admin-workspace-shell.css', 'admin-studio.css', 'admin-studio-local.css', 'admin-studio-voice.css', 'admin-studio-browser.css', 'admin-theme.css', 'admin-studio-sidebar.css', 'admin-studio-conversation.css'],
  js: ['admin-studio-apps.js', 'admin-studio-voice.js', 'admin-studio-runs.js', 'admin-studio-files.js', 'admin-studio-workspace.js', 'admin-studio-activity.js', 'admin-studio-confirmation.js', 'admin-studio-browser.js', 'admin-studio-ollama.js', 'admin-studio-local-models.js', 'admin-studio-mac-link.js', 'admin-studio-local-chat.js', 'admin-studio-local.js', 'admin-studio.js']
});

// Final additive modules load after the reviewed base modules. They are bundled
// without adding another request or changing the source tag order in the page.
const supplements = Object.freeze({
  css: ['admin-studio-chatgpt-polish.css'],
  js: ['admin-studio-chatgpt-polish.js']
});
const groups = Object.freeze(Object.fromEntries(Object.keys(taggedGroups).map(extension => [
  extension, [...taggedGroups[extension], ...(supplements[extension] || [])]
])));

async function buildStudioAssets({ root = process.cwd(), out = path.join(root, 'public-build') } = {}) {
  await fs.mkdir(out, { recursive: true });
  // Earlier builders add branding, font preloads and metadata. Preserve their
  // published document, and expand our own tags on a repeated package build.
  let html;
  try { html = await fs.readFile(path.join(out, 'admin-studio.html'), 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; html = await fs.readFile(path.join(root, 'admin-studio.html'), 'utf8'); }
  if (/<(?:link|script)\b[^>]*(?:href|src)="\/admin-studio-core\./.test(html)) {
    const previous = JSON.parse(await fs.readFile(path.join(out, 'studio-assets-manifest.json'), 'utf8'));
    for (const [extension, asset] of Object.entries(previous.assets || {})) {
      if (!Array.isArray(asset.original_tags) || asset.original_tags.length !== taggedGroups[extension]?.length) throw new Error('Rebuild the published Studio page before bundling changed assets.');
      const tag = extension === 'css' ? '<link rel="stylesheet" href="/' + asset.file + '">' : '<script src="/' + asset.file + '" defer></script>';
      html = html.replace(tag, asset.original_tags.join('\n'));
    }
  }
  const manifest = { version: 1, assets: {} };
  for (const [extension, names] of Object.entries(groups)) {
    const taggedNames = taggedGroups[extension];
    const expression = extension === 'css'
      ? /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\/([^"?]+)(?:\?[^\"]*)?"[^>]*>/g
      : /<script\b[^>]*\bsrc="\/([^"?]+)(?:\?[^\"]*)?"[^>]*>\s*<\/script>/g;
    const tags = [...html.matchAll(expression)].filter(match => taggedNames.includes(match[1]));
    if (JSON.stringify(tags.map(match => match[1])) !== JSON.stringify(taggedNames)) {
      throw new Error('Studio ' + extension + ' module order changed; review the asset group before publishing.');
    }
    if (tags.some((match, index) => index && html.slice(tags[index - 1].index + tags[index - 1][0].length, match.index).trim())) {
      throw new Error('Studio ' + extension + ' assets must remain adjacent to preserve document order.');
    }
    if (extension === 'js' && tags.some(match => !/\sdefer(?:\s|>)/.test(match[0]) || /\s(?:async|type)\b/.test(match[0]))) {
      throw new Error('Only ordered, deferred classic Studio scripts may share a bundle.');
    }
    const contents = await Promise.all(names.map(async name => {
      // Earlier page builders may transform a published module. Bundle the
      // actual output when present, falling back for standalone package tests.
      try { return await fs.readFile(path.join(out, name), 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; return fs.readFile(path.join(root, name), 'utf8'); }
    }));
    if (extension === 'css' && contents.some(content => /@(?:import|charset)\b/i.test(content))) {
      throw new Error('Studio styles need independent loading: an import or charset rule was added.');
    }
    const content = contents.map((source, index) => '/* ' + names[index] + ' */\n' + source).join(extension === 'js' ? '\n;\n' : '\n') + '\n';
    const hash = createHash('sha256').update(content).digest('hex');
    const name = 'admin-studio-core.' + hash.slice(0, 16) + '.' + extension;
    await fs.writeFile(path.join(out, name), content);
    const replacement = extension === 'css'
      ? '<link rel="stylesheet" href="/' + name + '">'
      : '<script src="/' + name + '" defer></script>';
    tags.forEach((match, index) => { html = html.replace(match[0], index === 0 ? replacement : ''); });
    manifest.assets[extension] = {
      file: name, sha256: hash, bytes: Buffer.byteLength(content), gzip_bytes: gzipSync(content).length,
      source_requests: names.length, source_gzip_bytes: contents.reduce((sum, source) => sum + gzipSync(source).length, 0),
      sources: names, original_tags: tags.map(match => match[0])
    };
  }
  await fs.writeFile(path.join(out, 'admin-studio.html'), html);
  await fs.writeFile(path.join(out, 'studio-assets-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

module.exports = { buildStudioAssets, groups, taggedGroups, supplements };