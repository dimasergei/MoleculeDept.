(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  // Local assets only. A connection label or an arbitrary remote image URL
  // must not impersonate a provider or initiate another network request.
  const names = {
    runpod:['RunPod'], github: ['GitHub', true], vercel: ['Vercel', true],
    supabase: ['Supabase'], gmail: ['Gmail'], stripe: ['Stripe'],
    tavily: ['Tavily'], chrome: ['Google Chrome'], chromium: ['Chromium'],
    venice: ['Venice AI'], openai: ['OpenAI', true],
    'google-drive':['Google Drive'], 'google-calendar':['Google Calendar'],
    figma:['Figma'], framer:['Framer'], shopify:['Shopify']
  };
  // Local vector marks are part of the fingerprinted Studio bundle. No image
  // fetch, remote markup, account-provided URL or external font is involved.
  const marks = {
    runpod:[
      ['#7049e8','M12 0.6 22 6.3v11.4l-10 5.7-10-5.7V6.3Z'],
      ['#fff','m12 4.6 6.6 3.7-6.6 3.8-6.6-3.8ZM5.4 10l5.8 3.3v6.5l-5.8-3.3Z'],
      ['#d4c6ff','m18.6 10-5.8 3.3v6.5l5.8-3.3Z']
    ],
    'google-drive':[
      ['#0f9d58','M1 15.5 8.7 2h6.6L4.4 21.5Z'],
      ['#ffba00','M8.7 2h6.6L23 15.5l-3.4 6Z'],
      ['#4285f4','M1 15.5h22l-3.4 6H4.4Z'],
      ['#1967d2','M1 15.5h6.8l-3.4 6Z'],
      ['#ea4335','M16.2 15.5H23l-3.4 6Z'],
      ['#188038','M8.7 2h6.6L12 7.8Z']
    ],
    'google-calendar':[
      ['#fff','M5 5h14v14H5Z'],
      ['#4285f4','M2 4q0-2 2-2h14v4H6v12H2Z'],
      ['#1967d2','M18 2h2q2 0 2 2v2h-4Z'],
      ['#fbbc04','M18 6h4v12h-4Z'],
      ['#34a853','M2 18h16v4H4q-2 0-2-2Z'],
      ['#ea4335','M18 18h4l-4 4Z'],
      ['#1967d2','M7.4 9.6Q8.1 8.3 9.7 8.3C12 8.3 12.7 11 11 12c2 1 1 3.8-1.3 3.8q-1.8 0-2.5-1.7l1.2-.6q.5 1 1.3 1c1.7 0 1.6-2-.1-2H9v-1.2h.7c1.4 0 1.4-1.7 0-1.7q-.8 0-1.2.7Zm5.4.2 2-1.4h1.1v7.2h-1.4v-5.3l-1 .7Z']
    ],
    figma:[
      ['#f24e1e','M12 1H8.33a3.67 3.67 0 0 0 0 7.34H12Z'],
      ['#ff7262','M12 1h3.67a3.67 3.67 0 0 1 0 7.34H12Z'],
      ['#a259ff','M12 8.33H8.33a3.67 3.67 0 0 0 0 7.34H12Z'],
      ['#1abcfe','M12 12a3.67 3.67 0 1 0 7.34 0 3.67 3.67 0 1 0-7.34 0'],
      ['#0acf83','M12 15.66H8.33A3.67 3.67 0 1 0 12 19.33Z']
    ],
    framer:[['currentColor','M4.5 1h15v7.4Zm0 7.4h15v7.3H12V23l-7.5-7.3Z']],
    shopify:[
      ['#95bf47','M6.8 7C7 .2 13-1 13.8 5l-1 .3c-.6-4.2-4.5-3.4-5 1.6Zm3-1c.5-5.5 5-5 5.7-.9l-1 .3c-.7-3.3-3.3-2.8-3.7.6Z'],
      ['#95bf47','M5.2 7.2 16.1 4l-.4 19L3.1 20.6Z'],
      ['#5e8e3e','M16 4l2.1 2.1 1.8.2 2.2 15.3-6.4 1.4Z'],
      ['#fff','M13.4 8.4l-.7 2.2c-1.1-.5-2.8-.3-2.8.8 0 1.3 3 1.7 2.8 4.5-.2 3.6-3.6 4.1-6 2.3l.6-1.9c1.7 1.2 3.3.8 2.6-.7-.6-1.1-2.5-1.7-2.4-3.8.2-2.8 3-4.3 5.9-3.4Z']
    ]
  };
  const apps = Object.fromEntries(Object.entries(names).map(([id, [name, monochrome]]) =>
    [id, Object.freeze({ id, name, icon: Object.hasOwn(marks,id) ? null : '/assets/studio-apps/' + id + '.svg', monochrome: monochrome === true })]));
  const hosts = Object.freeze({
    'api.githubcopilot.com': 'github', 'mcp.github.com': 'github', 'api.github.com': 'github',
    'mcp.vercel.com': 'vercel', 'mcp.supabase.com': 'supabase',
    'gmailmcp.googleapis.com': 'gmail', 'mcp.stripe.com': 'stripe',
    'mcp.tavily.com': 'tavily', 'api.tavily.com': 'tavily',
    'api.venice.ai': 'venice', 'api.openai.com': 'openai',
    'drivemcp.googleapis.com':'google-drive', 'calendarmcp.googleapis.com':'google-calendar',
    'mcp.figma.com':'figma', 'api.figma.com':'figma', 'mcp.framer.com':'framer'
  });
  function get(id) { return typeof id === 'string' && Object.hasOwn(apps, id) ? apps[id] : null; }
  function identify(endpoint) {
    try {
      const url = new URL(endpoint);
      if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
      if (/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(url.hostname) && /^\/api\/mcp\/?$/.test(url.pathname)) return 'shopify';
      return Object.hasOwn(hosts, url.hostname) ? hosts[url.hostname] : null;
    } catch { return null; }
  }
  function icon(id, className = 'st-service-icon') {
    const app = get(id); if (!app) return null;
    const classes = className === 'st-service-icon' ? className : 'st-service-icon ' + className;
    if (Object.hasOwn(marks,id)) {
      const element = tag => document.createElementNS('http://www.w3.org/2000/svg',tag);
      const svg = element('svg');
      for (const [key,value] of Object.entries({class:classes,viewBox:'0 0 24 24',width:'20',height:'20',stroke:'none','aria-hidden':'true',focusable:'false'})) svg.setAttribute(key,value);
      for (const [fill,d] of marks[id]) {
        const path = element('path');
        path.setAttribute('d',d); path.setAttribute('fill',fill); path.setAttribute('stroke','none'); svg.append(path);
      }
      return svg;
    }
    const img = document.createElement('img');
    img.className = classes + (app.monochrome ? ' st-service-icon--monochrome' : '');
    img.src = app.icon; img.alt = ''; img.setAttribute('aria-hidden', 'true');
    img.width = 20; img.height = 20; img.draggable = false; img.decoding = 'async';
    return img;
  }
  modules.apps = Object.freeze({ get, identify, icon });
})();
