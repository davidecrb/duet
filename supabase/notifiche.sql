-- Duetto: notifiche push quando l'altra persona scrive una frase.
-- Eseguilo UNA volta in Supabase > SQL Editor, DOPO schema.sql
-- (vale sia per un'installazione nuova sia per una gia' in uso). Non cancella dati.
--
-- Poi, sempre in SQL Editor, salva i due valori segreti (vedi README, "Notifiche"):
--   select vault.create_secret('https://xxxx.supabase.co', 'duetto_url');
--   select vault.create_secret('IL-TUO-SEGRETO', 'duetto_segreto');
-- Non scrivere quei valori in questo file su GitHub.

begin;

-- pg_net permette al database di chiamare la funzione che invia le notifiche.
create extension if not exists pg_net;

-- I telefoni su cui ognuno ha attivato le notifiche.
create table public.push_subscriptions (
  endpoint   text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);

-- Nessun accesso diretto dall'app: solo tramite le due funzioni qui sotto.
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- Attiva le notifiche sul telefono da cui si chiama.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Non fai parte di nessuna agenda.';
  end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh,
        auth = excluded.auth, created_at = now();
  -- Tiene solo i 3 telefoni attivati per ultimi (i vecchi non servono piu').
  delete from public.push_subscriptions
   where user_id = auth.uid()
     and endpoint not in (select endpoint from public.push_subscriptions
                           where user_id = auth.uid() order by created_at desc limit 3);
end $$;

-- Disattiva le notifiche sul telefono da cui si chiama.
create function public.delete_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = ''
as $$ delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid() $$;

revoke execute on function public.save_push_subscription(text, text, text), public.delete_push_subscription(text)
  from public, anon;
grant execute on function public.save_push_subscription(text, text, text), public.delete_push_subscription(text)
  to authenticated;

-- A ogni nuova frase: notifica ai telefoni dell'ALTRA persona. Nient'altro manda notifiche.
create function public.notify_new_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  subs   jsonb;
  author text;
  base   text;
  secret text;
begin
  select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
    into subs
    from public.push_subscriptions s
    join public.profiles p on p.id = s.user_id
   where p.space_id = new.space_id and p.id <> new.author_id;
  if subs is null then
    return null;  -- l'altra persona non ha attivato le notifiche
  end if;

  select display_name into author from public.profiles where id = new.author_id;
  select decrypted_secret into base from vault.decrypted_secrets where name = 'duetto_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'duetto_segreto';
  if base is null or secret is null then
    raise warning 'Duetto: mancano i segreti duetto_url o duetto_segreto, notifica non inviata.';
    return null;
  end if;

  perform net.http_post(
    url     := rtrim(base, '/') || '/functions/v1/duetto-notifiche',
    body    := jsonb_build_object('title', author, 'body', new.body, 'subscriptions', subs),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-duetto-segreto', secret),
    timeout_milliseconds := 10000
  );
  return null;
exception when others then
  -- Un problema con le notifiche non deve mai impedire di salvare la frase.
  raise warning 'Duetto: notifica non inviata: %', sqlerrm;
  return null;
end $$;

revoke execute on function public.notify_new_message() from public, anon, authenticated;

create trigger messages_notify
  after insert on public.messages
  for each row execute function public.notify_new_message();

commit;
