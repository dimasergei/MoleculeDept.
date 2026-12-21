-- Only the existing server-side Studio ADMIN session can write this table.
-- Drafts, the live snapshot and the next scheduled snapshot are independent.
create table public.pure_journal_posts (
  id text primary key check (id ~ '^(issue|post)-[a-z0-9][a-z0-9-]{0,95}$'),
  version integer not null default 1 check (version > 0),
  draft jsonb not null check (jsonb_typeof(draft) = 'object'),
  published jsonb check (jsonb_typeof(published) = 'object'),
  published_at timestamptz,
  scheduled jsonb check (jsonb_typeof(scheduled) = 'object'),
  scheduled_for timestamptz,
  updated_at timestamptz not null default now(),
  check ((published is null) = (published_at is null)),
  check ((scheduled is null) = (scheduled_for is null))
);
alter table public.pure_journal_posts enable row level security;
revoke all on public.pure_journal_posts from public, anon, authenticated, service_role;
grant select, insert, update on public.pure_journal_posts to service_role;

-- Use database time for embargoes. Keep withdrawn rows with null content so
-- a release removed in Studio cannot be reintroduced by the bundled calendar.
create view public.pure_journal_visible with (security_invoker = true) as
select id,
  case when scheduled_for <= now() then scheduled
       when published_at <= now() then published end as content,
  case when scheduled_for <= now() then scheduled_for
       when published_at <= now() then published_at end as released_at
from public.pure_journal_posts;
revoke all on public.pure_journal_visible from public, anon, authenticated, service_role;
grant select on public.pure_journal_visible to service_role;
