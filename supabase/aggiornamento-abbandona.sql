-- Aggiornamento per chi ha GIA' eseguito la prima versione di schema.sql.
-- Aggiunge "Abbandona l'agenda". Eseguilo UNA volta in Supabase > SQL Editor.
-- Non cancella nessun dato. Chi installa da zero NON deve eseguirlo.

begin;

-- Chi entra dopo un abbandono non vede le frasi scritte prima di questa data.
alter table public.spaces add column board_since timestamptz not null default '-infinity';

drop policy messages_read on public.messages;
create policy messages_read on public.messages for select to authenticated
  using (
    space_id = public.my_space_id()
    and (author_id = auth.uid()
         or created_at > (select s.board_since from public.spaces s where s.id = space_id))
  );

-- Abbandono dell'agenda.
create function public.leave_space() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  mine  uuid;
  other uuid;
begin
  select space_id into mine from public.profiles where id = auth.uid();
  if mine is null then
    raise exception 'Non fai parte di nessuna agenda.';
  end if;
  -- Blocca l'agenda, cosi' uscite e ingressi non si accavallano.
  perform 1 from public.spaces where id = mine for update;
  select id into other from public.profiles where space_id = mine and id <> auth.uid();
  if other is null then
    delete from public.spaces where id = mine;  -- ultima persona: si cancella tutto
    return;
  end if;
  -- Gli impegni "di entrambi" passano a chi resta.
  update public.events set owner_id = other
   where space_id = mine and owner_id = auth.uid() and together;
  -- Con il profilo spariscono gli altri impegni e le frasi di chi esce.
  delete from public.profiles where id = auth.uid();
  -- Il vecchio codice non vale piu'.
  update public.spaces
     set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
         board_since = now()
   where id = mine;
end $$;

revoke execute on function public.leave_space() from public, anon;
grant execute on function public.leave_space() to authenticated;

commit;
