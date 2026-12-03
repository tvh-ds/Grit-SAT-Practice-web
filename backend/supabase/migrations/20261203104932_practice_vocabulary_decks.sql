begin;

-- Keep signups from falling between the backfill and trigger installation.
lock table public.student_profiles in share row exclusive mode;

alter table public.vocab_decks
  add column is_practice_vocabulary boolean not null default false,
  add constraint vocab_decks_practice_identity check (
    not is_practice_vocabulary
    or (student_id is not null and name = 'Practice Vocabulary' and status = 'active')
  );

create unique index vocab_decks_one_practice_per_student
  on public.vocab_decks (student_id)
  where is_practice_vocabulary;

alter table public.vocab_cards
  add column dictionary_source text check (dictionary_source in ('learners', 'collegiate'));

-- Students can manage the cards inside this deck while its identity stays fixed.
drop policy "vocab_decks_own" on public.vocab_decks;

create policy "vocab_decks_select_own"
on public.vocab_decks for select to authenticated
using ((select auth.uid()) = student_id);

create policy "vocab_decks_manage_custom"
on public.vocab_decks for all to authenticated
using ((select auth.uid()) = student_id and not is_practice_vocabulary)
with check ((select auth.uid()) = student_id and not is_practice_vocabulary);

create function public.create_practice_vocabulary_deck()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  insert into public.vocab_decks (student_id, name, description, is_practice_vocabulary)
  values (new.id, 'Practice Vocabulary', 'Words you save during practice tests.', true)
  on conflict (student_id) where is_practice_vocabulary do nothing;
  return new;
end;
$$;

revoke all on function public.create_practice_vocabulary_deck() from public, anon, authenticated;

create trigger student_profiles_create_practice_vocabulary_deck
after insert on public.student_profiles
for each row execute function public.create_practice_vocabulary_deck();

insert into public.vocab_decks (student_id, name, description, is_practice_vocabulary)
select id, 'Practice Vocabulary', 'Words you save during practice tests.', true
from public.student_profiles
on conflict (student_id) where is_practice_vocabulary do nothing;

commit;
