(() => {
  'use strict';
  const groups = [
    ["Development", [
      ["GitHub", "Review code, issues and pull requests", "https://github.com/github/github-mcp-server", "https://api.githubcopilot.com/mcp/"],
      ["Vercel", "Check deployments, build logs and project settings", "https://vercel.com/docs/agent-resources/vercel-mcp", "https://mcp.vercel.com/"],
      ["Supabase", "Explore databases, migrations and Edge Functions", "https://supabase.com/docs/guides/ai-tools/mcp", "https://mcp.supabase.com/mcp"],
      ["Neon", "Manage Postgres projects, branches, queries and migrations", "https://neon.com/docs/ai/neon-mcp-server", "https://mcp.neon.tech/mcp"],
    ]],
    ["Control", [
      ["PURE Studio Admin","Manage Studio connections and activity","/api/customer-config?studio_admin_mcp=1","",{"id":"pure-studio-admin","built_in":true}],
      ["Browser","Control your paired Chrome browser","","",{"built_in":true}],
      ["RunPod","Run Qwen3 32B on a remote GPU","","",{"built_in":true}],
      ["TinyFish", "Search websites, extract data and automate browser tasks", "https://github.com/tinyfish-io/tinyfish-mcp-server", "https://agent.tinyfish.ai/mcp"],
    ]],
    ["Marketing", [
      ["Google Analytics", "Read GA4 traffic, sources, events, conversions and live visitors", "https://developers.google.com/analytics/devguides/reporting/data/v1", "https://analyticsdata.googleapis.com/mcp/v1", {id:'google-analytics-4', cost_kind:'free'}],
      ["Google Search Console", "Read clicks, impressions and rankings, inspect pages and manage sitemaps", "https://developers.google.com/webmaster-tools", "https://searchconsole.googleapis.com/mcp", {id:'google-search-console', cost_kind:'free'}],
      ["Semrush", "Compare search visibility, keywords and competing domains", "https://developer.semrush.com/api/v4/semrush-mcp/server-setup/", "https://mcp.semrush.com/v2/mcp", {setup_note:'Semrush requires an eligible subscription with included MCP units. For a token connection, create a read-only Semrush API key and use API token authentication. Queries consume subscription units; do not buy additional units.'}],
      ["Ahrefs", "Check the Domain Rating and top-ranked domains using zero-unit API requests", "https://docs.ahrefs.com/en/api/reference/public/get-domain-rating-free", "https://api.ahrefs.com/v3/public/domain-rating-free", {native_provider:'ahrefs-free', auth_type:'bearer', cost_kind:'free', required_credentials:['Ahrefs APIv3 key'], setup_note:'On your existing free Ahrefs account, generate an APIv3 key under Account settings → API keys. This adapter only offers the two free Domain Rating reads. No API units are consumed.'}],
      ["Supermetrics","Read marketing performance","https://docs.supermetrics.com/docs/supermetrics-mcp-server","https://mcp.supermetrics.com/mcp"],
      ["Typefully", "Draft, schedule and publish posts on your social accounts", "https://support.typefully.com/", "https://mcp.typefully.com/mcp", {cost_kind:'free'}],
    ]],
    ["Creative", [
      ["Figma", "Inspect pages, frames and layers with a personal access token.", "https://developers.figma.com/docs/rest-api/personal-access-tokens/", "https://api.figma.com/v1/me", {
        native_provider:'figma-rest', auth_type:'bearer', cost_kind:'free',
        required_credentials:['Figma personal access token'], scopes:['current_user:read','file_content:read'],
        setup_note:'In Figma, open Settings → Security and generate a personal access token for PURE Studio. Select only current_user:read and file_content:read. Saving checks your account. File reads use your Figma plan’s quota.'
      }],
      ["Framer", "Design and update website pages", "https://www.framer.com/help/articles/getting-started-with-framer-mcp/", "https://mcp.framer.com/mcp"],
      ["Higgsfield","Access Higgsfield creative tools","https://higgsfield.ai/mcp","https://mcp.higgsfield.ai/mcp"],
    ]],
    ["Commerce", [
      ["Shopify","Search a store’s policies and FAQs","https://shopify.dev/docs/agents/ask","",{"storefront":true,"auth_type":"none","cost_kind":"free"}],
      ["Stripe", "Review payments, subscriptions and customer invoices", "https://docs.stripe.com/mcp", "https://mcp.stripe.com"],
    ]],
    ["Productivity", [
      ["Gmail", "Find email, read threads and draft replies", "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server", "https://gmailmcp.googleapis.com/mcp/v1", {several:true}],
      ["Google Calendar", "Check availability and manage events", "https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server", "https://calendarmcp.googleapis.com/mcp/v1"],
      ["Google Drive", "Find files and organize shared folders", "https://developers.google.com/workspace/drive/api/guides/configure-mcp-server", "https://drivemcp.googleapis.com/mcp/v1"],
    ]],
  ];
  // Saved accounts, icons and Work settings all refer to these ids. A plugin whose
  // name carries the store's name sets its own id, so a new brand cannot change it.
  const catalog = groups.flatMap(([category, entries]) => entries.map(([name, purpose, guide, endpoint, setup = {}]) => ({
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), category, name, purpose, guide, endpoint, ...setup
  })));
  function endpointKey(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return url.origin + url.pathname.replace(/\/+$/, '');
    } catch { return ''; }
  }
  const byEndpoint = new Map(catalog.filter(plugin => plugin.endpoint).map(plugin => [endpointKey(plugin.endpoint), plugin.id]));
  byEndpoint.set('https://api.ahrefs.com/mcp/mcp','ahrefs');
  byEndpoint.set('https://mcp.figma.com/mcp','figma');
  byEndpoint.set('https://gmailmcp.googleapis.com/mcp/v1self','gmail');
  function matchConnection(account) {
    if (!account || account.openapi || account.transport === 'openapi') return null;
    const key = endpointKey(account.endpoint);
    if (key === 'https://api.figma.com/v1/me' && account.endpoint !== key) return null;
    if (/^https:\/\/[a-z0-9][a-z0-9-]*\.myshopify\.com\/api\/mcp$/.test(key)) return 'shopify';
    return byEndpoint.get(key) || null;
  }
  const preset = plugin => ({
    name:plugin.name, endpoint:plugin.endpoint, guide:plugin.guide, native_provider:plugin.native_provider, setup_note:plugin.setup_note,
    auth_type:plugin.auth_type || (plugin.id === 'github' ? 'bearer' : 'oauth'),
    cost_kind:plugin.cost_kind || (['gmail','stripe'].includes(plugin.id) ? 'free' : 'unknown'),
    allow_writes:!plugin.native_provider && !['semrush','shopify'].includes(plugin.id), confirm_writes:true
  });
  function inactiveFigmaLogin(row) {
    return endpointKey(row.endpoint)==='https://mcp.figma.com/mcp' && row.auth_type==='oauth' &&
      row.state!=='connected' && !row.authorization_pending && !row.last_successful_check_at;
  }
  function status(plugin, accounts, work) {
    if (plugin.built_in) return ['built-in', 'Built in'];
    if (work.unavailable) return ['error', 'Unavailable'];
    if (!accounts) return ['checking', 'Checking…'];
    if (!accounts.length) return ['off', 'Not connected'];
    if (accounts.some(row => work.failed.has(row.id))) return ['error', 'Not saved'];
    if (accounts.some(row => work.pending.has(row.id))) return ['checking', 'Saving…'];
    if (plugin.id === 'figma') {
      accounts = accounts.filter(row=>!inactiveFigmaLogin(row));
      if (!accounts.length) return ['off','Not connected'];
    }
    const connected = accounts.filter(row => row.state === 'connected');
    const active = connected.filter(row => row.cost_kind === 'free' && work.enabled.has(row.id)).length;
    // An unused subscription login does not invalidate the free native key.
    if (plugin.id==='ahrefs' && active===1 &&
        connected.some(row=>row.provider_id==='ahrefs-free' && row.cost_kind==='free' && work.enabled.has(row.id) && !row.error) &&
        accounts.every(row=>row.provider_id==='ahrefs-free' || (row.state==='needs_authorization' && !row.authorization_pending && !row.error)))
      return ['on','Free plan'];
    const issue = accounts.some(row => row.error || !['connected','needs_authorization'].includes(row.state))
      ? 'Check account' : accounts.some(row => row.authorization_pending || row.state === 'needs_authorization')
        ? 'Sign in' : '';
    if (issue) return ['attention', active ? active + ' on · ' + issue : issue];
    if (active) return ['on', active === accounts.length ? 'Work on' : active + ' of ' + accounts.length + ' on'];
    if (connected.every(row => row.cost_kind !== 'free')) return ['paused', 'Work paused'];
    return ['off', 'Work off'];
  }

  function mount({root, node, button, edit, connectedAccounts, renderAccount, workState, openComputer, runPod}) {
    const panel = node('div','st-plugin-results');
    root.prepend(panel);
    const entries = catalog.map(plugin => {
      // One missing mark must never hide the plugins listed after it.
      const icon = window.PureStudioModules.apps.icon(plugin.id, 'st-service-icon', true) ||
        node('span','st-service-icon st-plugin-monogram',plugin.name.slice(0,1));
      icon.setAttribute('aria-hidden','true');
      if (plugin.id === 'runpod') {
        const item = node('div','st-plugin-item');
        item.dataset.plugin = plugin.id;
        if (runPod) item.append(runPod(icon));
        else item.append(node('p','st-form-help','RunPod is unavailable.'));
        panel.append(item);
        return null;
      }
      const item = node('details','st-plugin-item');
      item.dataset.plugin = plugin.id;
      const summary = node('summary','st-plugin-line');
      const state = node('span','st-plugin-state');
      state.setAttribute('aria-live','polite');
      summary.append(icon,node('strong',null,plugin.name),state);
      const pane = node('div','st-plugin-pane');
      item.append(summary,pane);
      panel.append(item);
      return {plugin,item,state,pane};
    }).filter(Boolean);
    function render(statusOnly = false) {
      const accounts = connectedAccounts(), work = workState();
      const byPlugin = new Map();
      for (const account of accounts || []) {
        const id = matchConnection(account);
        if (!id) continue;
        if (!byPlugin.has(id)) byPlugin.set(id,[]);
        byPlugin.get(id).push(account);
      }
      for (const {plugin,item,state,pane} of entries) {
        const linked = byPlugin.get(plugin.id) || [];
        const [kind,label] = status(plugin, accounts && linked, work);
        item.dataset.state = kind;
        if (state.textContent !== label) state.textContent = label;
        if (statusOnly) continue;
        pane.replaceChildren();
        if (plugin.id==='figma' && accounts) {
          const saved=linked.filter(row=>!inactiveFigmaLogin(row));
          const inactive=linked.filter(inactiveFigmaLogin);
          pane.append(...saved.map(renderAccount));
          if (!linked.some(row=>row.endpoint===plugin.endpoint)) {
            if (!saved.length) pane.append(node('p','st-form-help',plugin.purpose));
            pane.append(button('Connect with token','st-button',()=>edit(preset(plugin))));
          }
          if (inactive.length) {
            const archived=node('details','st-connection-oauth');
            archived.append(node('summary',null,'Previous MCP sign-in'),...inactive.map(renderAccount));
            pane.append(archived);
          }
        } else if (linked.length) {
          pane.append(...linked.map(renderAccount));
          // A mailbox for one purpose stands beside the first one and never replaces it.
          if (plugin.several) pane.append(button('Connect another account','st-text-button',
            () => edit({...preset(plugin), name:'', setup_note:'Use the mailbox address as the name. It tells your accounts apart, and Google offers that account first when you sign in.'})));
        } else {
          pane.append(node('p','st-form-help',plugin.purpose));
          if (plugin.id === 'browser') pane.append(button('Manage devices','st-text-button', openComputer));
          else if (accounts && (plugin.endpoint || plugin.storefront))
            pane.append(button('Connect','st-button',() => edit(preset(plugin))));
        }
      }
    }
    render();
    return render;
  }
  const api = {catalog, mount, matchConnection, status};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window === 'object') (window.PureStudioModules ||= {}).plugins = api;
})();
