const {test}=require('node:test');
const assert=require('node:assert/strict');
const {catalog,matchConnection}=require('../admin-studio-plugins');
test('catalog contains exactly the requested integrations, grouped in order',()=>{
 assert.deepEqual(catalog.map(x=>x.name),["GitHub","Vercel","Supabase","Neon","PURE Studio Admin","Browser","RunPod","TinyFish","Google Analytics","Google Search Console","Semrush","Ahrefs","Supermetrics","Typefully","Figma","Framer","Higgsfield","Shopify","Stripe","Gmail","Google Calendar","Google Drive"]);
});
test('matches saved connections by approved endpoint rather than display name',()=>{
 assert.equal(matchConnection({name:'Renamed Supabase',endpoint:'https://mcp.supabase.com/mcp?project_ref=work'}),'supabase');
 assert.equal(matchConnection({endpoint:'https://api.ahrefs.com/v3/public/domain-rating-free'}),'ahrefs');
 assert.equal(matchConnection({endpoint:'https://api.ahrefs.com/mcp/mcp'}),'ahrefs');
 assert.equal(matchConnection({endpoint:'https://gmailmcp.googleapis.com/mcp/v1self/'}),'gmail');
 assert.equal(matchConnection({endpoint:'https://my-shop.myshopify.com/api/mcp'}),'shopify');
 assert.equal(matchConnection({name:'Posts',endpoint:'https://mcp.typefully.com/mcp'}),'typefully');
 assert.equal(matchConnection({name:'Typefully',endpoint:'https://mcp.typefully.com.evil.example/mcp'}),null);
 assert.equal(matchConnection({name:'GitHub',endpoint:'https://unrelated.example/mcp'}),null);
 assert.equal(matchConnection({endpoint:'https://api.githubcopilot.com/mcp/',openapi:{}}),null);
 assert.equal(matchConnection({endpoint:'https://searchconsole.googleapis.com/mcp'}),'google-search-console');
 assert.equal(matchConnection({endpoint:'https://mcp.neon.tech/mcp'}),'neon');
 assert.equal(matchConnection({endpoint:'https://analyticsdata.googleapis.com/mcp/v1'}),'google-analytics-4');
 assert.equal(matchConnection({endpoint:'https://searchconsole.googleapis.com.evil.example/mcp'}),null);
});
