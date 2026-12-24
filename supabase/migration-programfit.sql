-- ProgramFit on the Legacy ARM Supabase project.
-- One table holds every ProgramFit collection, readable and writable by team members only.
create table if not exists public.pf_docs (
  collection  text not null check (collection in ('athletes','analyses','overrides','board','rosterEvents','programs','programNotes','settings')),
  id          text not null,
  data        jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  primary key (collection, id)
);
create index if not exists pf_docs_analyses_athlete on public.pf_docs ((data->>'athleteId')) where collection = 'analyses';
alter table public.pf_docs enable row level security;
alter table public.pf_docs replica identity full;
drop policy if exists "team reads programfit" on public.pf_docs;
drop policy if exists "team adds programfit" on public.pf_docs;
drop policy if exists "team edits programfit" on public.pf_docs;
drop policy if exists "team removes programfit" on public.pf_docs;
create policy "team reads programfit"   on public.pf_docs for select to authenticated using (public.is_team_member());
create policy "team adds programfit"    on public.pf_docs for insert to authenticated with check (public.is_team_member());
create policy "team edits programfit"   on public.pf_docs for update to authenticated using (public.is_team_member()) with check (public.is_team_member());
create policy "team removes programfit" on public.pf_docs for delete to authenticated using (public.is_team_member());
revoke all on public.pf_docs from anon;

create or replace function public.pf_touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); new.updated_by := coalesce(auth.uid(), new.updated_by); return new; end $$;
drop trigger if exists pf_docs_touch on public.pf_docs;
create trigger pf_docs_touch before update on public.pf_docs for each row execute function public.pf_touch();

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pf_docs') then
    alter publication supabase_realtime add table public.pf_docs;
  end if;
end $$;

-- Legacy ARM side: where a synced report lands.
alter table public.athletes add column if not exists pf_athlete_id text;
alter table public.athletes add column if not exists pf_synced_at timestamptz;
alter table public.athletes add column if not exists pf_summary jsonb;
alter table public.program_fit add column if not exists source text not null default 'manual';
alter table public.program_fit add column if not exists run_at timestamptz;

-- Sync the latest ProgramFit run for one ProgramFit athlete onto one Legacy ARM athlete.
-- Runs as the caller, so row-level security still applies.
create or replace function public.pf_sync_report(p_pf_athlete text, p_legacy uuid)
returns int language plpgsql security invoker set search_path = public as $$
declare
  run jsonb; rec jsonb; sid uuid; n int := 0; top jsonb := '[]'::jsonb; sc jsonb; k text;
begin
  if not public.is_team_member() then raise exception 'not_team'; end if;
  if not exists (select 1 from athletes where id = p_legacy) then raise exception 'no_athlete'; end if;
  select data into run from pf_docs where collection = 'analyses' and data->>'athleteId' = p_pf_athlete
    order by data->>'runAt' desc limit 1;
  if run is null then raise exception 'no_run'; end if;

  update pf_docs set data = data || jsonb_build_object('legacyId', p_legacy::text)
    where collection = 'athletes' and id = p_pf_athlete;

  delete from program_fit where athlete_id = p_legacy and source = 'programfit';
  for rec in select value from jsonb_array_elements(coalesce(run->'recommendations', '[]'::jsonb)) loop
    exit when n >= 20;
    if coalesce(rec->>'name', '') = '' then continue; end if;
    insert into schools (name, kind, division, city, state)
      values (rec->>'name', 'college', nullif(rec->>'level', ''), nullif(rec->>'city', ''), nullif(rec->>'state', ''))
      on conflict (name, kind) do nothing;
    select id into sid from schools where name = rec->>'name' and kind = 'college';
    sc := '{}'::jsonb;
    for k in select jsonb_object_keys(coalesce(rec->'comps', '{}'::jsonb)) loop
      if jsonb_typeof(rec->'comps'->k->'score') = 'number' then
        sc := sc || jsonb_build_object(k, round((rec->'comps'->k->>'score')::numeric));
      end if;
    end loop;
    insert into program_fit (athlete_id, school_id, overall, scores, notes, source, run_at)
      values (p_legacy, sid, least(100, greatest(0, round((rec->>'fit')::numeric)))::int, sc,
              nullif(concat_ws(' · ', initcap(rec->>'group'), rec->>'action'), ''), 'programfit', (run->>'runAt')::timestamptz)
      on conflict (athlete_id, school_id) do update set overall = excluded.overall, scores = excluded.scores,
        notes = excluded.notes, source = 'programfit', run_at = excluded.run_at;
    if n < 8 then
      top := top || jsonb_build_array(jsonb_build_object('name', rec->>'name', 'fit', rec->'fit', 'group', rec->>'group', 'level', rec->>'level', 'action', rec->>'action'));
    end if;
    n := n + 1;
  end loop;

  update athletes set pf_athlete_id = p_pf_athlete, pf_synced_at = now(),
    pf_summary = jsonb_build_object('runAt', run->>'runAt', 'trigger', run->>'trigger', 'counts', run->'counts',
      'archetypes', run->'profile'->'archetypes', 'top', top, 'by', auth.uid())
    where id = p_legacy;
  return n;
end $$;
revoke all on function public.pf_sync_report(text, uuid) from public, anon;
grant execute on function public.pf_sync_report(text, uuid) to authenticated;
