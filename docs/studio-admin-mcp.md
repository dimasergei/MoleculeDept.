# PURE Studio administrative MCP

Private owner integration for ChatGPT. The server uses the existing PURE ADMIN session for explicit OAuth consent; MCP grants are separate and limited to Studio integration administration. It does not impersonate a browser session, expose raw provider secrets, bypass provider authorization, expose generic SQL or run external provider tools.

## Deployment and connection
1. Apply the additive `20261214180000_studio_admin_mcp.sql` migration before deploying.
2. Deploy the reviewed branch. The endpoint is `https://getpurelabs.com/api/studio-admin-mcp`. The OAuth resource and issuer metadata are served at their well-known URLs.
3. In ChatGPT, add a private custom MCP server with that URL, choose OAuth and Client ID Metadata Document registration (CIMD), then authorize while signed into the actual PURE ADMIN account. No shared static admin password is needed.
4. Verify tool discovery and list connections. Test an already connected service, then use the Work-enablement tool only for verified free connections.
5. Provider consent uses a browser-bound link; provider API keys or custom OAuth applications are entered in Studio's encrypted owner setup flow, not in the MCP conversation.
6. Revoke ChatGPT access at `https://getpurelabs.com/studio-admin-oauth/manage`. This does not revoke the providers themselves.

Access tokens last one hour; refresh tokens rotate and expire after 30 days. A new owner authorization replaces the previous ChatGPT grant. Only SHA-256 token and authorization-code digests are stored. The pending code and active grant share a versioned record, so revocation invalidates both. The bridge cannot broaden an existing provider's write permissions or remove its confirmations; those changes require the owner setup page. The server verifies issuer/resource/client, exact redirect, PKCE and grant state; admin mutations are recorded in a bounded owner-scoped audit log. The existing Work cost policy and provider confirmation rules remain in place.

Run `node --test tests/studio-admin-mcp.test.cjs` and the existing Studio suite before production release. Production browser OAuth and provider tests must still be performed; source tests alone do not prove an account is connected.
