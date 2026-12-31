-- ============================================================================
-- Permanent job records: a job keeps one id and one posting date for good
-- Run this in the SQL Editor after 001_initial_schema.sql. Running it again
-- does no harm. Until it has been run, the bot works as it did before.
-- ============================================================================

alter table public.jobs
  -- The latest date a source gave it again, after the first. 0 if none did.
  add column if not exists reposted_ts bigint not null default 0,
  -- The first date each source gave: {"jobright": 1796083200}.
  add column if not exists source_dates jsonb not null default '{}'::jsonb,
  -- Times in a row that its source was read and didn't list it.
  add column if not exists misses int not null default 0,
  -- A copy that turned out to be another job. Its id is retired.
  add column if not exists merged_into text;

-- Saved before dates were kept. A posting can't be newer than the first time
-- it was seen, so a later date is a repost's.
update public.jobs
set posted_ts = first_seen_ts
where first_seen_ts > 0 and posted_ts > first_seen_ts;

-- The stored jobs that lookups match: one entry for each job asked about and
-- each match, with the surest key they share. lookups and owns are {job: keys};
-- what is stored and not in owns comes back as ids, so the bot can keep it.
create or replace function public.bot_records(lookups jsonb, owns jsonb)
returns jsonb
language sql
stable
set search_path = public
as $$
  with asked as (
    select l.key as job, k from jsonb_each(lookups) l, jsonb_array_elements_text(l.value) k
  ), stored as (
    select id, k from jobs, unnest(seen_keys) k where merged_into is null
  ), found as (
    select distinct on (a.job, s.id) a.job, s.id, k
    from asked a join stored s using (k)
    order by a.job, s.id, k = s.id desc, k ~ '^(dk|dn):', k
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'job', f.job, 'key', f.k, 'id', j.id, 'first_seen', j.first_seen_ts,
    'last_seen', j.last_seen_ts, 'posted', j.posted_ts,
    'reposted', j.reposted_ts, 'dates', j.source_dates,
    'ids', array(
      select k from unnest(j.seen_keys) k
      where k !~ '^(dk|dn):' and (k like 'pid:%' or not coalesce(owns -> f.job, '[]') ? k)))), '[]')
  from found f join jobs j using (id);
$$;

-- Stored jobs at companies whose key starts with one of these words, for
-- telling whether a listing nothing else matches is a known job reworded.
create or replace function public.bot_similar(companies text[], since bigint)
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', j.id, 'first_seen', j.first_seen_ts, 'posted', j.posted_ts,
    'reposted', j.reposted_ts, 'dates', j.source_dates,
    'title', j.title, 'company', j.company, 'locations', j.locations, 'terms', j.terms,
    'ids', array(select k from unnest(j.seen_keys) k where k !~ '^(dk|dn):'))), '[]')
  from jobs j
  where j.merged_into is null and j.last_seen_ts >= since
    and exists (select 1 from unnest(companies) c where starts_with(j.company_key, c));
$$;

-- merges is {retired id: the job it became}. Passes and applications move along.
create or replace function public.bot_merge_jobs(merges jsonb)
returns jsonb
language sql
set search_path = public
as $$
  with m as (
    select key as gone, value as keep from jsonb_each_text(merges)
  ), retired as (
    update jobs j set merged_into = m.keep, is_active = false
    from m where j.id = m.gone returning 1
  ), relinked as (
    -- Copies retired earlier follow along.
    update jobs j set merged_into = m.keep
    from m where j.merged_into = m.gone and not merges ? j.id returning 1
  ), applied as (
    update applications a set job_id = m.keep from m where a.job_id = m.gone returning 1
  ), unpassed as (
    delete from dismissed_jobs d using m where d.job_id = m.gone
    returning m.keep, d.company, d.title, d.dismissed_at
  ), passed as (
    insert into dismissed_jobs (job_id, company, title, dismissed_at)
    select distinct on (keep) keep, company, title, dismissed_at
    from unpassed order by keep, dismissed_at
    on conflict (job_id) do nothing returning 1
  )
  select jsonb_build_object('jobs', (select count(*) from retired),
                            'applications', (select count(*) from applied),
                            'passes', (select count(*) from unpassed));
$$;

-- As in 001, with misses.
create or replace function public.bot_unlisted_jobs(live text[])
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'title', title, 'company', company, 'family', family, 'source', source,
    'posted', posted_ts, 'first_seen', first_seen_ts, 'misses', misses,
    'seen_keys', array(select k from unnest(seen_keys) k where k !~ '^(dk|dn|pid):'))), '[]')
  from jobs
  where is_active and id <> all (live);
$$;

-- For the bot alone, like the functions in 001.
revoke all on function
  public.bot_records(jsonb, jsonb), public.bot_similar(text[], bigint), public.bot_merge_jobs(jsonb)
  from public, anon, authenticated;
grant execute on function
  public.bot_records(jsonb, jsonb), public.bot_similar(text[], bigint), public.bot_merge_jobs(jsonb)
  to service_role;

notify pgrst, 'reload schema';
