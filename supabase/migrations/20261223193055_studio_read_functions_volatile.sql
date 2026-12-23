-- PostgREST runs STABLE functions in a read-only transaction. Each of these
-- reaches studio_assert_admin, which locks the account row (FOR SHARE), so
-- every call failed with 25006 and Studio reported its storage as unavailable.
-- Volatility is the only change: bodies, owners and grants stay as they are.
alter function public.pure_admin_studio_capabilities(text) volatile;
alter function public.pure_admin_studio_knowledge_history(text,uuid) volatile;
alter function public.pure_admin_studio_knowledge_library(text) volatile;
alter function public.pure_admin_studio_knowledge_search(text,jsonb) volatile;
alter function public.pure_admin_studio_knowledge_source(text,text,uuid) volatile;
alter function public.pure_admin_studio_model_registry(text,text) volatile;
alter function public.pure_admin_studio_research_list(text,boolean) volatile;
alter function public.pure_admin_studio_research_snapshot(text,uuid) volatile;
alter function public.pure_admin_studio_route_health(text) volatile;
alter function public.pure_admin_studio_workflow_catalog(text) volatile;
alter function public.pure_admin_studio_workflow_source(text,uuid,uuid,integer) volatile;
