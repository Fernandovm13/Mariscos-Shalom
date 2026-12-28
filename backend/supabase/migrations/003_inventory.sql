-- App Mariscos Shalom - Inventario diario (apertura, cierre y consumo)

-- =============================================================================
-- 1. Catálogo de productos de inventario
-- =============================================================================
create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  name text not null,
  unit text not null default 'pzas',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (category, name)
);

-- =============================================================================
-- 2. Registros diarios por fecha (apertura y cierre)
-- =============================================================================
create table if not exists public.inventory_daily_records (
  id uuid primary key default gen_random_uuid(),
  inventory_date date not null default current_date,
  item_id uuid not null references public.inventory_items(id) on delete cascade,
  opening_qty numeric(10, 2) check (opening_qty is null or opening_qty >= 0),
  closing_qty numeric(10, 2) check (closing_qty is null or closing_qty >= 0),
  updated_by uuid references public.staff_users(id),
  updated_at timestamptz not null default now(),
  unique (inventory_date, item_id)
);

create index if not exists idx_inventory_daily_date on public.inventory_daily_records(inventory_date);

drop trigger if exists trg_inventory_daily_updated on public.inventory_daily_records;
create trigger trg_inventory_daily_updated
before update on public.inventory_daily_records
for each row execute function public.set_updated_at();

alter table public.inventory_items enable row level security;
alter table public.inventory_daily_records enable row level security;

drop policy if exists "read_inventory_items" on public.inventory_items;
create policy "read_inventory_items" on public.inventory_items for select using (true);

drop policy if exists "read_inventory_daily_records" on public.inventory_daily_records;
create policy "read_inventory_daily_records" on public.inventory_daily_records for select using (true);

-- =============================================================================
-- 3. Funciones RPC seguras (solo Barra / Caja y Admin)
-- =============================================================================
create or replace function public.save_inventory_entries(
  p_session_token uuid,
  p_date date,
  p_mode text, -- 'opening' | 'closing'
  p_entries jsonb -- [{"item_id": "uuid", "qty": 5.5}]
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_entry jsonb;
  v_item_id uuid;
  v_qty numeric(10, 2);
  v_saved integer := 0;
begin
  v_user := public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  if p_mode not in ('opening', 'closing') then
    raise exception 'Modo de inventario inválido.';
  end if;

  for v_entry in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb))
  loop
    v_item_id := (v_entry->>'item_id')::uuid;
    v_qty := case
      when coalesce(trim(v_entry->>'qty'), '') = '' then null
      else round((v_entry->>'qty')::numeric, 2)
    end;

    if v_qty is not null and v_qty < 0 then
      raise exception 'Las cantidades de inventario no pueden ser negativas.';
    end if;

    if p_mode = 'opening' then
      insert into public.inventory_daily_records (inventory_date, item_id, opening_qty, updated_by)
      values (p_date, v_item_id, v_qty, v_user.id)
      on conflict (inventory_date, item_id) do update set
        opening_qty = excluded.opening_qty,
        updated_by = excluded.updated_by,
        updated_at = now();
    else
      insert into public.inventory_daily_records (inventory_date, item_id, closing_qty, updated_by)
      values (p_date, v_item_id, v_qty, v_user.id)
      on conflict (inventory_date, item_id) do update set
        closing_qty = excluded.closing_qty,
        updated_by = excluded.updated_by,
        updated_at = now();
    end if;

    v_saved := v_saved + 1;
  end loop;

  return jsonb_build_object(
    'date', p_date,
    'mode', p_mode,
    'saved_count', v_saved
  );
end;
$$;

create or replace function public.admin_add_inventory_item(
  p_session_token uuid,
  p_category text,
  p_name text,
  p_unit text default 'pzas'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  if coalesce(trim(p_category), '') = '' or coalesce(trim(p_name), '') = '' then
    raise exception 'Categoría y nombre son obligatorios.';
  end if;

  insert into public.inventory_items (category, name, unit, sort_order, is_active)
  values (trim(p_category), trim(p_name), coalesce(nullif(trim(p_unit), ''), 'pzas'), 99, true)
  on conflict (category, name) do update set
    unit = excluded.unit,
    is_active = true
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

-- =============================================================================
-- 4. Catálogo inicial (42 productos en 6 categorías)
-- =============================================================================
insert into public.inventory_items (category, name, unit, sort_order)
values
  -- Mariscos
  ('Mariscos', 'Camarón crudo', 'kg', 1),
  ('Mariscos', 'Camarón cocido', 'kg', 2),
  ('Mariscos', 'Pulpo', 'kg', 3),
  ('Mariscos', 'Atún', 'kg', 4),
  ('Mariscos', 'Callo de hacha', 'pzas', 5),
  ('Mariscos', 'Ostión', 'pzas', 6),
  -- Verduras / Frutas
  ('Verduras / Frutas', 'Pepino', 'kg', 10),
  ('Verduras / Frutas', 'Cebolla', 'kg', 11),
  ('Verduras / Frutas', 'Cilantro', 'manojos', 12),
  ('Verduras / Frutas', 'Aguacate', 'kg', 13),
  ('Verduras / Frutas', 'Mango', 'kg', 14),
  ('Verduras / Frutas', 'Limón', 'kg', 15),
  -- Salsas
  ('Salsas', 'Aderezo chipotle', 'bot', 20),
  ('Salsas', 'Salsa verde', 'lt', 21),
  ('Salsas', 'Salsa negra la costeña', 'bot', 22),
  ('Salsas', 'Salsa Maggi', 'bot', 23),
  ('Salsas', 'Salsa mango habanero', 'lt', 24),
  ('Salsas', 'Salsa botanera', 'bot', 25),
  ('Salsas', 'Salsa de tamarindo', 'bot', 26),
  ('Salsas', 'Cátsup', 'bot', 27),
  ('Salsas', 'Preparado para coctel', 'lt', 28),
  ('Salsas', 'Salsas pirata', 'bot', 29),
  ('Salsas', 'Clamato', 'lt', 30),
  -- Botanas y tostadas
  ('Botanas y tostadas', 'Tostitos verdes', 'bolsas', 40),
  ('Botanas y tostadas', 'Tostitos morados', 'bolsas', 41),
  ('Botanas y tostadas', 'Tostadas botaneras', 'paq', 42),
  ('Botanas y tostadas', 'Tostadas grandes', 'paq', 43),
  ('Botanas y tostadas', 'Galletas saladitas', 'paq', 44),
  -- Contenedores / Desechables
  ('Contenedores / Desechables', 'Contenedor chico', 'pzas', 50),
  ('Contenedores / Desechables', 'Contenedor mediano', 'pzas', 51),
  ('Contenedores / Desechables', 'Contenedor grande', 'pzas', 52),
  ('Contenedores / Desechables', 'Vasos para coctel', 'pzas', 53),
  ('Contenedores / Desechables', 'Tapas', 'pzas', 54),
  ('Contenedores / Desechables', 'Vasos para clamatadas', 'pzas', 55),
  ('Contenedores / Desechables', 'Cucharas', 'pzas', 56),
  ('Contenedores / Desechables', 'Servilletas', 'paq', 57),
  -- Limpieza
  ('Limpieza', 'Cloro', 'lt', 60),
  ('Limpieza', 'Jabón lavaplatos', 'lt', 61),
  ('Limpieza', 'Pinol / Fabuloso', 'lt', 62),
  ('Limpieza', 'Servilletas para secado de manos', 'paq', 63),
  ('Limpieza', 'Papel de baño', 'rollos', 64),
  ('Limpieza', 'Jabón líquido lavamanos', 'lt', 65)
on conflict (category, name) do nothing;
