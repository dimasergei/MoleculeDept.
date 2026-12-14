-- Isolated namespaces for the owner-approved ChatGPT MCP grant and bounded audit log.
-- No RLS, role, or existing browser-auth policy is relaxed.
alter table pure_admin.studio_records drop constraint studio_records_namespace_check;
alter table pure_admin.studio_records add constraint studio_records_namespace_check
  check (namespace in ('connection','oauth','device','job','schedule','mcp_grant','mcp_audit'));
