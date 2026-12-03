-- Duetto: database dell'agenda condivisa.
-- Va eseguito UNA volta, in Supabase > SQL Editor, su un progetto nuovo.

begin;

-- Uno "spazio" e' l'agenda condivisa da due persone.
create table public.spaces (
  id          uuid primary key default gen_random_uuid(),
  invite_code text not null unique
              default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  created_at  timestamptz not null default now(),
  -- Chi entra dopo un abbandono non vede le frasi scritte prima di questa data.
  board_since timestamptz not null default '-infinity'
);

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  space_id     uuid not null references public.spaces (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  color        text not null check (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at   timestamptz not null default now()
);
create index on public.profiles (space_id);

-- Lo spazio dell'utente collegato (usato dalle regole di accesso).
create function public.my_space_id() returns uuid
language sql stable security definer set search_path = ''
as $$ select space_id from public.profiles where id = auth.uid() $$;

create table public.events (
  id         uuid primary key default gen_random_uuid(),
  space_id   uuid not null default public.my_space_id() references public.spaces (id) on delete cascade,
  owner_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title      text not null check (char_length(btrim(title)) between 1 and 100),
  start_date date not null,
  end_date   date not null,
  start_time time,                              -- vuoto = tutto il giorno
  end_time   time,
  together   boolean not null default false,    -- impegno di entrambi
  notes      text check (char_length(notes) <= 1000),
  -- Ripetizione: vuoto = una volta sola. Vedi dates.js per i dettagli.
  repeat       text check (repeat in ('daily', 'weekly', 'monthly', 'yearly')),
  repeat_days  smallint[] not null default '{}' check (repeat_days <@ '{1,2,3,4,5,6,7}'),
  repeat_until date,
  skip_dates   date[] not null default '{}' check (cardinality(skip_dates) <= 1000),
  created_at timestamptz not null default now(),
  check (end_date >= start_date),
  check (end_time is null or start_time is not null),
  check (end_time is null or end_date > start_date or end_time >= start_time),
  check (repeat is not null or (repeat_until is null and repeat_days = '{}')),
  check (repeat_until is null or repeat_until >= start_date)
);
create index on public.events (space_id, start_date);

create table public.messages (
  id         uuid primary key default gen_random_uuid(),
  space_id   uuid not null default public.my_space_id() references public.spaces (id) on delete cascade,
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 280),
  created_at timestamptz not null default now()
);
create index on public.messages (space_id, created_at desc);

-- Creazione dell'agenda (prima persona): restituisce il codice di invito.
create function public.create_space(p_name text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  new_space public.spaces;
begin
  if auth.uid() is null then
    raise exception 'Devi prima accedere.';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Fai già parte di un''agenda.';
  end if;
  insert into public.spaces default values returning * into new_space;
  insert into public.profiles (id, space_id, display_name, color)
  values (auth.uid(), new_space.id, btrim(p_name), '#2B59C3');
  return new_space.invite_code;
end $$;

-- Ingresso con il codice (seconda persona). Massimo due persone per agenda.
create function public.join_space(p_code text, p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  target uuid;
  taken  text;
begin
  if auth.uid() is null then
    raise exception 'Devi prima accedere.';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Fai già parte di un''agenda.';
  end if;
  select id into target from public.spaces
   where invite_code = upper(btrim(p_code)) for update;
  if target is null then
    raise exception 'Codice non valido.';
  end if;
  if (select count(*) from public.profiles where space_id = target) >= 2 then
    raise exception 'Questa agenda ha già due persone.';
  end if;
  select color into taken from public.profiles where space_id = target limit 1;
  insert into public.profiles (id, space_id, display_name, color)
  values (auth.uid(), target, btrim(p_name),
          case when upper(taken) = '#BC4E0B' then '#2B59C3' else '#BC4E0B' end);
end $$;

revoke execute on function public.my_space_id(), public.create_space(text), public.join_space(text, text)
  from public, anon;
grant execute on function public.my_space_id(), public.create_space(text), public.join_space(text, text)
  to authenticated;

-- Sicurezza: ognuno vede solo i dati della propria agenda.
alter table public.spaces   enable row level security;
alter table public.profiles enable row level security;
alter table public.events   enable row level security;
alter table public.messages enable row level security;

-- Permessi espliciti (richiesti dai progetti Supabase recenti).
revoke all on public.spaces, public.profiles, public.events, public.messages from anon, authenticated;
grant select on public.spaces, public.profiles to authenticated;
grant update (display_name, color) on public.profiles to authenticated;
grant select, delete on public.events, public.messages to authenticated;
grant insert (title, start_date, end_date, start_time, end_time, together, notes,
               repeat, repeat_days, repeat_until, skip_dates) on public.events to authenticated;
grant update (title, start_date, end_date, start_time, end_time, together, notes,
               repeat, repeat_days, repeat_until, skip_dates) on public.events to authenticated;
grant insert (body) on public.messages to authenticated;

create policy spaces_read on public.spaces for select to authenticated
  using (id = public.my_space_id());

create policy profiles_read on public.profiles for select to authenticated
  using (space_id = public.my_space_id());
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy events_read on public.events for select to authenticated
  using (space_id = public.my_space_id());
create policy events_insert on public.events for insert to authenticated
  with check (space_id = public.my_space_id() and owner_id = auth.uid());
-- Modifica ed elimina: i propri impegni, piu' quelli segnati "di entrambi".
create policy events_update on public.events for update to authenticated
  using (space_id = public.my_space_id() and (owner_id = auth.uid() or together))
  with check (space_id = public.my_space_id() and (owner_id = auth.uid() or together));
create policy events_delete on public.events for delete to authenticated
  using (space_id = public.my_space_id() and (owner_id = auth.uid() or together));

create policy messages_read on public.messages for select to authenticated
  using (
    space_id = public.my_space_id()
    and (author_id = auth.uid()
         or created_at > (select s.board_since from public.spaces s where s.id = space_id))
  );
create policy messages_insert on public.messages for insert to authenticated
  with check (space_id = public.my_space_id() and author_id = auth.uid());
create policy messages_delete_own on public.messages for delete to authenticated
  using (author_id = auth.uid());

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

-- Aggiornamenti in tempo reale sui due telefoni.
alter publication supabase_realtime add table public.profiles, public.events, public.messages;

commit;
