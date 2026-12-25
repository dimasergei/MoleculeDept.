begin;
-- The Instagram affiliate assistant: one row for each person it talks with, a log of what happened for the
-- funnel, and public comments that contain a start word. Only the server reads or writes these tables.

-- Where a message came from (story reply, ad, start link) and who wrote an outgoing one.
alter table public.ap_marketing_ig_messages add column if not exists context jsonb not null default '{}'::jsonb;

create table public.ap_marketing_dm_people (
  ig_user_id text not null,
  participant_id text not null check (participant_id ~ '^[0-9]{5,30}$'),
  username text not null default '',
  name text not null default '',
  stage text not null default 'new' check (stage in ('new','qualifying','qualified','link_sent','joined','needs_you','not_a_fit','stopped')),
  -- auto: the assistant may answer. paused: the owner has the chat. stopped: they asked us to stop.
  mode text not null default 'auto' check (mode in ('auto','paused','stopped')),
  source text not null default 'message' check (source in ('message','invitation','keyword','comment','story','ad','link','owner')),
  facts jsonb not null default '{}'::jsonb check (jsonb_typeof(facts) = 'object'),
  -- The newest message that was dealt with, so none is answered twice.
  seen_mid text not null default '',
  tries integer not null default 0,
  retry_at timestamptz,
  claimed_until timestamptz,
  -- What the owner wrote before this moment no longer counts as taking over.
  resumed_at timestamptz,
  nudges integer not null default 0,
  followups integer not null default 0,
  draft text not null default '',
  note text not null default '',
  link_token text not null unique check (link_token ~ '^[a-z0-9]{10}$'),
  link_sent_at timestamptz,
  link_clicked_at timestamptz,
  joined_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (ig_user_id, participant_id)
);
create index ap_marketing_dm_people_recent on public.ap_marketing_dm_people (ig_user_id, updated_at desc);

create table public.ap_marketing_dm_events (
  id bigint generated always as identity primary key,
  ig_user_id text not null,
  participant_id text not null,
  kind text not null check (kind in ('started','answered','nudged','followed_up','asked','link_sent','link_opened','joined','media_sent','handed_over','taken_over','resumed','not_a_fit','stopped','failed')),
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now(),
  foreign key (ig_user_id, participant_id) references public.ap_marketing_dm_people (ig_user_id, participant_id) on delete cascade
);
create index ap_marketing_dm_events_recent on public.ap_marketing_dm_events (ig_user_id, at desc);
create index ap_marketing_dm_events_person on public.ap_marketing_dm_events (ig_user_id, participant_id, at desc);

create table public.ap_marketing_ig_comments (
  comment_id text primary key,
  ig_user_id text not null,
  participant_id text not null,
  username text not null default '',
  media_id text not null default '',
  body text not null default '',
  commented_at timestamptz not null,
  state text not null default 'new' check (state in ('new','sending','sent','skipped','failed')),
  note text not null default '',
  created_at timestamptz not null default now()
);
create index ap_marketing_ig_comments_waiting on public.ap_marketing_ig_comments (ig_user_id, commented_at) where state = 'new';

alter table public.ap_marketing_dm_people enable row level security;
alter table public.ap_marketing_dm_events enable row level security;
alter table public.ap_marketing_ig_comments enable row level security;
revoke all on public.ap_marketing_dm_people, public.ap_marketing_dm_events, public.ap_marketing_ig_comments from public, anon, authenticated;
grant select, insert, update, delete on public.ap_marketing_dm_people, public.ap_marketing_dm_events, public.ap_marketing_ig_comments to service_role;
commit;
