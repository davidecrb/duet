-- Aggiornamento per chi ha GIA' creato il database: aggiunge gli impegni ricorrenti.
-- Eseguilo UNA volta in Supabase > SQL Editor. Non cancella nessun dato.
-- Chi installa da zero NON deve eseguirlo (schema.sql lo contiene gia').

begin;

alter table public.events
  add column repeat       text check (repeat in ('daily', 'weekly', 'monthly', 'yearly')),
  add column repeat_days  smallint[] not null default '{}' check (repeat_days <@ '{1,2,3,4,5,6,7}'),
  add column repeat_until date,
  add column skip_dates   date[] not null default '{}' check (cardinality(skip_dates) <= 1000),
  add check (repeat is not null or (repeat_until is null and repeat_days = '{}')),
  add check (repeat_until is null or repeat_until >= start_date);

grant insert (repeat, repeat_days, repeat_until, skip_dates) on public.events to authenticated;
grant update (repeat, repeat_days, repeat_until, skip_dates) on public.events to authenticated;

commit;
