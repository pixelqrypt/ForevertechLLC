-- Twitch Growth OS cloud copy.
--
-- Run this in the Supabase SQL editor (or `supabase db push`) once per project.
-- Every table is owned by one auth user and protected by row level security, so
-- the public anon key used by the browser can only ever touch that user's rows.
-- Twitch / YouTube credentials are intentionally not stored here.

create or replace function public.tgos_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.tgos_sessions (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  title text not null default '',
  theme text not null default '',
  goal text not null default '',
  status text not null default 'live' check (status in ('live', 'ended')),
  started_at timestamptz not null,
  ended_at timestamptz,
  notes text not null default '',
  agenda jsonb not null default '[]'::jsonb,
  timeline jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table if not exists public.tgos_ctas (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  name text not null default '',
  destination text not null default '',
  kind text not null default 'custom',
  path text not null default '',
  source_context text not null default '',
  launches jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table if not exists public.tgos_ideas (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  session_id text,
  title text not null default '',
  description text not null default '',
  category text not null default 'other',
  status text not null default 'new' check (status in ('new', 'grouped', 'promoted', 'archived')),
  votes integer not null default 0,
  merged_into text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table if not exists public.tgos_polls (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  session_id text,
  question text not null default '',
  options jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table if not exists public.tgos_backlog (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  title text not null default '',
  description text not null default '',
  category text not null default 'other',
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  status text not null default 'todo' check (status in ('todo', 'doing', 'shipped')),
  source_idea_id text,
  github_issue_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

drop trigger if exists tgos_sessions_touch on public.tgos_sessions;
create trigger tgos_sessions_touch before update on public.tgos_sessions
  for each row execute function public.tgos_touch();

drop trigger if exists tgos_ctas_touch on public.tgos_ctas;
create trigger tgos_ctas_touch before update on public.tgos_ctas
  for each row execute function public.tgos_touch();

drop trigger if exists tgos_ideas_touch on public.tgos_ideas;
create trigger tgos_ideas_touch before update on public.tgos_ideas
  for each row execute function public.tgos_touch();

drop trigger if exists tgos_polls_touch on public.tgos_polls;
create trigger tgos_polls_touch before update on public.tgos_polls
  for each row execute function public.tgos_touch();

drop trigger if exists tgos_backlog_touch on public.tgos_backlog;
create trigger tgos_backlog_touch before update on public.tgos_backlog
  for each row execute function public.tgos_touch();

alter table public.tgos_sessions enable row level security;
alter table public.tgos_ctas enable row level security;
alter table public.tgos_ideas enable row level security;
alter table public.tgos_polls enable row level security;
alter table public.tgos_backlog enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['tgos_sessions', 'tgos_ctas', 'tgos_ideas', 'tgos_polls', 'tgos_backlog']
  loop
    execute format('drop policy if exists owner_select on public.%I', t);
    execute format('drop policy if exists owner_insert on public.%I', t);
    execute format('drop policy if exists owner_update on public.%I', t);
    execute format('drop policy if exists owner_delete on public.%I', t);
    execute format(
      'create policy owner_select on public.%I for select using (owner_id = auth.uid())', t
    );
    execute format(
      'create policy owner_insert on public.%I for insert with check (owner_id = auth.uid())', t
    );
    execute format(
      'create policy owner_update on public.%I for update using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t
    );
    execute format(
      'create policy owner_delete on public.%I for delete using (owner_id = auth.uid())', t
    );
  end loop;
end;
$$;
