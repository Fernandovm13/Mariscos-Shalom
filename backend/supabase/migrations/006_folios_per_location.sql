-- App Mariscos Shalom - Folios independientes por sucursal
-- Cada sucursal (Matriz y 5ta Poniente) lleva su propia numeración consecutiva
-- iniciando en 00001 (1, 2, 3...) sin mezclarse entre sí ni reutilizar cancelados.

-- 1. Tabla de contadores atómicos por sucursal
create table if not exists public.location_folio_counters (
  location_id uuid primary key references public.locations(id) on delete cascade,
  last_folio bigint not null default 0,
  updated_at timestamptz not null default now()
);

-- Bloquear acceso directo desde el cliente; solo se usa desde funciones SECURITY DEFINER
alter table public.location_folio_counters enable row level security;

-- 2. Inicializar contadores con base en los pedidos existentes por sucursal
-- Si una sucursal no tiene pedidos, queda en 0 (el siguiente será 00001).
insert into public.location_folio_counters (location_id, last_folio)
select
  l.id,
  coalesce((select max(o.folio) from public.orders o where o.location_id = l.id), 0)
from public.locations l
on conflict (location_id) do update
  set last_folio = greatest(
    public.location_folio_counters.last_folio,
    excluded.last_folio
  ),
  updated_at = now();

-- 3. Cambiar restricción de unicidad: de global (folio) a por sucursal (location_id, folio)
alter table public.orders
  drop constraint if exists orders_folio_key;

do $$ begin
  alter table public.orders
    add constraint orders_location_folio_key
    unique (location_id, folio);
exception when duplicate_object then null; end $$;

-- Quitar el default de la secuencia global para que el folio lo asigne el trigger por sucursal
alter table public.orders
  alter column folio drop default;

-- 4. Función atómica para obtener el siguiente folio de una sucursal (segura ante concurrencia)
create or replace function public._next_location_folio(p_location_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next bigint;
begin
  insert into public.location_folio_counters (location_id, last_folio, updated_at)
  values (p_location_id, 1, now())
  on conflict (location_id) do update
    set last_folio = public.location_folio_counters.last_folio + 1,
        updated_at = now()
  returning last_folio into v_next;

  return v_next;
end;
$$;

-- 5. Trigger BEFORE INSERT en orders para asignar automáticamente el folio de su sucursal
create or replace function public._assign_order_location_folio()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loc_id uuid;
begin
  v_loc_id := NEW.location_id;
  if v_loc_id is null then
    select id into v_loc_id from public.locations where code = 'matriz' limit 1;
    NEW.location_id := v_loc_id;
  end if;

  if NEW.folio is null then
    NEW.folio := public._next_location_folio(v_loc_id);
  end if;

  return NEW;
end;
$$;

drop trigger if exists trg_assign_order_location_folio on public.orders;
create trigger trg_assign_order_location_folio
  before insert on public.orders
  for each row
  execute function public._assign_order_location_folio();

-- NOTA: Cuando limpies los pedidos de prueba antes de arrancar en producción,
-- ejecuta también esto para que ambas sucursales inicien en 00001:
--   update public.location_folio_counters set last_folio = 0, updated_at = now();
