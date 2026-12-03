create table public.practice_dictionary_quota (
  dictionary text primary key check (dictionary in ('learners', 'collegiate')),
  quota_date date not null,
  requests integer not null check (requests between 0 and 1000)
);

alter table public.practice_dictionary_quota enable row level security;
revoke all on table public.practice_dictionary_quota from public, anon, authenticated;
grant select, insert, update on table public.practice_dictionary_quota to service_role;

create function public.reserve_practice_dictionary(
  p_quota_date date,
  p_exhausted text default null,
  p_allow_collegiate boolean default true
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  candidate text;
  reserved text;
begin
  if p_exhausted is not null then
    update public.practice_dictionary_quota
      set requests = 1000
      where dictionary = p_exhausted and quota_date = p_quota_date;
    if p_exhausted = 'collegiate' then
      return null;
    end if;
  end if;

  foreach candidate in array array['learners', 'collegiate'] loop
    if candidate = p_exhausted or (candidate = 'collegiate' and not p_allow_collegiate) then
      continue;
    end if;

    insert into public.practice_dictionary_quota as quota (dictionary, quota_date, requests)
      values (candidate, p_quota_date, 1)
      on conflict (dictionary) do update
        set quota_date = excluded.quota_date,
            requests = case when quota.quota_date = excluded.quota_date then quota.requests + 1 else 1 end
        where quota.quota_date < excluded.quota_date
           or (quota.quota_date = excluded.quota_date and quota.requests < 1000)
      returning quota.dictionary into reserved;

    if reserved is not null then
      return reserved;
    end if;
  end loop;

  return null;
end;
$$;

revoke all on function public.reserve_practice_dictionary(date, text, boolean) from public, anon, authenticated;
grant execute on function public.reserve_practice_dictionary(date, text, boolean) to service_role;
