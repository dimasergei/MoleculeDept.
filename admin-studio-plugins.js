(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  // Public metadata only. Each row is [name, purpose, provider guide, suggested MCP URL].
  // A blank address requires the user's own compatible bridge or instance.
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
      ["Docker Hub", "Find container images, tags and repository details", "https://docs.docker.com/docker-hub/mcp-server/", ""],
      ["npm / PyPI Search", "Find JavaScript and Python packages and compare versions", "https://docs.npmjs.com/cli/v12/commands/npm-search/", ""],
      ["TinyFish", "Search websites, extract data and automate browser tasks", "https://github.com/tinyfish-io/tinyfish-mcp-server", "https://agent.tinyfish.ai/mcp"],
    ]],
    ["SEO, GEO/AEO & Growth Marketing", [
      ["Ahrefs", "Research backlinks, keyword difficulty and competitor rankings", "https://docs.ahrefs.com/en/mcp/docs/introduction", "https://api.ahrefs.com/mcp/mcp"],
      ["Semrush", "Compare search visibility, keywords and competing domains", "https://developer.semrush.com/api/v4/semrush-mcp/server-setup/", "https://mcp.semrush.com/v2/mcp"],
      ["Google Search Console", "Check search queries, page clicks and indexing issues", "https://developers.google.com/webmaster-tools/v1/getting-started", ""],
      ["Google Analytics 4", "Review site traffic, events and conversions", "https://developers.google.com/analytics/devguides/MCP", ""],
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
    ]],
    ["E-Commerce, Inventory & Payments", [
      ["Shopify", "Search products and variants in a single Shopify store", "https://shopify.dev/docs/agents/catalog/storefront-catalog", ""],
      ["WooCommerce", "Find store orders and manage product listings", "https://developer.woocommerce.com/docs/features/mcp/", ""],
      ["Stripe", "Review payments, subscriptions and customer invoices", "https://docs.stripe.com/mcp", "https://mcp.stripe.com"],
      ["Klaviyo", "Review email campaigns, customer segments and flows", "https://developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server", "https://mcp.klaviyo.com/mcp"],
      ["Shippo", "Compare carrier rates, create labels and track shipments", "https://github.com/goshippo/ai", "https://mcp.shippo.com"],
      ["EasyPost", "Check shipping rates, verify addresses and track parcels", "https://docs.easypost.com/guides/mcp-guide", "https://app-api.easypost.com/mcp"],
      ["Printful", "Check print-on-demand products and fulfillment status", "https://developers.printful.com/docs/", ""],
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
      ["ManyChat", "Manage contacts and automate messaging workflows", "https://help.manychat.com/en/articles/17742089-how-to-generate-a-token-for-the-manychat-api-and-where-to-get-parameters", ""],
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
    ["Advanced AI Agents, Memory & Execution", [
      ["OpenHands", "Run autonomous software-engineering agents in an isolated Agent Canvas or Agent Server deployment", "https://docs.openhands.dev/openhands/usage/agent-canvas/customize-and-settings", "", "none", "unknown", false, "OpenHands is an agent runtime and MCP client, not a vendor-hosted MCP tool server. Deploy OpenHands separately and connect its supported agent/backend interface; do not invent a remote MCP endpoint.", "Agent runtime"],
      ["Trigger.dev", "Build durable background tasks, schedules, retries and human-approved agent workflows", "https://trigger.dev/changelog/official-mcp-server", "", "none", "unknown", false, "The official Trigger.dev MCP currently launches as a local stdio process with npx trigger.dev@latest mcp. Studio's remote HTTPS MCP connector cannot run stdio directly; use a secured, user-hosted HTTPS MCP bridge when available.", "Local MCP"],
      ["Langfuse", "Trace model and tool calls, inspect observations, manage prompts and run evaluations", "https://langfuse.com/docs/api-and-data-platform/features/mcp-server", "https://us.cloud.langfuse.com/api/public/mcp", "bearer", "unknown", false, "US Cloud endpoint shown. Use the matching EU, Japan, HIPAA or self-hosted endpoint for the account's region. Requires a Langfuse API key; write tools remain disabled until explicitly enabled.", "Remote MCP"],
      ["Letta", "Create and message stateful agents with persistent memory across conversations", "https://docs.letta.com/platform/hosted-mcp", "https://api.letta.com/mcp", "bearer", "unknown", false, "Hosted Letta MCP. Requires a Letta API key. Agent creation and messaging are write-capable; keep writes disabled until explicitly authorized.", "Remote MCP"],
      ["E2B", "Provision isolated code sandboxes and expose sandbox-scoped MCP tools through a temporary gateway", "https://e2b.dev/integrations/mcp", "", "none", "unknown", false, "E2B MCP Gateway URLs and bearer tokens are generated per sandbox. Studio needs a provider adapter that provisions the sandbox, obtains the short-lived gateway URL/token, and tears it down. Do not use a guessed static endpoint.", "Dynamic MCP"],
      ["LiteLLM", "Route model requests and govern MCP access through a unified self-hosted AI gateway", "https://docs.litellm.ai/docs/mcp/", "", "bearer", "unknown", false, "Requires your own LiteLLM Proxy deployment and its configured MCP gateway/toolsets. Enter the actual HTTPS endpoint and scoped gateway key when configuring.", "Self-hosted MCP"],
      ["Braintrust", "Inspect production traces, datasets, experiments, prompts and run model evaluations", "https://www.braintrust.dev/docs", "https://api.braintrust.dev/mcp", "oauth", "unknown", false, "US data-plane endpoint. EU organizations should use https://api-eu.braintrust.dev/mcp; self-hosted accounts use their data-plane MCP URL. OAuth or a Braintrust API key is required. Write/evaluation tools can incur usage and remain disabled by default.", "Remote MCP"],
      ["Modal", "Run Python and Bash in isolated cloud sandboxes and manage Modal environments", "https://modal.com/docs/guide/mcp", "https://mcp.modal.com/mcp", "oauth", "unknown", false, "Official hosted MCP is Alpha and uses OAuth. Execution can create or modify billable cloud resources; keep write tools disabled until explicitly enabled and cost-reviewed.", "Remote MCP · Alpha"],
      ["Cognee", "Build and query persistent knowledge graphs and shared agent memory", "https://www.cognee.ai/mcp", "", "none", "unknown", false, "Cognee MCP is currently documented as a self-hosted Docker/Python server. Run it behind an authenticated HTTPS endpoint before adding it here; do not mistake the Cognee REST API URL for an MCP endpoint.", "Self-hosted MCP"],
    ]],
    ["Automation, Glue & Agentic Infrastructure", [
      ["n8n", "Find and run workflows on your n8n instance", "https://docs.n8n.io/connect/connect-to-n8n-mcp-server", ""],
      ["Pipedream", "Connect apps and automate tasks across APIs", "https://mcp.pipedream.com/configuration", "https://mcp.pipedream.net/v2"],
      ["Apify", "Find and run web data extraction tools", "https://docs.apify.com/mcp", "https://mcp.apify.com"],
      ["Browserbase / Stagehand / Playwright", "Operate cloud browsers with Stagehand navigation, observe, act and extract tools", "https://github.com/browserbase/stagehand/blob/main/packages/docs/v3/integrations/mcp/setup.mdx", "https://mcp.browserbase.com/mcp", "bearer", "unknown", false, "Stagehand uses the same official Browserbase MCP endpoint; add one connection, not separate duplicate Browserbase and Stagehand connections.", "Remote MCP", "browserbase-playwright-mcp"],
      ["Pinecone / Qdrant", "Index embeddings and search for similar records", "https://github.com/pinecone-io/pinecone-mcp", ""],
      ["Memory / Knowledge Graph MCP", "Store and retrieve facts and relationships across chats", "https://github.com/modelcontextprotocol/servers/blob/main/src/memory/README.md", ""],
    ]],
    ["Meta-Prompting, Eval & AI Ops", [
      ["@plugin-creator (OpenAI)", "Build plugin packages with skills and tools", "https://developers.openai.com/plugins/build/plugins", ""],
      ["Prompt Optimizer / DSPy", "Improve prompts against examples and evaluation metrics", "https://dspy.ai/current/api/optimizers/", ""],
      ["LangSmith / Helicone", "Review model traces, usage, costs and response times", "https://docs.helicone.ai/integrations/tools/mcp", ""],
      ["OpenRouter / Model Compare", "Compare model pricing, capabilities and performance", "https://openrouter.ai/mcp", "https://mcp.openrouter.ai/mcp"],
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
  const catalog = groups.flatMap(([category, entries]) => entries.map(([name, purpose, guide, endpoint, auth_type, cost_kind, allow_writes, setup_note, kind, stable_id]) => ({
    id: stable_id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    category, name, purpose, guide, endpoint, auth_type, cost_kind, allow_writes, setup_note, kind
  })));
  const preset = plugin => ({
    name: plugin.name, endpoint: plugin.endpoint, guide: plugin.guide, setup_note: plugin.setup_note,
    auth_type: plugin.auth_type || (['github','browserbase-playwright-mcp'].includes(plugin.id) ? 'bearer' : 'oauth'),
    cost_kind: plugin.cost_kind || (['gmail','stripe'].includes(plugin.id) ? 'free' : 'unknown'),
    allow_writes: typeof plugin.allow_writes === 'boolean' ? plugin.allow_writes : ['gmail','stripe','github','vercel'].includes(plugin.id)
  });

  // Adding is a private workspace preference. Only explicit form submission in
  // the separate setup step can create a connection or start authorization.
  function mount({root, node, button, edit, selected, change, resetScroll}) {
    const actions = node('div','st-resource-actions st-plugin-actions');
    const browse = button('Browse plugins','st-button st-primary', () => show(true));
    const custom = button('Add MCP connection','st-text-button', () => edit());
    actions.append(browse, custom);
    const saved = node('div','st-plugin-saved'), directory = node('div','st-plugin-directory');
    const filters = node('div','st-plugin-filters'), search = node('input'), category = node('select');
    search.type = 'search'; search.placeholder = 'Search ' + catalog.length + ' plugins'; search.setAttribute('aria-label','Search plugins');
    category.setAttribute('aria-label','Plugin category');
    for (const text of ['All categories', ...groups.map(([title]) => title)]) {
      const option = node('option',null,text); option.value = text === 'All categories' ? '' : text; category.append(option);
    }
    const count = node('span','st-form-help'), list = node('div','st-plugin-results');
    count.setAttribute('role','status');
    const more = button('Show more','st-text-button', () => {
      const offset = limit; limit += 20; render(); list.children[offset]?.querySelector('button')?.focus();
    });
    const back = button('My plugins','st-text-button', () => show(false));
    filters.append(search, category);
    directory.append(back, filters, node('p','st-form-help','Add a plugin to save it. Set up access separately when you’re ready.'), count, list, more);
    root.prepend(actions, saved, directory);
    const other = [...root.children].filter(child => child !== directory);
    let limit = 20, pending = false;
    function show(open) {
      for (const child of other) child.hidden = open;
      directory.hidden = !open;
      render(); resetScroll();
      (open ? search : browse).focus({preventScroll:true});
    }
    function row(plugin, added) {
      const item = node('div','st-plugin-item');
      item.dataset.plugin = plugin.id; item.setAttribute('role','group'); item.setAttribute('aria-label',plugin.name);
      const text = node('div','st-plugin-copy'), name = node('strong',null,plugin.name);
      const badge = node('span','st-plugin-kind',plugin.kind || (plugin.endpoint ? 'Remote MCP' : 'Custom MCP'));
      text.append(name, badge, node('p',null,plugin.purpose));
      if (plugin.setup_note) text.append(node('p','st-form-help',plugin.setup_note));
      const actions = node('div','st-plugin-controls');
      if (added) {
        const setup = button('Set up','st-button', () => edit(preset(plugin)));
        setup.setAttribute('aria-label','Set up ' + plugin.name); actions.append(setup);
      }
      const label = added ? 'Remove' : 'Add';
      const toggle = button(label,added ? 'st-text-button' : 'st-button', async () => {
        if (pending) return;
        pending = true; toggle.disabled = true;
        try {
          const success = await change(plugin.id, !added);
          if (!root.isConnected) return;
          if (!success) { toggle.disabled = false; toggle.focus(); return; }
          const next = item.nextElementSibling || item.previousElementSibling;
          if (added && directory.hidden) {
            item.remove(); saved.hidden = !saved.children.length;
            (next?.querySelector('button') || browse).focus();
          } else {
            const updated = row(plugin,!added);
            item.replaceWith(updated); updated.querySelector('button').focus({preventScroll:true});
          }
        } finally { pending = false; }
      });
      toggle.setAttribute('aria-label', label + ' ' + plugin.name);
      actions.append(toggle); item.append(text, actions); return item;
    }
    function render() {
      const ids = new Set(selected());
      if (directory.hidden) {
        const plugins = catalog.filter(plugin => ids.has(plugin.id));
        saved.hidden = !plugins.length;
        saved.replaceChildren(...plugins.map(plugin => row(plugin,true)));
        return;
      }
      const terms = search.value.toLowerCase().trim().split(/\s+/);
      const results = catalog.filter(p => (!category.value || category.value === p.category) &&
        terms.every(word => (p.name + ' ' + p.purpose + ' ' + p.category).toLowerCase().includes(word)));
      count.textContent = results.length === 1 ? '1 plugin' : results.length + ' plugins';
      more.hidden = results.length <= limit;
      list.replaceChildren(...results.slice(0,limit).map(p => row(p,ids.has(p.id))));
    }
    search.oninput = category.onchange = () => { limit = 20; render(); };
    directory.hidden = true; render();
    return render;
  }
  modules.plugins = {catalog, mount};
})();
