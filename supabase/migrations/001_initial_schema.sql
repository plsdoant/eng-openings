-- ============================================================================
-- Eng Openings: one person's workspace, with row level security
-- Run this in the SQL Editor of a new Supabase project of its own, then run
-- 002_job_records.sql and supabase/set_owner.sql. Running it again does no
-- harm, as long as 002 is run again after it.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Single-user workspace lock
-- ----------------------------------------------------------------------------
create table if not exists public.workspace_owner (
  id int primary key default 1 check (id = 1),
  email text not null,
  created_at timestamptz not null default now()
);

alter table public.workspace_owner enable row level security;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    auth.role() = 'authenticated'
    and exists (
      select 1
      from public.workspace_owner o
      where o.id = 1
        and lower(o.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    );
$$;

-- Nobody becomes the owner by signing in. Until set_owner.sql has been run,
-- is_owner() is false for everyone and every table below reads as empty.

drop policy if exists "Owner can view workspace_owner" on public.workspace_owner;
create policy "Owner can view workspace_owner"
  on public.workspace_owner for select
  using (public.is_owner());

-- ----------------------------------------------------------------------------
-- 2. Watcher state & details cache (replaces seen.json & details.json in git)
-- ----------------------------------------------------------------------------
create table if not exists public.watcher_meta (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.seen_keys (
  key text primary key,
  -- When a listing last needed it, in epoch seconds. The bot drops old ones.
  last_seen_ts bigint not null
);

create index if not exists seen_keys_last_seen_idx on public.seen_keys (last_seen_ts);

create table if not exists public.job_details_cache (
  job_id text primary key,
  fetched_at bigint not null default 0,
  ok boolean not null default false,
  tries int not null default 0,
  via text,
  error text,
  details jsonb
);

alter table public.watcher_meta enable row level security;
alter table public.seen_keys enable row level security;
alter table public.job_details_cache enable row level security;

drop policy if exists "Owner can read watcher_meta" on public.watcher_meta;
create policy "Owner can read watcher_meta"
  on public.watcher_meta for select
  using (public.is_owner());

drop policy if exists "Owner can read seen_keys" on public.seen_keys;
create policy "Owner can read seen_keys"
  on public.seen_keys for select
  using (public.is_owner());

drop policy if exists "Owner can read job_details_cache" on public.job_details_cache;
create policy "Owner can read job_details_cache"
  on public.job_details_cache for select
  using (public.is_owner());

-- ----------------------------------------------------------------------------
-- 3. Jobs feed (populated by job_bot.py + details.py)
-- ----------------------------------------------------------------------------
create table if not exists public.jobs (
  id text primary key,
  dedupe_key text,
  req_id text,
  title text not null,
  company text not null,
  company_key text not null,
  locations text[] not null default '{}',
  terms text[] not null default '{}',
  url text not null,
  posted_ts bigint not null default 0,
  updated_ts bigint not null default 0,
  first_seen_ts bigint not null default 0,
  last_seen_ts bigint not null default 0,
  source text not null,
  board text,
  family text,
  category text,
  sponsorship text,
  degrees text[] not null default '{}',
  company_url text,
  details jsonb,
  seen_keys text[] not null default '{}',
  is_active boolean not null default true
);

create index if not exists jobs_active_posted_idx on public.jobs (is_active, posted_ts desc);
create index if not exists jobs_active_first_seen_idx on public.jobs (is_active, first_seen_ts desc);
create index if not exists jobs_company_key_idx on public.jobs (company_key);
create index if not exists jobs_req_id_idx on public.jobs (req_id) where req_id is not null and req_id <> '';

alter table public.jobs enable row level security;

drop policy if exists "Owner can read jobs" on public.jobs;
create policy "Owner can read jobs"
  on public.jobs for select
  using (public.is_owner());

-- ----------------------------------------------------------------------------
-- 4. Company rules (explicit Prefer / Hide) & Dismissed individual postings
-- ----------------------------------------------------------------------------
create table if not exists public.company_rules (
  company_key text primary key,
  company_name text not null,
  rule text not null check (rule in ('prefer', 'hide')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dismissed_jobs (
  job_id text primary key,
  company text,
  title text,
  dismissed_at timestamptz not null default now()
);

alter table public.company_rules enable row level security;
alter table public.dismissed_jobs enable row level security;

drop policy if exists "Owner full access on company_rules" on public.company_rules;
create policy "Owner full access on company_rules"
  on public.company_rules for all
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists "Owner full access on dismissed_jobs" on public.dismissed_jobs;
create policy "Owner full access on dismissed_jobs"
  on public.dismissed_jobs for all
  using (public.is_owner())
  with check (public.is_owner());

-- ----------------------------------------------------------------------------
-- 5. Application tracker (aligned with Google Sheet + Claude Mailbox Agent)
-- ----------------------------------------------------------------------------
create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  job_id text references public.jobs(id) on delete set null,
  company text not null,
  company_key text not null,
  role text not null,
  req_id text not null default '',
  status text not null default 'Waiting response' check (
    status in (
      'Saved',
      'Waiting response',
      'No response',
      'Assessment',
      'Interviewing',
      'Offer',
      'Rejected',
      'Withdrawn'
    )
  ),
  applied_date date not null default current_date,
  last_update date not null default current_date,
  latest_email text not null default '',
  job_url text not null default '',
  locations text[] not null default '{}',
  source text not null default 'manual',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists applications_status_update_idx on public.applications (status, last_update desc, applied_date desc);
create index if not exists applications_company_key_idx on public.applications (company_key);
create index if not exists applications_req_id_idx on public.applications (req_id) where req_id <> '';
create index if not exists applications_job_id_idx on public.applications (job_id) where job_id is not null;

create table if not exists public.application_events (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  actor text not null default 'manual' check (actor in ('manual', 'agent', 'sheet_import')),
  from_status text,
  to_status text,
  note text not null default '',
  email_url text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists application_events_app_idx on public.application_events (application_id, created_at desc);

alter table public.applications enable row level security;
alter table public.application_events enable row level security;

drop policy if exists "Owner full access on applications" on public.applications;
create policy "Owner full access on applications"
  on public.applications for all
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists "Owner full access on application_events" on public.application_events;
create policy "Owner full access on application_events"
  on public.application_events for all
  using (public.is_owner())
  with check (public.is_owner());

-- Keep updated_at current automatically
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_applications_updated_at on public.applications;
create trigger trg_applications_updated_at
  before update on public.applications
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_company_rules_updated_at on public.company_rules;
create trigger trg_company_rules_updated_at
  before update on public.company_rules
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 6. The bot's lookups
-- ----------------------------------------------------------------------------
-- It runs every 15 minutes with nothing kept between runs. These answer its
-- questions here, so it doesn't download whole tables each time. Each returns
-- one JSON value, because the API cuts lists of rows off at 1,000.

-- lookups is {job: [keys that mean it was seen]}. Returns the jobs with none
-- stored, and which of keys are missing or were last saved before touch_before.
create or replace function public.bot_unseen(lookups jsonb, keys text[], touch_before bigint)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'jobs', (
      select coalesce(jsonb_agg(l.key), '[]')
      from jsonb_each(lookups) l
      where not exists (
        select 1 from jsonb_array_elements_text(l.value) k join seen_keys s on s.key = k)),
    'keys', (
      select coalesce(jsonb_agg(k), '[]')
      from unnest(keys) k left join seen_keys s on s.key = k
      where s.key is null or s.last_seen_ts < touch_before));
$$;

-- [[id, first_seen_ts, key], ...], oldest first, for the stored jobs that
-- lookups match. One key for each match: the job's own if it has that, null if
-- that is the stored id.
create or replace function public.bot_known_jobs(lookups jsonb)
returns jsonb
language sql
stable
set search_path = public
as $$
  with asked as (
    select l.key as job, k from jsonb_each(lookups) l, jsonb_array_elements_text(l.value) k
  ), stored as (
    select id, first_seen_ts, k from jobs, unnest(seen_keys) k
  ), found as (
    select distinct on (a.job, s.id) s.id, s.first_seen_ts, nullif(a.k, s.id) as key
    from asked a join stored s using (k)
    order by a.job, s.id, a.k = a.job desc, a.k = s.id desc, a.k
  )
  select coalesce(jsonb_agg(jsonb_build_array(id, first_seen_ts, key)
                            order by nullif(first_seen_ts, 0) nulls last, id), '[]')
  from (select distinct * from found) f;
$$;

-- The open jobs that aren't in live, with what decides whether to close them.
create or replace function public.bot_unlisted_jobs(live text[])
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'title', title, 'company', company, 'family', family, 'source', source,
    'posted', posted_ts, 'first_seen', first_seen_ts,
    'seen_keys', array(select k from unnest(seen_keys) k where k !~ '^(dk|dn|pid):'))), '[]')
  from jobs
  where is_active and id <> all (live);
$$;

-- {id: entry} for the postings already tried, without the details themselves.
create or replace function public.bot_details(ids text[])
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_object_agg(job_id, case
    when ok then jsonb_strip_nulls(jsonb_build_object('ok', true, 'places', details -> 'places'))
    else jsonb_build_object('ok', false, 'at', fetched_at, 'tries', tries, 'error', error) end), '{}')
  from job_details_cache
  where job_id = any (ids);
$$;

-- Copies cached details onto the jobs. listings is {jobs.id: its cache id}.
create or replace function public.bot_fill_details(listings jsonb)
returns void
language sql
set search_path = public
as $$
  update jobs j
  set details = nullif(c.details - 'places', '{}'::jsonb)
  from jsonb_each_text(listings) l join job_details_cache c on c.job_id = l.value
  where j.id = l.key and c.ok
    and j.details is distinct from nullif(c.details - 'places', '{}'::jsonb);
$$;

-- Deletes jobs that are closed and were last listed before closed_before,
-- never one that was applied to, saved or passed on, and details read before
-- read_before that no open job uses. seen_keys isn't touched.
create or replace function public.bot_prune(closed_before bigint, read_before bigint)
returns jsonb
language sql
set search_path = public
as $$
  with old_jobs as (
    delete from jobs j
    where not j.is_active and j.last_seen_ts < closed_before
      and not exists (select 1 from dismissed_jobs d where d.job_id = j.id)
      and not exists (
        select 1 from applications a
        where a.job_id = j.id
          or (a.job_url <> '' and a.job_url = j.url)
          or (a.req_id <> '' and a.req_id = j.req_id and a.company_key = j.company_key))
    returning 1
  ), old_details as (
    delete from job_details_cache c
    where c.fetched_at < read_before
      and not exists (
        select 1 from jobs j where j.is_active and c.job_id = any (j.seen_keys))
    returning 1
  )
  select jsonb_build_object('jobs', (select count(*) from old_jobs),
                            'details', (select count(*) from old_details));
$$;

-- ----------------------------------------------------------------------------
-- 7. API Role Grants (RLS still restricts authenticated access solely to owner)
-- ----------------------------------------------------------------------------
-- anon gets nothing: /browse reads through the server with the service key.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon;
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant select on public.workspace_owner, public.jobs, public.watcher_meta to authenticated;
grant select, insert, update, delete on
  public.company_rules, public.dismissed_jobs, public.applications, public.application_events
  to authenticated;
grant execute on function public.is_owner() to authenticated, service_role;

-- The bot's functions are for the bot alone. Supabase lets signed-in users call
-- new functions unless told otherwise.
revoke all on function
  public.bot_unseen(jsonb, text[], bigint), public.bot_known_jobs(jsonb),
  public.bot_unlisted_jobs(text[]), public.bot_details(text[]),
  public.bot_fill_details(jsonb), public.bot_prune(bigint, bigint)
  from public, anon, authenticated;
grant execute on function
  public.bot_unseen(jsonb, text[], bigint), public.bot_known_jobs(jsonb),
  public.bot_unlisted_jobs(text[]), public.bot_details(text[]),
  public.bot_fill_details(jsonb), public.bot_prune(bigint, bigint)
  to service_role;

notify pgrst, 'reload schema';

