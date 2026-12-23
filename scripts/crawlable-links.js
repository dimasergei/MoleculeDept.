(() => {
  'use strict';
  // Published links keep a size, comparison or lookup in the fragment, as in
  // /product/vip#?size=5mg, so each page has one crawlable address. Restore
  // the ordinary query before any other deferred script reads the links.
  if (location.hash.startsWith('#?')) {
    // Opened before this script had restored the link on the previous page.
    location.replace(location.pathname + location.hash.slice(1));
    return;
  }
  const restore = root => {
    for (const link of root.querySelectorAll('a[href*="#?"]')) {
      link.setAttribute('href', link.getAttribute('href').replace('#?', '?'));
    }
    for (const template of root.querySelectorAll('template')) restore(template.content);
  };
  restore(document);
})();
