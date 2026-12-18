(() => {
  'use strict';
  const groups = [
    ["Development", [
      ["GitHub", "Review code, issues and pull requests", "https://github.com/github/github-mcp-server", "https://api.githubcopilot.com/mcp/"],
      ["Vercel", "Check deployments, build logs and project settings", "https://vercel.com/docs/agent-resources/vercel-mcp", "https://mcp.vercel.com/"],
      ["Supabase", "Explore databases, migrations and Edge Functions", "https://supabase.com/docs/guides/ai-tools/mcp", "https://mcp.supabase.com/mcp"],
    ]],
    ["Control", [
      ["PURE Studio Admin","Manage Studio connections and activity","/api/customer-config?studio_admin_mcp=1","",{"built_in":true}],
      ["TRIGGERcmd","Run approved commands on paired devices","https://www.triggercmd.com/","",{"provider_only":true}],
      ["Browser","Control your paired Chrome browser","","",{"built_in":true}],
      ["TinyFish", "Search websites, extract data and automate browser tasks", "https://github.com/tinyfish-io/tinyfish-mcp-server", "https://agent.tinyfish.ai/mcp"],
    ]],
    ["Marketing", [
      ["Semrush", "Compare search visibility, keywords and competing domains", "https://developer.semrush.com/api/v4/semrush-mcp/server-setup/", "https://mcp.semrush.com/v2/mcp", {setup_note:'Semrush requires an eligible subscription with included MCP units. For a token connection, create a read-only Semrush API key and use API token authentication. Queries consume subscription units; do not buy additional units.'}],
      ["Ahrefs", "Check the Domain Rating and top-ranked domains using zero-unit API requests", "https://docs.ahrefs.com/en/api/reference/public/get-domain-rating-free", "https://api.ahrefs.com/v3/public/domain-rating-free", {native_provider:'ahrefs-free', auth_type:'bearer', cost_kind:'free', required_credentials:['Ahrefs APIv3 key'], setup_note:'On your existing free Ahrefs account, generate an APIv3 key under Account settings → API keys. This adapter only offers the two free Domain Rating reads. No API units are consumed.'}],
      ["Supermetrics","Read marketing performance","https://docs.supermetrics.com/docs/supermetrics-mcp-server","https://mcp.supermetrics.com/mcp"],
      ["ChatGPT Ads Manager","Review ChatGPT campaigns","https://openai.com/business/plugins/chatgpt-ads-manager/","",{"provider_only":true}],
      ["LinkedIn","Access LinkedIn tools","","",{"provider_only":true}],
    ]],
    ["Creative", [
      ["Figma", "Inspect interface designs, components and layouts", "https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/", "https://mcp.figma.com/mcp"],
      ["Framer", "Design and update website pages", "https://www.framer.com/help/articles/getting-started-with-framer-mcp/", "https://mcp.framer.com/mcp"],
      ["Higgsfield","Access Higgsfield creative tools","https://higgsfield.ai/mcp","https://mcp.higgsfield.ai/mcp"],
    ]],
    ["Commerce", [
      ["Shopify","Search a Shopify store catalog","https://shopify.dev/docs/agents/catalog/storefront-catalog","",{"storefront":true,"auth_type":"none","cost_kind":"free"}],
      ["Stripe", "Review payments, subscriptions and customer invoices", "https://docs.stripe.com/mcp", "https://mcp.stripe.com"],
    ]],
    ["Productivity", [
      ["Gmail", "Find email, read threads and draft replies", "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server", "https://gmailmcp.googleapis.com/mcp/v1"],
      ["Google Calendar", "Check availability and manage events", "https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server", "https://calendarmcp.googleapis.com/mcp/v1"],
      ["Google Drive", "Find files and organize shared folders", "https://developers.google.com/workspace/drive/api/guides/configure-mcp-server", "https://drivemcp.googleapis.com/mcp/v1"],
      ["Google Contacts","Access your Google contacts","https://developers.google.com/people","",{"provider_only":true}],
      ["ChatGPT Space","Access shared ChatGPT workspaces","","",{"provider_only":true}],
    ]],
  ];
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
  byEndpoint.set('https://gmailmcp.googleapis.com/mcp/v1self','gmail');
  function matchConnection(account) {
    if (!account || account.openapi || account.transport === 'openapi') return null;
    const key = endpointKey(account.endpoint);
    if (/^https:\/\/[a-z0-9][a-z0-9-]*\.myshopify\.com\/api\/mcp$/.test(key)) return 'shopify';
    return byEndpoint.get(key) || null;
  }
  const preset = plugin => ({
    name:plugin.name, endpoint:plugin.endpoint, guide:plugin.guide, native_provider:plugin.native_provider, setup_note:plugin.setup_note,
    auth_type:plugin.auth_type || (plugin.id === 'github' ? 'bearer' : 'oauth'),
    cost_kind:plugin.cost_kind || (['gmail','stripe'].includes(plugin.id) ? 'free' : 'unknown'),
    allow_writes:!plugin.native_provider && !['semrush','shopify'].includes(plugin.id), confirm_writes:true
  });
  function mount({root, node, button, edit, connectedAccounts, renderAccount, guideLink}) {
    const panel = node('div','st-plugin-results');
    root.prepend(panel);
    function render() {
      const accounts = connectedAccounts();
      const items = groups.map(([category]) => {
        const section = node('section','st-plugin-category');
        section.append(node('h3','st-form-help',category));
        for (const plugin of catalog.filter(entry => entry.category === category)) {
          const item = node('div','st-plugin-item');
          item.dataset.plugin = plugin.id;
          const copy = node('div','st-plugin-copy'), title = node('div','st-service-identity');
          const icon = window.PureStudioModules.apps?.icon(plugin.id);
          if (icon) { icon.setAttribute('aria-hidden','true'); title.append(icon); }
          title.append(node('strong',null,plugin.name)); copy.append(title);
          const linked = (accounts || []).filter(account => matchConnection(account) === plugin.id);
          const status = plugin.built_in ? 'Built in' : linked.some(a => a.state === 'connected') ? 'Connected' :
            !accounts ? 'Checking' : linked.length ? 'Needs authorization' : plugin.provider_only ? 'Setup not available in Studio' : 'Not connected';
          copy.append(node('span','st-state-tag',status)); item.append(copy);
          if (linked.length) {
            const detail = node('details','st-plugin-accounts');
            detail.append(node('summary','st-text-button','Manage'), ...linked.map(renderAccount));
            item.append(detail);
          } else if (accounts && (plugin.endpoint || plugin.storefront)) {
            item.append(button('Connect','st-button',() => edit(preset(plugin))));
          } else if (plugin.guide && plugin.provider_only) {
            item.append(guideLink('Provider guide', plugin.guide));
          }
          section.append(item);
        }
        return section;
      });
      panel.replaceChildren(...items);
    }
    render();
    return render;
  }
  const api = {catalog, mount, matchConnection};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window === 'object') (window.PureStudioModules ||= {}).plugins = api;
})();
