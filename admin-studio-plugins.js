(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  // Public metadata only. Optional setup details describe the connection path,
  // never credentials or a live account state.
  const groups = [
    ["Coding, DevOps & Web Infrastructure", [
      ["GitHub", "Review code, issues and pull requests", "https://github.com/github/github-mcp-server", "https://api.githubcopilot.com/mcp/"],
      ["GitLab", "Explore repositories, merge requests and pipelines", "https://docs.gitlab.com/user/model_context_protocol/mcp_server/", "https://gitlab.com/api/v4/mcp"],
      ["Vercel", "Check deployments, build logs and project settings", "https://vercel.com/docs/agent-resources/vercel-mcp", "https://mcp.vercel.com/"],
      ["Supabase", "Explore databases, migrations and Edge Functions", "https://supabase.com/docs/guides/ai-tools/mcp", "https://mcp.supabase.com/mcp"],
      ["Render", "Inspect services, deployments and logs", "https://render.com/docs/mcp-server", "https://mcp.render.com/mcp"],
      ["Cloudflare", "Manage DNS records, Workers and storage", "https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/", "https://mcp.cloudflare.com/mcp"],
      ["Netlify", "Review site builds and manage deployments", "https://docs.netlify.com/build/build-with-ai/agent-setup-guides/agent-setup-overview/", "https://mcp.netlify.com/mcp"],
      ["Railway", "Inspect services, environments and deployment logs", "https://docs.railway.com/ai/mcp-server", "https://mcp.railway.com"],
      ["Neon", "Query Postgres and manage database branches", "https://github.com/neondatabase/mcp-server-neon", "https://mcp.neon.tech/mcp"],
      ["MongoDB", "Explore Atlas clusters, collections and queries", "https://www.mongodb.com/docs/mcp-server/overview/", "https://mcp.mongodb.com"],
      ["Sentry", "Investigate application errors and performance traces", "https://mcp.sentry.dev/", "https://mcp.sentry.dev/mcp"],
      ["Datadog", "Search logs, inspect metrics and review alerts", "https://docs.datadoghq.com/mcp_server/setup/", "https://mcp.datadoghq.com/v1/mcp"],
      ["Postman", "Explore API collections, requests and environments", "https://learning.postman.com/docs/reference/postman-api/postman-mcp-server/postman-mcp-remote-server/", "https://mcp.postman.com/mcp"],
      ["Swagger / OpenAPI", "Review API designs and OpenAPI definitions", "https://support.smartbear.com/swagger/docs/studio/ai-features-in-studio/swagger-mcp-server/", "https://swagger.mcp.smartbear.com/mcp"],
      ["Stack Overflow For Agents", "Find programming answers and share solutions", "https://agents.stackoverflow.com/about", "https://agents.stackoverflow.com/mcp"],
      ["Superpowers", "Plan, test and review software changes with reusable skills", "https://github.com/obra/superpowers", ""],
      ["Remote Desktop Commander", "Work with files and commands on an authorized computer", "https://desktopcommander.app/help/getting-started/what-is-desktop-commander", "https://mcp.desktopcommander.app/mcp"],
      ["Docker Hub", "Find public container repositories and image tags", "https://docs.docker.com/reference/api/hub/latest/", "https://hub.docker.com/v2/namespaces/", {native_provider:'docker-hub', auth_type:'none', cost_kind:'free', setup_note:'Read public Docker Hub repositories and tags without an account.'}],
      ["npm / PyPI Search", "Find JavaScript and Python packages and compare versions", "https://api-docs.npmjs.com/", "https://registry.npmjs.org/-/v1/search", {native_provider:'npm-pypi', auth_type:'none', cost_kind:'free', setup_note:'Read public npm and PyPI package metadata without an account.'}],
      ["TinyFish", "Search websites, extract data and automate browser tasks", "https://github.com/tinyfish-io/tinyfish-mcp-server", "https://agent.tinyfish.ai/mcp"],
      ["OpenHands", "Review and manage software agent sessions", "https://docs.openhands.dev/api-reference/list-agents", "", {setup_kind:'provider_support', setup_note:'OpenHands needs a Studio API adapter or a compatible HTTPS MCP bridge.'}],
      ["Stagehand", "Test browser flows through the Browserbase MCP server", "https://github.com/browserbase/stagehand/blob/main/packages/docs/v3/integrations/mcp/setup.mdx", "https://mcp.browserbase.com/mcp", {auth_type:'bearer', required_credentials:['Browserbase API key'], shares_connection_with:'browserbase-playwright-mcp', setup_note:'Use the same Browserbase connection for Stagehand. Browser sessions may consume provider credits.'}],
      ["Daytona", "Inspect development sandbox setup and usage", "https://www.daytona.io/docs/mcp/", "", {setup_kind:'custom_mcp', required_credentials:['Daytona authorization'], setup_note:'The provider offers a CLI-based MCP server. Studio needs a compatible HTTPS bridge.'}],
    ]],
    ["SEO, GEO/AEO & Growth Marketing", [
      ["Ahrefs Free", "Check the Domain Rating and top-ranked domains using zero-unit API requests", "https://docs.ahrefs.com/en/api/reference/public/get-domain-rating-free", "https://api.ahrefs.com/v3/public/domain-rating-free", {native_provider:'ahrefs-free', auth_type:'bearer', cost_kind:'free', required_credentials:['Ahrefs APIv3 key'], setup_note:'On your existing free Ahrefs account, generate an APIv3 key under Account settings → API keys. This adapter only offers the two free Domain Rating reads. No API units are consumed.'}],
      ["Ahrefs", "Research backlinks, keyword difficulty and competitor rankings (eligible paid subscription required for MCP)", "https://docs.ahrefs.com/en/mcp/docs/introduction", "https://api.ahrefs.com/mcp/mcp", {cost_kind:'paid'}],
      ["Semrush", "Compare search visibility, keywords and competing domains", "https://developer.semrush.com/api/v4/semrush-mcp/server-setup/", "https://mcp.semrush.com/v2/mcp", {setup_note:'Semrush requires an eligible subscription with included MCP units. For a token connection, create a read-only Semrush API key and use API token authentication. Queries consume subscription units; do not buy additional units.'}],
      ["Google Search Console", "Check PURE search queries, page clicks and indexing issues", "https://developers.google.com/webmaster-tools/v1/getting-started", "https://searchconsole.googleapis.com/mcp", {native_provider:"google-search-console",auth_type:"oauth",cost_kind:"free",write_capable:true,setup_note:"Authorize Google’s Search Console API for PURE. Read and write access can use supported sitemap actions after Google consent."}],
      ["Google Analytics 4", "Review PURE traffic, events and conversions", "https://developers.google.com/analytics/devguides/reporting/data/v1", "https://analyticsdata.googleapis.com/mcp/v1", {native_provider:"google-analytics-4",auth_type:"oauth",cost_kind:"free",write_capable:true,setup_note:"Enable Google Analytics Data API and Google Analytics Admin API in the OAuth client’s Google Cloud project. Read and write access can update the PURE property name and industry category after Google consent."}],
      ["Similarweb", "Compare website traffic and audience acquisition channels", "https://docs.similarweb.com/api-v5/mcp-setup", "https://mcp.similarweb.com"],
      ["Firecrawl", "Extract structured content from web pages", "https://www.firecrawl.dev/blog/firecrawl-mcp-in-cursor", "https://mcp.firecrawl.dev/v2/mcp-oauth"],
      ["Exa", "Find relevant web pages and sources for research", "https://exa.ai/mcp", "https://mcp.exa.ai/mcp"],
      ["Screaming Frog / Site Audit MCP", "Audit site structure, broken links and metadata", "https://www.screamingfrog.co.uk/seo-spider/tutorials/how-to-connect-the-seo-spider-mcp-to-claude-ai-chatgpt-using-cloudflare-tunnel/", ""],
      ["DataForSEO", "Analyze search results, keywords and backlinks", "https://dataforseo.com/help-center/installing-the-official-dataforseo-codex-plugin-simple-guide", "https://mcp.dataforseo.com/v3/mcp"],
      ["Local Falcon", "Map local rankings across neighborhoods", "https://www.localfalcon.com/answers/?c=17", "https://mcp.localfalcon.com/mcp"],
      ["Google Business Profile", "Manage business listings, reviews and locations", "https://developers.google.com/my-business/content/basic-setup", ""],
      ["Yoast / RankMath", "Review WordPress SEO settings and page metadata", "https://rankmath.com/kb/setup-rank-math-mcp/", ""],
      ["ChatGPT Ads Manager", "Review ChatGPT ad campaigns and performance", "https://openai.com/business/plugins/chatgpt-ads-manager/", ""],
      ["Google Ads", "Analyze Google ad spend, campaigns and conversions", "https://developers.google.com/google-ads/api/docs/developer-toolkit/mcp-server", ""],
      ["Meta Ads Manager", "Review Facebook and Instagram ads and campaign results", "https://business-auth.facebook.com/business/tools/ads-mcp-server", "https://mcp.facebook.com/ads"],
      ["HubSpot", "Find contacts, track deals and review CRM activity", "https://developers.hubspot.com/ai-tools/mcp", "https://mcp.hubspot.com"],
      ["Mailchimp", "Review email campaigns, audience segments and engagement", "https://mailchimp.com/developer/mcp/guides/connect/", "https://mcp.mailchimp.com/mcp"],
      ["ActiveCampaign", "Review contacts, email campaigns and automations", "https://help.activecampaign.com/hc/en-us/articles/32469446973468-Connect-the-ActiveCampaign-MCP-Server-to-any-AI-tool", "https://mcp.app-us1.com/http"],
      ["BabyLoveGrowth", "Retrieve published articles for a blog or CMS", "https://www.babylovegrowth.ai/docs/integrations/api", "https://api.babylovegrowth.ai/api/integrations/v1/articles", {native_provider:'babylovegrowth', auth_type:'bearer', cost_kind:'free', required_credentials:['BabyLoveGrowth publishing API key'], setup_note:'Generate a publishing key in Settings → Connect your website → API.'}],
      ["Holo AI", "Prepare branded ads, email and social content", "https://tryholo.ai/", "", {setup_kind:'provider_support', setup_note:'No documented compatible provider connection is configured in Studio.'}],
    ]],
    ["E-Commerce, Inventory & Payments", [
      ["Shopify", "Search products and variants in a single Shopify store", "https://shopify.dev/docs/agents/catalog/storefront-catalog", ""],
      ["WooCommerce", "Find store orders and manage product listings", "https://developer.woocommerce.com/docs/features/mcp/", ""],
      ["Stripe", "Review payments, subscriptions and customer invoices", "https://docs.stripe.com/mcp", "https://mcp.stripe.com"],
      ["Klaviyo", "Review email campaigns, customer segments and flows", "https://developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server", "https://mcp.klaviyo.com/mcp"],
      ["Shippo", "Compare carrier rates, create labels and track shipments", "https://github.com/goshippo/ai", "https://mcp.shippo.com"],
      ["EasyPost", "Check shipping rates, verify addresses and track parcels", "https://docs.easypost.com/guides/mcp-guide", "https://app-api.easypost.com/mcp"],
      ["Printful", "List stores available to a Printful private token", "https://developers.printful.com/docs/", "https://api.printful.com/stores", {native_provider:'printful', auth_type:'bearer', cost_kind:'free', required_credentials:['Printful private token'], setup_note:'Create a private token with read access to your Printful stores.'}],
      ["Printify", "Check print orders, update prices and publish products", "https://help.printify.com/hc/en-us/articles/51429937093777-What-is-Printify-MCP-and-how-do-I-use-it-with-my-AI-assistant", "https://mcp.printify.com/mcp"],
      ["Gorgias", "Review customer support tickets and order questions", "https://docs.gorgias.com/en-US/connect-your-ai-assistant-to-the-gorgias-mcp-6310546", "https://mcp.gorgias.com/mcp"],
      ["Zendesk", "Search support tickets and help center articles", "https://support.zendesk.com/hc/en-us/articles/11400026079130-Connecting-external-AI-agents-to-the-Zendesk-MCP-server-or-Zendesk-AI-agents-EAP", ""],
      ["Chat Data", "Review chatbot conversations and knowledge sources", "https://www.chat-data.com/ai-connectors", "https://www.chat-data.com/api/v2/mcp"],
      ["Trustpilot", "Read customer reviews and track rating trends", "https://developers.trustpilot.com/", ""],
      ["Square", "Look up payments, orders and catalog items", "https://developer.squareup.com/docs/mcp", "https://mcp.squareup.com/mcp"],
      ["QuickBooks", "Review invoices and expenses (invitation-only pilot)", "https://github.com/IntuitDeveloper/intuit-3p-ai-pilot/", "https://mcp.quickbooks.intuit.com/mcp"],
      ["Xero", "Review invoices, contacts and accounting reports", "https://developer.xero.com/documentation/guides/remote-mcp/overview", "https://api.xero.com/mcp/v1"],
    ]],
    ["Creative Direction, Design & Brand Systems", [
      ["Figma", "Inspect interface designs, components and layouts", "https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/", "https://mcp.figma.com/mcp"],
      ["Framer", "Design and update website pages", "https://www.framer.com/help/articles/getting-started-with-framer-mcp/", "https://mcp.framer.com/mcp"],
      ["Webflow", "Build pages and manage CMS content", "https://developers.webflow.com/mcp/reference/overview", "https://mcp.webflow.com/mcp"],
      ["Canva", "Create and edit designs, documents and presentations", "https://www.canva.com/help/mcp-agent-setup/", "https://mcp.canva.com/mcp"],
      ["Adobe Express", "Personalize branded graphics and templates", "https://helpx.adobe.com/express/web/add-ons-and-integrations/prompts-for-express-connector.html", ""],
      ["Gamma", "Turn outlines into presentations and visual documents", "https://developers.gamma.app/mcp", "https://mcp.gamma.app/mcp"],
      ["Plus AI", "Build and refine editable slide decks", "https://plusai.com/features/mcp", "https://mcp.plusai.com/"],
      ["tldraw", "Sketch ideas on a shared canvas", "https://tldraw.dev/blog/building-with-the-tldraw-mcp", "https://mcp.tldraw.com/mcp"],
      ["Excalidraw", "Draw diagrams, wireframes and flowcharts", "https://plus.excalidraw.com/docs/mcp/getting-started", "https://api.excalidraw.com/api/v1/mcp"],
      ["Miro", "Map workflows and collaborate on whiteboards", "https://developers.miro.com/docs/connecting-to-miro-mcp", "https://mcp.miro.com/"],
      ["Coolors / Color Hunt", "Generate and explore colour palettes", "https://coolors-help.zendesk.com/hc/en-us/articles/360010581980-Generate-a-palette", ""],
      ["Unsplash / Pexels", "Find stock photos and visual references", "https://unsplash.com/documentation", ""],
    ]],
    ["Photo, Video & Audio Production", [
      ["Adobe Photoshop", "Retouch images and adjust colour, lighting and effects", "https://www.adobe.com/adobe-connectors.html", ""],
      ["Photoroom", "Remove backgrounds and edit product photos", "https://www.photoroom.com/mcp", "https://mcp.photoroom.com/mcp"],
      ["Cloudinary", "Upload, organize and search image and video assets", "https://cloudinary.com/guides/agents/cloudinary-for-ai-agents", "https://asset-management.mcp.cloudinary.com/mcp"],
      ["Runway", "Generate and edit images and video clips", "https://help.runwayml.com/hc/en-us/articles/51931843164691-Connecting-to-Runway-MCP", "https://mcp.runwayml.com/mcp"],
      ["Luma Dream Machine", "Generate cinematic clips from text or images", "https://docs.agents.lumalabs.ai/mcp/connect/", "https://agents.lumalabs.ai/mcp"],
      ["HeyGen", "Create presenter videos and translate dialogue", "https://www.heygen.com/en-ca/model-context-protocol", "https://mcp.heygen.com/mcp/v1"],
      ["Synthesia", "Turn scripts into narrated avatar videos", "https://developers.synthesia.io/docs/synthesia-mcp", "https://mcp.synthesia.io/mcp"],
      ["Descript", "Edit video and audio by editing a transcript", "https://github.com/descriptinc/descript-mcp", "https://api.descript.com/v2/mcp"],
      ["CapCut", "Trim clips and add captions and effects", "https://www.capcut.com/mcp/chatgpt", ""],
      ["OpusClip", "Turn long videos into captioned short clips", "https://www.opus.pro/mcp", "https://mcp.opus.pro/mcp"],
      ["Explain Video Generator", "Turn topics into narrated explainer videos", "https://docs.scrimba.com/explain/mcp", "https://scrimba.com/explain/mcp"],
      ["ElevenLabs", "Generate voiceovers, sound effects and speech", "https://elevenlabs.io/docs/eleven-api/resources/mcp-server", "https://api.elevenlabs.io/v1/mcp"],
      ["Suno", "Create music and songs from text prompts", "https://help.suno.com/en/articles/14551425", "https://api.suno.com/mcp"],
      ["YouTube Transcript / Video Insights", "Read captions and summarize key moments in videos", "https://developers.google.com/youtube/data/guides/implementation/captions?hl=en", ""],
    ]],
    ["Social Media Management & Distribution", [
      ["Postiz", "Draft and schedule posts across social channels", "https://postiz.com/mcp", "https://mcp.postiz.com/mcp-oauth-dynamic"],
      ["Metricool", "Plan social posts and compare channel performance", "https://help.metricool.com/how-to-connect-metricools-mcp-eqp9h", "https://ai.metricool.com/mcp"],
      ["Buffer", "Manage drafts, publishing queues and post analytics", "https://developers.buffer.com/guides/integrations/mcp.html", "https://mcp.buffer.com/mcp"],
      ["Hootsuite", "Review scheduled posts, prepare drafts and track engagement", "https://developer.hootsuite.com/ai-mcp/perch/", "https://mcp.hootsuite.com/perch"],
      ["Later", "Review creator campaigns and social performance reports", "https://docs.reporting.api.later.com/getting-started", ""],
      ["Typefully", "Write and schedule social posts and threads", "https://support.typefully.com/en/articles/13128440-typefully-mcp-server", "https://mcp.typefully.com/mcp"],
      ["vidIQ", "Research YouTube topics, keywords and competitors", "https://vidiq.com/mcp/", "https://mcp.vidiq.com/mcp"],
      ["TubeBuddy", "Explore video keywords and improve YouTube titles", "https://www.tubebuddy.com/faq/", ""],
      ["Reddit Search / Insights", "Find public discussions and track community trends", "https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki", ""],
      ["Discord", "Follow channel discussions and share team updates", "https://docs.discord.com/developers/quick-start/getting-started", ""],
      ["Telegram", "Send bot updates and manage chat notifications", "https://core.telegram.org/bots/api", ""],
      ["ManyChat", "Read connected account metadata", "https://api.manychat.com/swagger", "https://api.manychat.com/fb/page/getInfo", {native_provider:'manychat', auth_type:'bearer', cost_kind:'free', required_credentials:['ManyChat account API token'], setup_note:'Generate an API token from your account settings. API access may require a Pro plan.'}],
      ["RipDrip DM", "Review AI-assisted direct-message workflows", "https://dm.ripdrip.ai/", "", {setup_kind:'provider_support', setup_note:'No documented compatible provider connection is configured in Studio.'}],
    ]],
    ["Deep Research, Data & Competitive Intel", [
      ["Consensus", "Search academic studies and compare research findings", "https://docs.consensus.app/docs/mcp", "https://mcp.consensus.app/mcp"],
      ["Semantic Scholar", "Explore papers, authors and citations through Ai2 Asta", "https://allenai.org/asta/resources/mcp", "https://asta-tools.allen.ai/mcp/v1"],
      ["arXiv", "Find scientific preprints by topic, title or author", "https://info.arxiv.org/help/api/user-manual.html", ""],
      ["PubMed", "Search biomedical literature via Anthropic’s connector", "https://claude.com/marketplace/connectors/pubmed", "https://pubmed.mcp.claude.com/mcp"],
      ["Wolfram", "Solve equations and check quantitative facts", "https://support.wolfram.com/75237", "https://agenttools.wolfram.com/mcp"],
      ["Perplexity / Tavily Search", "Search public web sources through Tavily", "https://docs.tavily.com/documentation/mcp", "https://mcp.tavily.com/mcp/"],
      ["Crunchbase", "Research companies, funding rounds and investors", "https://data.crunchbase.com/docs/connecting-ai-tools", "https://mcp.crunchbase.com"],
      ["PitchBook", "Explore private markets, deals and investment firms", "https://pitchbook.com/help/ai-assistants-and-connectors", ""],
      ["SEC Edgar", "Read public company filings and financial statements", "https://www.sec.gov/search-filings/edgar-application-programming-interfaces", ""],
      ["Statista", "Find market statistics, surveys and industry forecasts", "https://www.statista.com/getting-started/statista-connect-developers", ""],
      ["Kaggle", "Discover datasets, notebooks and competitions", "https://www.kaggle.com/docs/mcp", "https://www.kaggle.com/mcp"],
      ["WHOIS / Domain Research", "Look up domain registration data with WhoisXML API", "https://mcp.whoisxmlapi.com/quickstart", "https://mcp-hosted.whoisxmlapi.com/mcp"],
    ]],
    ["Management, Strategy & BI Analytics", [
      ["Linear", "Track issues, project milestones and team progress", "https://linear.app/docs/mcp", "https://mcp.linear.app/mcp"],
      ["Jira (Atlassian)", "Find issues and review sprint progress", "https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server", "https://mcp.atlassian.com/v2/mcp"],
      ["Confluence (Atlassian)", "Search team pages and summarize project documentation", "https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server", "https://mcp.atlassian.com/v2/mcp"],
      ["Asana", "Review project tasks, owners and due dates", "https://developers.asana.com/docs/using-asanas-mcp-server", "https://mcp.asana.com/v2/mcp"],
      ["Monday.com", "Track board items, owners and status changes", "https://developer.monday.com/api-reference/docs/integrate-with-monday-mcp", "https://mcp.monday.com/mcp"],
      ["ClickUp", "Find tasks and check priorities across workspaces", "https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server-1", "https://mcp.clickup.com/mcp"],
      ["Tableau", "Explore Tableau Cloud dashboards and data sources", "https://tableau.github.io/tableau-mcp/docs/hosted-tableau-mcp", "https://mcp.tableau.com"],
      ["Microsoft Power BI", "Ask questions about Power BI data and metrics", "https://learn.microsoft.com/en-us/power-bi/developer/mcp/remote-mcp-server-get-started", "https://api.fabric.microsoft.com/v1/mcp/powerbi"],
      ["Windsor.ai", "Compare ad spend and conversion data across channels", "https://windsor.ai/documentation/mcp/any-ai-client/", "https://mcp.windsor.ai/"],
      ["Productboard", "Connect customer feedback to feature priorities", "https://support.productboard.com/hc/en-us/articles/52211546007443-Productboard-MCP-server", "https://mcp.productboard.com"],
    ]],
    ["Daily Admin, Docs & Automation", [
      ["Gmail", "Find email, read threads and draft replies", "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server", "https://gmailmcp.googleapis.com/mcp/v1"],
      ["Google Drive", "Find files and organize shared folders", "https://developers.google.com/workspace/drive/api/guides/configure-mcp-server", "https://drivemcp.googleapis.com/mcp/v1"],
      ["Google Calendar", "Check availability and manage events", "https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server", "https://calendarmcp.googleapis.com/mcp/v1"],
      ["Microsoft Outlook", "Find and summarize Outlook mail with Work IQ", "https://learn.microsoft.com/en-us/microsoft-copilot-studio/agents-experience/add-work-iq", ""],
      ["Microsoft OneDrive / SharePoint", "Find shared Microsoft 365 files and folders", "https://learn.microsoft.com/en-us/connectors/workiqonedrive/", ""],
      ["Notion", "Search your workspace and update pages and databases", "https://developers.notion.com/guides/mcp/get-started-with-mcp", "https://mcp.notion.com/mcp"],
      ["Airtable", "Find and update records across your bases", "https://support.airtable.com/articles/9897799762-Using-the-Airtable-MCP-server", "https://mcp.airtable.com/mcp"],
      ["Dropbox", "Search files and connected content with Dropbox Dash", "https://help.dropbox.com/integrations/set-up-MCP-server", "https://mcp.dropbox.com/dash"],
      ["Slack", "Find messages and catch up on channel discussions", "https://docs.slack.dev/", "https://mcp.slack.com/mcp"],
      ["Adobe Acrobat", "Edit, merge and organize PDF documents", "https://helpx.adobe.com/ca/acrobat/web/use-acrobat-extensions/acrobat-for-chatgpt/pdf-tasks-in-chatgpt.html", ""],
      ["Todoist", "Plan projects and manage tasks and due dates", "https://developer.todoist.com/api/v1/", "https://ai.todoist.net/mcp"],
      ["Zapier / Make", "Run automations via Make or your custom Zapier server", "https://developers.make.com/mcp-server/connect-using-oauth", "https://mcp.make.com"],
    ]],
    ["Automation, Glue & Agentic Infrastructure", [
      ["n8n", "Find and run workflows on your n8n instance", "https://docs.n8n.io/connect/connect-to-n8n-mcp-server", ""],
      ["Pipedream", "Connect apps and automate tasks across APIs", "https://mcp.pipedream.com/configuration", "https://mcp.pipedream.net/v2"],
      ["Apify", "Find and run web data extraction tools", "https://docs.apify.com/mcp", "https://mcp.apify.com"],
      ["Browserbase / Playwright MCP", "Automate website interactions in a cloud browser", "https://github.com/browserbase/stagehand/blob/main/packages/docs/v3/integrations/mcp/setup.mdx", "https://mcp.browserbase.com/mcp"],
      ["Pinecone / Qdrant", "Index embeddings and search for similar records", "https://github.com/pinecone-io/pinecone-mcp", ""],
      ["Memory / Knowledge Graph MCP", "Store and retrieve facts and relationships across chats", "https://github.com/modelcontextprotocol/servers/blob/main/src/memory/README.md", ""],
      ["Trigger.dev", "Inspect background tasks, deployments and run history", "https://trigger.dev/changelog/remote-mcp", "https://mcp.trigger.dev/mcp", {auth_type:'oauth', required_credentials:['Trigger.dev workspace authorization'], setup_note:'Select the project and limit the grant to the required task permissions.'}],
      ["Inngest", "Inspect event-driven functions, run history and traces", "https://www.inngest.com/docs/ai-dev-tools/mcp", "https://api.inngest.com/mcp", {auth_type:'oauth', required_credentials:['Inngest Cloud authorization'], setup_note:'Inngest Cloud also supports a bearer API key. Start with read-only permissions.'}],
      ["E2B", "Connect to MCP tools exposed by a configured E2B sandbox", "https://e2b.dev/integrations/mcp", "", {setup_kind:'custom_mcp', required_credentials:['Sandbox gateway URL and credential'], setup_note:'Set up an authenticated HTTPS gateway in your sandbox before connecting. Studio does not provision the sandbox.'}],
      ["Letta", "Inspect persistent agents and their saved memory", "https://docs.letta.com/platform/hosted-mcp", "https://api.letta.com/mcp", {auth_type:'bearer', required_credentials:['Letta project API key'], setup_note:'Start with read-only access. Running a Letta agent can consume provider credits.'}],
      ["Mem0", "Search persistent memory through a configured OpenMemory server", "https://mem0.ai/library/coding-agents/how-to-make-your-clients-more-context-aware-with-openmemory-mcp", "", {setup_kind:'custom_mcp', required_credentials:['OpenMemory HTTPS MCP endpoint'], setup_note:'Use your authenticated, HTTPS-accessible OpenMemory server.'}],
      ["Cognee", "Search an existing knowledge graph and retrieve context", "https://github.com/topoteretes/cognee/blob/main/cognee-mcp/README.md", "", {setup_kind:'custom_mcp', required_credentials:['Cognee HTTPS MCP endpoint'], setup_note:'Deploy the Cognee MCP server in your chosen mode with authenticated HTTPS access.'}],
      ["Mastra", "Discover tools on a deployed Mastra workspace", "https://mastra.ai/docs/server/mcp", "", {setup_kind:'custom_mcp', auth_type:'bearer', required_credentials:['Mastra HTTPS MCP endpoint', 'Deployment access token'], setup_note:'Use your deployed Mastra application’s built-in MCP endpoint with server-side access controls.'}],
    ]],
    ["Meta-Prompting, Eval & AI Ops", [
      ["@plugin-creator (OpenAI)", "Build plugin packages with skills and tools", "https://developers.openai.com/plugins/build/plugins", ""],
      ["Prompt Optimizer / DSPy", "Improve prompts against examples and evaluation metrics", "https://dspy.ai/current/api/optimizers/", ""],
      ["LangSmith / Helicone", "Review model traces, usage, costs and response times", "https://docs.helicone.ai/integrations/tools/mcp", ""],
      ["OpenRouter / Model Compare", "Compare model pricing, capabilities and performance", "https://openrouter.ai/mcp", "https://mcp.openrouter.ai/mcp"],
      ["OpenRouter API Key", "Read the current API key’s usage and limits", "https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key", "https://openrouter.ai/api/v1/key", {native_provider:'openrouter-usage', auth_type:'bearer', cost_kind:'free', required_credentials:['OpenRouter API key'], setup_note:'This read-only connection checks key usage and limits.'}],
      ["Braintrust", "List evaluation and observability projects", "https://docs.braintrust.dev/api-reference/projects/list-projects", "https://api.braintrust.dev/v1/project", {native_provider:'braintrust', auth_type:'bearer', cost_kind:'free', required_credentials:['Braintrust API key'], setup_note:'Use a key with read access to the projects you want to inspect.'}],
      ["Langfuse", "Inspect project prompts, evaluations and model traces", "https://langfuse.com/docs/api-and-data-platform/features/mcp-server", "https://us.cloud.langfuse.com/api/public/mcp", {auth_type:'bearer', required_credentials:['Langfuse project secret key'], setup_note:'Use the MCP URL for your Langfuse project’s region or self-hosted deployment.'}],
      ["Arize Phoenix", "Query traces and evaluate AI application performance", "https://arize.com/blog/phoenix-mcp-sql-code-mode/", "", {setup_kind:'custom_mcp', auth_type:'bearer', required_credentials:['Phoenix HTTPS MCP endpoint', 'Phoenix API key'], setup_note:'Copy the MCP URL from your Phoenix deployment and use a scoped key.'}],
      ["LiteLLM", "Discover tools published by a LiteLLM gateway", "https://docs.litellm.ai/docs/proxy/client_setup/overview", "", {setup_kind:'custom_mcp', auth_type:'bearer', required_credentials:['LiteLLM HTTPS MCP endpoint', 'LiteLLM virtual key'], setup_note:'Connect to your gateway’s MCP endpoint using a key restricted to the intended tools.'}],
      ["Portkey", "Access tools exposed by your Portkey MCP gateway", "https://portkey.ai/blog/introducing-the-mcp-gateway/", "", {setup_kind:'custom_mcp', required_credentials:['Portkey HTTPS MCP gateway endpoint', 'Gateway authorization'], setup_note:'Use the endpoint and credentials for your organization’s configured MCP gateway.'}],
      ["Modal", "Inspect workspace environments and find compute documentation", "https://modal.com/docs/guide/mcp", "https://mcp.modal.com/mcp", {auth_type:'oauth', cost_kind:'paid', required_credentials:['Modal workspace authorization'], setup_note:'Choose the relevant Modal environment. Launching compute can incur usage charges.'}],
      ["Fireworks AI", "List Fireworks accounts and model metadata", "https://docs.fireworks.ai/api-reference/list-accounts", "https://api.fireworks.ai/v1/accounts", {native_provider:'fireworks-ai', auth_type:'bearer', cost_kind:'free', required_credentials:['Fireworks AI API key'], setup_note:'The Studio adapter reads account and model metadata.'}],
      ["Groq", "List available models and their metadata", "https://console.groq.com/docs/models", "https://api.groq.com/openai/v1/models", {native_provider:'groq', auth_type:'bearer', cost_kind:'free', required_credentials:['Groq API key'], setup_note:'The Studio adapter reads model metadata.'}],
      ["Cerebras", "List available inference models", "https://inference-docs.cerebras.ai/api-reference/models/list-models", "https://api.cerebras.ai/v1/models", {native_provider:'cerebras', auth_type:'bearer', cost_kind:'free', required_credentials:['Cerebras API key'], setup_note:'The Studio adapter reads model metadata.'}],
    ]],
    ["Legal, Compliance & Security", [
      ["DocuSign", "Review agreements and track signature requests", "https://developers.docusign.com/platform/mcp-server/authentication-scopes", "https://mcp.docusign.com/mcp"],
      ["PandaDoc", "Prepare proposals and check document status", "https://developers.pandadoc.com/docs/getting-started-with-mcp", "https://mcp.pandadoc.com/v1/mcp"],
      ["Termly / iubenda", "Check site trackers and manage cookie policies in iubenda", "https://www.iubenda.com/en/help/222393-how-to-connect-iubenda-to-claude-and-chatgpt/", "https://mcp-server.iubenda.com/mcp"],
      ["1Password / Vault MCP", "Manage secret references with a local vault connector", "https://marketplace.1password.com/integration/mcp-server-for-codex", ""],
      ["Snyk / Socket", "Review package and dependency risks with Socket", "https://docs.socket.dev/docs/remote-socket-mcp", "https://mcp.socket.dev/"],
    ]],
    ["Local/Canadian Business, Tax & Logistics", [
      ["CRA My Business / GST-HST Lookup", "Confirm GST/HST registration in the CRA registry", "https://www.canada.ca/en/revenue-agency/services/e-services/digital-services-businesses/confirming-a-gst-hst-account-number.html", ""],
      ["Canada Post", "Track parcels and manage Canadian shipments", "https://developer-developpeur.canadapost-postescanada.ca/devportal-portaildesdeveloppeurs/ship-parcels", ""],
      ["Chit Chats", "Look up Canadian and cross-border shipment details", "https://chitchats.com/docs/api/v1", "", {native_provider:'chit-chats', auth_type:'bearer', cost_kind:'free', required_credentials:['Chit Chats client ID', 'Chit Chats API access token'], setup_note:'Find your client ID and API access token in Settings → Developer → API Access Tokens.'}],
      ["Stallion Express", "Look up shipments and existing shipment rates", "https://docs.stallion.ca/", "https://ship.stallion.ca/api/v5/", {native_provider:'stallion-express', auth_type:'bearer', cost_kind:'free', required_credentials:['Stallion Express API token'], scopes:['shipments:read', 'rates:read (optional)'], setup_note:'Create a token under Settings → Integrations → API with shipments:read. Add rates:read for quotes on existing shipments.'}],
      ["Wise", "Review balances and transfer activity with read-only access", "https://docs.wise.com/mcp/wise-mcp", "https://mcp.wise.com/mcp"],
      ["Wave", "Review invoices and connect bookkeeping workflows", "https://developer.waveapps.com/hc/en-us", ""],
    ]],
    ["Audio, Meetings & Knowledge Capture", [
      ["Granola / Otter.ai", "Find meeting notes and decisions via Granola", "https://www.granola.ai/blog/granola-mcp", "https://mcp.granola.ai/mcp"],
      ["Fireflies.ai", "Search meeting transcripts and review action items", "https://guide.fireflies.ai/articles/8272956938-learn-about-the-fireflies-mcp-server-model-context-protocol", "https://api.fireflies.ai/mcp"],
      ["Loom", "Find recordings, transcripts and comments via Atlassian", "https://support.atlassian.com/loom/docs/loom-mcp-tools/", "https://mcp.atlassian.com/v2/mcp"],
      ["Readwise Reader", "Search saved articles, highlights and reading lists", "https://readwise.io/mcp", "https://mcp2.readwise.io/mcp"],
      ["Whisper / AssemblyAI", "Transcribe and summarize recordings with AssemblyAI", "https://www.assemblyai.com/docs/mcp-server", "https://mcp.assemblyai.com/mcp"],
      ["Calendly", "Check availability and review scheduled meetings", "https://developer.calendly.com/docs/mcp/calendly-mcp-server", "https://mcp.calendly.com"],
    ]],
  ];
  const catalog = groups.flatMap(([category, entries]) => entries.map(([name, purpose, guide, endpoint, setup = {}]) => ({
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    category, name, purpose, guide, endpoint,
    setup_kind: setup.native_provider ? 'native' : endpoint ? 'remote_mcp' : 'custom_mcp',
    ...setup
  })));
  const preset = plugin => ({
    name: plugin.name, endpoint: plugin.endpoint, guide: plugin.guide, native_provider: plugin.native_provider, setup_note: plugin.setup_note,
    auth_type: plugin.auth_type || (plugin.native_provider || ['github','browserbase-playwright-mcp'].includes(plugin.id) ? 'bearer' : 'oauth'),
    cost_kind: plugin.cost_kind || (plugin.native_provider || ['gmail','stripe'].includes(plugin.id) ? 'free' : 'unknown'),
    // A permission request, not a guarantee of provider support. Native read-only
    // adapters and Semrush's reporting token stay read only; OAuth still requires consent.
    allow_writes: plugin.native_provider ? plugin.write_capable === true : plugin.id !== 'semrush',
    confirm_writes: true
  });

  const endpointKey = value => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.origin + url.pathname.replace(/\/+$/, '') + url.search : '';
    } catch { return ''; }
  };
  const normalizeName = value => String(value || '').trim().toLowerCase();
  const byEndpoint = new Map();
  for (const plugin of catalog) {
    if (plugin.shares_connection_with) continue;
    const key = endpointKey(plugin.endpoint);
    if (key) byEndpoint.set(key, byEndpoint.has(key) ? null : plugin.id);
  }
  function matchConnection(account) {
    if (account.transport === 'openapi') return null;
    if (account.provider_id) return catalog.find(plugin => plugin.native_provider === account.provider_id || plugin.id === account.provider_id)?.id;
    const key = endpointKey(account.endpoint);
    const named = catalog.find(plugin => normalizeName(plugin.name) === normalizeName(account.name));
    if (named && (!named.endpoint || endpointKey(named.endpoint) === key)) return named.shares_connection_with || named.id;
    return byEndpoint.get(key);
  }

  // Adding is a private workspace preference. Only explicit form submission in
  // the separate setup step can create a connection or start authorization.
  function mount({root, node, button, edit, selected, change, resetScroll, connectedAccounts, renderAccount, focusAccount, guideLink, importApi}) {
    const actions = node('div','st-resource-actions st-plugin-actions');
    const browse = button('Browse plugins','st-button st-primary', () => show(true));
    const custom = button('Add MCP connection','st-text-button', () => edit());
    actions.append(browse, custom);
    if (importApi) actions.append(button('Import OpenAPI','st-text-button',importApi));
    const saved = node('div','st-plugin-saved'), directory = node('div','st-plugin-directory');
    const filters = node('div','st-plugin-filters'), search = node('input'), category = node('select'), status = node('select');
    search.type = 'search'; search.placeholder = 'Search ' + catalog.length + ' plugins'; search.setAttribute('aria-label','Search plugins');
    category.setAttribute('aria-label','Plugin category');
    status.setAttribute('aria-label','Plugin status');
    for (const [value, label] of [['all','All statuses'], ['installed','Installed'], ['connected','Connected'], ['disconnected','Not connected'], ['attention','Needs attention']]) {
      const option = node('option',null,label); option.value = value; status.append(option);
    }
    for (const text of ['All categories', ...groups.map(([title]) => title)]) {
      const option = node('option',null,text); option.value = text === 'All categories' ? '' : text; category.append(option);
    }
    const count = node('span','st-form-help'), list = node('div','st-plugin-results');
    count.setAttribute('role','status');
    const more = button('Show more','st-text-button', () => {
      const offset = limit; limit += 20; render(); list.children[offset]?.querySelector('button')?.focus();
    });
    const back = button('My plugins','st-text-button', () => show(false));
    const summary = node('div','st-plugin-summary'), bulk = button('Add matching plugins','st-text-button', async () => {
      if (pending || !matchingUninstalled.length) return;
      pending = true; bulk.disabled = true;
      try { if (await change(matchingUninstalled, true) && root.isConnected) render(); }
      finally { pending = false; bulk.disabled = false; if (bulk.hidden && root.isConnected) search.focus({preventScroll:true}); }
    });
    summary.append(count, bulk);
    filters.append(search, category, status);
    directory.append(back, filters, node('p','st-form-help','Add plugins to save them. Connect each account separately.'), summary, list, more);
    root.prepend(actions, saved, directory);
    const other = [...root.children].filter(child => child !== directory);
    let limit = 20, savedLimit = 20, pending = false, matchingUninstalled = [];
    const moreSaved = button('Show more saved plugins','st-text-button', () => {
      const offset = savedLimit; savedLimit += 20; render(); saved.children[offset]?.querySelector('button')?.focus();
    });
    function show(open) {
      for (const child of other) child.hidden = open;
      directory.hidden = !open;
      render(); resetScroll();
      (open ? search : browse).focus({preventScroll:true});
    }
    function row(plugin, added, accounts, accountsKnown) {
      const item = node('div','st-plugin-item');
      item.dataset.plugin = plugin.id; item.setAttribute('role','group'); item.setAttribute('aria-label',plugin.name);
      const text = node('div','st-plugin-copy'), heading = node('div','st-service-identity');
      const icon = modules.apps?.icon(plugin.id) || node('span','st-plugin-monogram',plugin.name.split(/\s+/).slice(0,2).map(word => word.at(0)).join('').toUpperCase());
      icon.setAttribute('aria-hidden','true'); heading.append(icon, node('strong',null,plugin.name));
      const meta = node('div','st-plugin-meta');
      const connectedCount = accounts.filter(account => account.state === 'connected').length;
      const setup = plugin.native_provider ? 'Built-in adapter' : plugin.endpoint ? 'MCP preset' : accounts.length ? 'Custom MCP' : plugin.setup_kind === 'provider_support' ? 'Provider setup required' : 'Custom MCP setup required';
      meta.append(node('span',null,plugin.category), node('span',null,added || accounts.length ? 'Installed' : 'Available'), node('span',null,setup));
      if (accountsKnown) {
        meta.append(node('span',null,connectedCount ? connectedCount === 1 ? 'Connected' : `${connectedCount} connected` : 'Not connected'));
        if (accounts.some(needsAttention)) meta.append(node('span',null,'Needs attention'));
      }
      text.append(heading, node('p',null,plugin.purpose), meta);
      const actions = node('div','st-plugin-controls');
      const configure = !accounts.length && accountsKnown && button('Set up','st-button', () => edit(preset(catalog.find(entry => entry.id === plugin.shares_connection_with) || plugin)));
      if (configure) configure.setAttribute('aria-label','Set up ' + plugin.name);
      if (accounts.length && directory.hidden) {
        actions.append(button('Manage connection','st-button', () => focusAccount(accounts[0].id)));
      } else if (added && configure) actions.append(configure);
      if (directory.hidden || !accounts.length || added) {
        const label = added ? 'Remove' : 'Add';
        const toggle = button(label,added ? 'st-text-button' : 'st-button', async () => {
          if (pending) return;
          pending = true; toggle.disabled = true;
          try {
            const success = await change([plugin.id], !added);
            if (!root.isConnected) return;
            if (!success) { toggle.disabled = false; toggle.focus(); return; }
            const order = [plugin.id, item.nextElementSibling?.dataset.plugin, item.previousElementSibling?.dataset.plugin];
            render();
            const panel = directory.hidden ? saved : list;
            const next = order.map(id => [...panel.children].find(child => child.dataset.plugin === id)).find(Boolean);
            (next?.querySelector('button') || (directory.hidden ? browse : search)).focus({preventScroll:true});
          } finally { pending = false; }
        });
        toggle.setAttribute('aria-label', label + ' ' + plugin.name);
        if (added && accounts.length) toggle.title = 'Remove the saved shortcut. The account remains connected.';
        actions.append(toggle);
      }
      if (!added && configure) actions.append(configure);
      if (plugin.setup_kind === 'provider_support' && !accounts.length) actions.append(guideLink('Provider guide', plugin.guide));
      item.append(text, actions);
      if (!directory.hidden && accounts.length) {
        const connections = node('div','st-plugin-accounts');
        connections.append(...accounts.map(renderAccount)); item.append(connections);
      }
      return item;
    }
    const needsAttention = account => account.state !== 'connected' || account.authorization_pending || account.cost_kind !== 'free';
    function render() {
      const ids = new Set(selected());
      const accounts = connectedAccounts(), accountsByPlugin = new Map();
      for (const account of accounts || []) {
        const id = matchConnection(account);
        if (!id) continue;
        if (!accountsByPlugin.has(id)) accountsByPlugin.set(id,[]);
        accountsByPlugin.get(id).push(account);
      }
      for (const plugin of catalog) {
        if (accountsByPlugin.has(plugin.shares_connection_with)) accountsByPlugin.set(plugin.id,accountsByPlugin.get(plugin.shares_connection_with));
      }
      if (directory.hidden) {
        const plugins = catalog.filter(plugin => ids.has(plugin.id));
        saved.hidden = !plugins.length;
        saved.replaceChildren(...plugins.slice(0,savedLimit).map(plugin => row(plugin,true,accountsByPlugin.get(plugin.id) || [],!!accounts)));
        if (plugins.length > savedLimit) saved.append(moreSaved);
        return;
      }
      const terms = search.value.toLowerCase().trim().split(/\s+/);
      const results = catalog.filter(plugin => {
        if (category.value && category.value !== plugin.category) return false;
        if (!terms.every(word => `${plugin.name} ${plugin.purpose} ${plugin.category}`.toLowerCase().includes(word))) return false;
        const linked = accountsByPlugin.get(plugin.id) || [];
        const hasConnection = linked.some(account => account.state === 'connected');
        switch (status.value) {
          case 'installed': return ids.has(plugin.id) || linked.length > 0;
          case 'connected': return hasConnection;
          case 'disconnected': return Boolean(accounts) && !hasConnection;
          case 'attention': return linked.some(needsAttention) || (!linked.length && plugin.setup_kind === 'provider_support');
          default: return true;
        }
      });
      count.textContent = results.length === 1 ? '1 plugin' : results.length + ' plugins';
      more.hidden = results.length <= limit;
      const shown = results.slice(0,limit);
      matchingUninstalled = results.filter(plugin => !ids.has(plugin.id) && !accountsByPlugin.has(plugin.id)).map(plugin => plugin.id);
      bulk.hidden = !matchingUninstalled.length;
      list.replaceChildren(...shown.map(plugin => row(plugin,ids.has(plugin.id),accountsByPlugin.get(plugin.id) || [],!!accounts)));
    }
    search.oninput = category.onchange = status.onchange = () => { limit = 20; render(); };
    directory.hidden = true; render();
    return render;
  }
  modules.plugins = {catalog, mount};
})();
