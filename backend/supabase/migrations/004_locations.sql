-- App Mariscos Shalom - Soporte multi-sucursal (Matriz y 5ta Poniente)
-- Mantiene un solo menú/precios compartidos y separa operación por sucursal:
-- pedidos, cola de cocina, agotados, pagos, corte de caja e inventario.

-- =============================================================================
-- 1. Tabla de sucursales
-- =============================================================================
create table if not exists public.locations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  is_express boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

insert into public.locations (code, name, is_express, sort_order)
values
  ('matriz', 'Matriz', false, 1),
  ('5ta_poniente', '5ta Poniente', true, 2)
on conflict (code) do update set
  name = excluded.name,
  is_express = excluded.is_express,
  sort_order = excluded.sort_order,
  is_active = true;

alter table public.locations enable row level security;
drop policy if exists "read_locations" on public.locations;
create policy "read_locations" on public.locations for select using (true);

-- =============================================================================
-- 2. Agregar location_id a usuarios y tablas operativas
-- =============================================================================
alter table public.staff_users
  add column if not exists default_location_id uuid references public.locations(id),
  add column if not exists current_location_id uuid references public.locations(id);

alter table public.accounts
  add column if not exists location_id uuid references public.locations(id);

alter table public.orders
  add column if not exists location_id uuid references public.locations(id);

alter table public.payments
  add column if not exists location_id uuid references public.locations(id);

alter table public.inventory_daily_records
  add column if not exists location_id uuid references public.locations(id);

-- Asignar datos existentes a Matriz por defecto
do $$
declare
  v_matriz uuid;
  v_5ta uuid;
begin
  select id into v_matriz from public.locations where code = 'matriz';
  select id into v_5ta from public.locations where code = '5ta_poniente';

  update public.accounts set location_id = v_matriz where location_id is null;
  update public.orders set location_id = v_matriz where location_id is null;
  update public.payments set location_id = v_matriz where location_id is null;
  update public.inventory_daily_records set location_id = v_matriz where location_id is null;

  -- Asignación de personal según operación real
  update public.staff_users set default_location_id = v_matriz, current_location_id = v_matriz
  where default_location_id is null;

  -- Alo (Mesera) pertenece a 5ta Poniente
  update public.staff_users
  set default_location_id = v_5ta, current_location_id = v_5ta
  where lower(name) = 'alo' and role = 'mesero';
end $$;

-- Ajustar unique de inventario diario para incluir location_id
alter table public.inventory_daily_records
  drop constraint if exists inventory_daily_records_inventory_date_item_id_key;

do $$ begin
  alter table public.inventory_daily_records
    add constraint inventory_daily_records_date_loc_item_key
    unique (inventory_date, location_id, item_id);
exception when duplicate_object then null; end $$;

create index if not exists idx_orders_location_status on public.orders(location_id, prep_status, created_at);
create index if not exists idx_payments_location_date on public.payments(location_id, recorded_at);
create index if not exists idx_inventory_daily_loc_date on public.inventory_daily_records(location_id, inventory_date);

-- =============================================================================
-- 3. Disponibilidad de ingredientes por sucursal
-- =============================================================================
create table if not exists public.location_ingredients (
  location_id uuid not null references public.locations(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  is_available boolean not null default true,
  updated_by uuid references public.staff_users(id),
  updated_at timestamptz not null default now(),
  primary key (location_id, ingredient_id)
);

-- Inicializar disponibilidad actual en ambas sucursales
insert into public.location_ingredients (location_id, ingredient_id, is_available)
select l.id, i.id, i.is_available
from public.locations l
cross join public.ingredients i
on conflict (location_id, ingredient_id) do nothing;

alter table public.location_ingredients enable row level security;
drop policy if exists "read_location_ingredients" on public.location_ingredients;
create policy "read_location_ingredients" on public.location_ingredients for select using (true);

-- Agregar tablas nuevas a Realtime
do $$
declare
  tbl text;
begin
  foreach tbl in array array['locations', 'location_ingredients'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;

-- =============================================================================
-- 4. Actualizar RPCs para operar por sucursal
-- =============================================================================
create or replace function public.login_with_pin(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_token uuid;
  v_loc public.locations;
  v_loc_id uuid;
begin
  select * into v_user
  from public.staff_users
  where is_active = true
    and pin_hash = crypt(p_pin, pin_hash)
  limit 1;

  if not found then
    raise exception 'PIN incorrecto.';
  end if;

  v_loc_id := coalesce(v_user.current_location_id, v_user.default_location_id);
  if v_loc_id is null then
    select id into v_loc_id from public.locations where code = 'matriz' limit 1;
  end if;

  select * into v_loc from public.locations where id = v_loc_id;

  insert into public.staff_sessions(staff_id)
  values (v_user.id)
  returning token into v_token;

  return jsonb_build_object(
    'session_token', v_token,
    'user', jsonb_build_object(
      'id', v_user.id,
      'name', v_user.name,
      'role', v_user.role,
      'on_shift', v_user.on_shift,
      'default_location_id', v_user.default_location_id,
      'current_location_id', v_loc_id,
      'location_name', v_loc.name,
      'location_code', v_loc.code
    )
  );
end;
$$;

-- Turno de cocina con selección de sucursal (rotativos entre Matriz y 5ta Poniente)
create or replace function public.set_cook_shift(
  p_session_token uuid,
  p_on_shift boolean,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_loc_id uuid;
  v_released integer := 0;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'admin']::public.staff_role[]);
  v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);

  update public.staff_users
  set on_shift = p_on_shift,
      current_location_id = v_loc_id
  where id = v_user.id;

  if not p_on_shift or (p_location_id is not null and p_location_id is distinct from v_user.current_location_id) then
    update public.orders
    set assigned_cook_id = null
    where assigned_cook_id = v_user.id
      and prep_status = 'en_cola';
    get diagnostics v_released = row_count;
  end if;

  return jsonb_build_object(
    'on_shift', p_on_shift,
    'location_id', v_loc_id,
    'released_orders', v_released
  );
end;
$$;

create or replace function public.get_active_cooks_count(p_location_id uuid default null)
returns integer
language sql
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.staff_users
  where role = 'cocina'
    and is_active = true
    and on_shift = true
    and (p_location_id is null or current_location_id = p_location_id);
$$;

create or replace function public.create_order(
  p_session_token uuid,
  p_client_request_id uuid,
  p_customer_name text,
  p_table_number text,
  p_service_type public.service_type,
  p_items jsonb,
  p_account_id uuid default null,
  p_notes text default null,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_existing public.orders;
  v_account_id uuid;
  v_loc_id uuid;
  v_order public.orders;
  v_item jsonb;
  v_menu_item public.menu_items;
  v_size public.menu_item_sizes;
  v_qty integer;
  v_modifiers jsonb;
  v_presentations jsonb;
  v_extra numeric(10, 2);
  v_line_total numeric(10, 2);
  v_total numeric(10, 2) := 0;
  v_missing_required_ing text;
  v_missing_mixed_ing boolean := false;
  v_order_has_out_of_stock_alert boolean := false;
  v_missing_pres text;
begin
  v_user := public._require_session(p_session_token, array['barra', 'mesero', 'admin']::public.staff_role[]);
  v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);
  if v_loc_id is null then
    select id into v_loc_id from public.locations where code = 'matriz' limit 1;
  end if;

  select * into v_existing from public.orders where client_request_id = p_client_request_id;
  if found then
    return jsonb_build_object(
      'order_id', v_existing.id,
      'folio', v_existing.folio,
      'account_id', v_existing.account_id,
      'total_amount', v_existing.total_amount,
      'duplicate_prevented', true
    );
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido debe contener al menos un platillo.';
  end if;

  if coalesce(trim(p_customer_name), '') = '' then
    raise exception 'El nombre del cliente es obligatorio.';
  end if;

  if p_service_type = 'comer_aqui' and coalesce(trim(p_table_number), '') = '' then
    raise exception 'El número de mesa es obligatorio para comer aquí.';
  end if;

  if p_account_id is not null then
    select id, location_id into v_account_id, v_loc_id
    from public.accounts
    where id = p_account_id and is_closed = false;
    if not found then
      raise exception 'La cuenta seleccionada no existe o ya está cerrada.';
    end if;
  else
    insert into public.accounts(customer_name, table_number, service_type, opened_by, location_id)
    values (trim(p_customer_name), nullif(trim(p_table_number), ''), p_service_type, v_user.id, v_loc_id)
    returning id into v_account_id;
  end if;

  insert into public.orders(
    client_request_id, account_id, location_id, customer_name, table_number, service_type, notes, created_by
  ) values (
    p_client_request_id, v_account_id, v_loc_id, trim(p_customer_name),
    nullif(trim(p_table_number), ''), p_service_type, nullif(trim(p_notes), ''), v_user.id
  )
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item->>'quantity')::integer, 0);
    if v_qty <= 0 then
      raise exception 'La cantidad debe ser mayor a 0.';
    end if;

    select * into v_menu_item from public.menu_items
    where id = (v_item->>'menu_item_id')::uuid and is_active = true;
    if not found then
      raise exception 'Platillo no disponible.';
    end if;

    select * into v_size from public.menu_item_sizes
    where id = (v_item->>'menu_item_size_id')::uuid
      and menu_item_id = v_menu_item.id and is_active = true;
    if not found then
      raise exception 'Tamaño no válido para %.', v_menu_item.name;
    end if;

    -- Validar ingredientes agotados EN ESTA SUCURSAL
    select i.name into v_missing_required_ing
    from public.menu_item_ingredients mii
    join public.ingredients i on i.id = mii.ingredient_id
    left join public.location_ingredients li
      on li.ingredient_id = i.id and li.location_id = v_loc_id
    where mii.menu_item_id = v_menu_item.id
      and mii.is_required = true
      and coalesce(li.is_available, i.is_available) = false
      and v_menu_item.is_mixed = false
    limit 1;

    if v_missing_required_ing is not null then
      raise exception 'Platillo bloqueado en esta sucursal: % está agotado.', v_missing_required_ing;
    end if;

    if v_menu_item.is_mixed then
      select exists (
        select 1
        from public.menu_item_ingredients mii
        join public.ingredients i on i.id = mii.ingredient_id
        left join public.location_ingredients li
          on li.ingredient_id = i.id and li.location_id = v_loc_id
        where mii.menu_item_id = v_menu_item.id
          and coalesce(li.is_available, i.is_available) = false
      ) into v_missing_mixed_ing;
      if v_missing_mixed_ing then
        v_order_has_out_of_stock_alert := true;
      end if;
    end if;

    select g.name into v_missing_pres
    from public.menu_presentation_groups g
    where g.menu_item_id = v_menu_item.id
      and g.is_active = true and g.is_required = true
      and (g.applies_to = 'ambos' or g.applies_to::text = p_service_type::text)
      and not exists (
        select 1 from public.menu_presentation_options o
        where o.group_id = g.id and o.is_active = true
          and o.id in (
            select (val)::uuid
            from jsonb_array_elements_text(coalesce(v_item->'presentation_option_ids', '[]'::jsonb)) as val
          )
      )
    limit 1;

    if v_missing_pres is not null then
      raise exception 'Debes elegir una opción para "%" en %.', v_missing_pres, v_menu_item.name;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.sort_order), '[]'::jsonb)
      into v_modifiers
    from public.menu_modifiers m
    where m.is_active = true
      and m.id in (
        select (val)::uuid
        from jsonb_array_elements_text(coalesce(v_item->'modifier_ids', '[]'::jsonb)) as val
      );

    select
      coalesce(jsonb_agg(jsonb_build_object(
        'group_name', g.name, 'option_id', o.id, 'label', o.label, 'extra_price', o.extra_price
      ) order by o.sort_order), '[]'::jsonb),
      coalesce(sum(o.extra_price), 0)
      into v_presentations, v_extra
    from public.menu_presentation_options o
    join public.menu_presentation_groups g on g.id = o.group_id
    where o.is_active = true and g.menu_item_id = v_menu_item.id
      and o.id in (
        select (val)::uuid
        from jsonb_array_elements_text(coalesce(v_item->'presentation_option_ids', '[]'::jsonb)) as val
      );

    v_line_total := (v_size.price + v_extra) * v_qty;
    v_total := v_total + v_line_total;

    insert into public.order_items(
      order_id, menu_item_id, menu_item_size_id, quantity,
      item_name_snapshot, size_name_snapshot, unit_price_snapshot, extra_price_snapshot,
      line_total, modifiers_snapshot, presentations_snapshot, notes
    ) values (
      v_order.id, v_menu_item.id, v_size.id, v_qty,
      v_menu_item.name, v_size.name, v_size.price, v_extra,
      v_line_total, v_modifiers, v_presentations, nullif(trim(v_item->>'notes'), '')
    );
  end loop;

  update public.orders
  set total_amount = v_total, has_out_of_stock_alert = v_order_has_out_of_stock_alert
  where id = v_order.id;

  insert into public.order_events(order_id, event_type, payload, actor_id)
  values (v_order.id, 'created', jsonb_build_object('folio', v_order.folio, 'location_id', v_loc_id), v_user.id);

  return jsonb_build_object(
    'order_id', v_order.id,
    'folio', v_order.folio,
    'account_id', v_account_id,
    'location_id', v_loc_id,
    'total_amount', v_total,
    'duplicate_prevented', false
  );
end;
$$;

create or replace function public.accept_next_order(
  p_session_token uuid,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_loc_id uuid;
  v_order public.orders;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'admin']::public.staff_role[]);
  v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);

  if v_user.role = 'cocina' and not v_user.on_shift then
    raise exception 'Marca que estás en turno antes de aceptar comandas.';
  end if;

  if exists (
    select 1 from public.orders
    where assigned_cook_id = v_user.id and prep_status = 'en_preparacion'
  ) then
    raise exception 'Ya tienes una comanda en preparación. Márcala como Lista antes de aceptar otra.';
  end if;

  select * into v_order
  from public.orders
  where prep_status = 'en_cola'
    and assigned_cook_id is null
    and location_id = v_loc_id
  order by created_at asc, folio asc
  for update skip locked
  limit 1;

  if not found then
    return jsonb_build_object('accepted', false, 'reason', 'No hay pedidos en cola para esta sucursal.');
  end if;

  update public.orders
  set prep_status = 'en_preparacion',
      assigned_cook_id = v_user.id,
      accepted_by = v_user.id,
      accepted_at = now()
  where id = v_order.id;

  insert into public.order_events(order_id, event_type, actor_id)
  values (v_order.id, 'accepted', v_user.id);

  return jsonb_build_object('accepted', true, 'order_id', v_order.id, 'folio', v_order.folio);
end;
$$;

create or replace function public.get_kitchen_orders(
  p_session_token uuid,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_loc_id uuid;
  v_result jsonb;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'barra', 'admin']::public.staff_role[]);
  v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);

  select coalesce(jsonb_agg(row_data order by created_at asc, folio asc), '[]'::jsonb)
    into v_result
  from (
    select
      o.created_at, o.folio,
      jsonb_build_object(
        'id', o.id,
        'folio', o.folio,
        'location_id', o.location_id,
        'customer_name', o.customer_name,
        'table_number', o.table_number,
        'service_type', o.service_type,
        'prep_status', o.prep_status,
        'notes', o.notes,
        'assigned_cook_id', o.assigned_cook_id,
        'change_pending', o.change_pending,
        'change_summary', o.change_summary,
        'has_out_of_stock_alert', o.has_out_of_stock_alert,
        'created_at', o.created_at,
        'accepted_at', o.accepted_at,
        'ready_at', o.ready_at,
        'items', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', oi.id, 'quantity', oi.quantity,
            'item_name', oi.item_name_snapshot, 'size_name', oi.size_name_snapshot,
            'modifiers', oi.modifiers_snapshot, 'presentations', oi.presentations_snapshot,
            'notes', oi.notes
          ) order by oi.created_at asc), '[]'::jsonb)
          from public.order_items oi where oi.order_id = o.id
        )
      ) as row_data
    from public.orders o
    where o.prep_status in ('en_cola', 'en_preparacion', 'listo')
      and o.location_id = v_loc_id
  ) t;

  return v_result;
end;
$$;

create or replace function public.toggle_ingredient_availability(
  p_session_token uuid,
  p_ingredient_id uuid,
  p_is_available boolean,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_loc_id uuid;
  v_alerted integer := 0;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'barra', 'admin']::public.staff_role[]);
  v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);

  insert into public.location_ingredients (location_id, ingredient_id, is_available, updated_by, updated_at)
  values (v_loc_id, p_ingredient_id, p_is_available, v_user.id, now())
  on conflict (location_id, ingredient_id) do update set
    is_available = excluded.is_available,
    updated_by = excluded.updated_by,
    updated_at = now();

  if not p_is_available then
    update public.orders o
    set has_out_of_stock_alert = true
    where o.location_id = v_loc_id
      and o.prep_status in ('en_cola', 'en_preparacion')
      and exists (
        select 1 from public.order_items oi
        join public.menu_item_ingredients mii on mii.menu_item_id = oi.menu_item_id
        where oi.order_id = o.id and mii.ingredient_id = p_ingredient_id
      );
    get diagnostics v_alerted = row_count;
  end if;

  return jsonb_build_object(
    'ingredient_id', p_ingredient_id,
    'location_id', v_loc_id,
    'is_available', p_is_available,
    'alerted_orders', v_alerted
  );
end;
$$;

-- Actualizar pagos para guardar location_id de la orden
create or replace function public.record_payment(
  p_session_token uuid,
  p_order_id uuid,
  p_method public.payment_method,
  p_cash_received numeric default null,
  p_transfer_verified boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_order public.orders;
  v_change numeric(10, 2) := 0;
begin
  v_user := public._require_session(p_session_token, array['barra', 'mesero', 'admin']::public.staff_role[]);
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Pedido no encontrado.'; end if;
  if v_order.prep_status = 'cancelado' then raise exception 'No se puede cobrar un pedido cancelado.'; end if;
  if v_order.payment_status = 'pagado' then raise exception 'Este pedido ya fue pagado.'; end if;

  if p_method = 'efectivo' then
    if p_cash_received is null or p_cash_received < v_order.total_amount then
      raise exception 'El efectivo recibido es menor al total del pedido ($%).', v_order.total_amount;
    end if;
    v_change := round(p_cash_received - v_order.total_amount, 2);
  elsif p_method = 'transferencia' then
    if not coalesce(p_transfer_verified, false) then
      raise exception 'Debes confirmar que verificaste la transferencia.';
    end if;
  end if;

  insert into public.payments(
    order_id, account_id, location_id, method, amount_due, cash_received, change_given, transfer_verified, recorded_by
  ) values (
    v_order.id, v_order.account_id, v_order.location_id, p_method, v_order.total_amount,
    case when p_method = 'efectivo' then p_cash_received else null end,
    case when p_method = 'efectivo' then v_change else null end,
    case when p_method = 'transferencia' then true else false end,
    v_user.id
  );

  update public.orders set payment_status = 'pagado', paid_by = v_user.id, paid_at = now() where id = v_order.id;

  if not exists (
    select 1 from public.orders
    where account_id = v_order.account_id and prep_status <> 'cancelado' and payment_status = 'pendiente'
  ) then
    update public.accounts set is_closed = true, closed_at = now() where id = v_order.account_id;
  end if;

  insert into public.order_events(order_id, event_type, payload, actor_id)
  values (v_order.id, 'paid', jsonb_build_object('method', p_method, 'amount', v_order.total_amount, 'change_given', v_change), v_user.id);

  return jsonb_build_object('order_id', v_order.id, 'folio', v_order.folio, 'method', p_method, 'amount_due', v_order.total_amount, 'change_given', v_change);
end;
$$;

create or replace function public.pay_account(
  p_session_token uuid,
  p_account_id uuid,
  p_method public.payment_method,
  p_cash_received numeric default null,
  p_transfer_verified boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_orders_total numeric(10, 2);
  v_orders_count integer;
  v_change numeric(10, 2) := 0;
  v_order public.orders;
  v_remaining_cash numeric(10, 2);
  v_applied_cash numeric(10, 2);
begin
  v_user := public._require_session(p_session_token, array['barra', 'mesero', 'admin']::public.staff_role[]);

  select count(*), coalesce(sum(total_amount), 0) into v_orders_count, v_orders_total
  from public.orders
  where account_id = p_account_id and prep_status <> 'cancelado' and payment_status = 'pendiente';

  if v_orders_count = 0 then raise exception 'Esta cuenta no tiene órdenes pendientes de pago.'; end if;

  if p_method = 'efectivo' then
    if p_cash_received is null or p_cash_received < v_orders_total then
      raise exception 'El efectivo recibido es menor al total de la cuenta ($%).', v_orders_total;
    end if;
    v_change := round(p_cash_received - v_orders_total, 2);
  elsif p_method = 'transferencia' then
    if not coalesce(p_transfer_verified, false) then
      raise exception 'Debes confirmar que verificaste la transferencia.';
    end if;
  end if;

  v_remaining_cash := coalesce(p_cash_received, 0);

  for v_order in
    select * from public.orders
    where account_id = p_account_id and prep_status <> 'cancelado' and payment_status = 'pendiente'
    order by created_at asc, folio asc for update
  loop
    v_applied_cash := case when p_method = 'efectivo' then v_remaining_cash else null end;
    insert into public.payments(
      order_id, account_id, location_id, method, amount_due, cash_received, change_given, transfer_verified, recorded_by
    ) values (
      v_order.id, v_order.account_id, v_order.location_id, p_method, v_order.total_amount,
      case when p_method = 'efectivo' then greatest(v_order.total_amount, v_applied_cash) else null end,
      case when p_method = 'efectivo' then round(greatest(v_order.total_amount, v_applied_cash) - v_order.total_amount, 2) else null end,
      case when p_method = 'transferencia' then true else false end,
      v_user.id
    );
    if p_method = 'efectivo' then
      v_remaining_cash := greatest(0, v_remaining_cash - v_order.total_amount);
    end if;
    update public.orders set payment_status = 'pagado', paid_by = v_user.id, paid_at = now() where id = v_order.id;
    insert into public.order_events(order_id, event_type, payload, actor_id)
    values (v_order.id, 'paid_account', jsonb_build_object('account_id', p_account_id, 'method', p_method, 'amount', v_order.total_amount), v_user.id);
  end loop;

  update public.accounts set is_closed = true, closed_at = now() where id = p_account_id;

  return jsonb_build_object('account_id', p_account_id, 'orders_paid', v_orders_count, 'method', p_method, 'amount_due', v_orders_total, 'change_given', v_change);
end;
$$;

-- Corte por sucursal (permitido a barra, admin y mesero de su propia sucursal)
create or replace function public.get_daily_cash_cut(
  p_session_token uuid,
  p_date date default current_date,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_loc_id uuid;
  v_total numeric(10, 2);
  v_efectivo numeric(10, 2);
  v_transferencias numeric(10, 2);
  v_by_user jsonb;
  v_pending_count integer;
  v_pending_total numeric(10, 2);
  v_cancelled_count integer;
begin
  v_user := public._require_session(p_session_token, array['barra', 'mesero', 'admin']::public.staff_role[]);
  if v_user.role = 'mesero' then
    v_loc_id := coalesce(v_user.default_location_id, v_user.current_location_id);
    if not exists (
      select 1 from public.locations
      where id = v_loc_id and is_express = true
    ) then
      raise exception 'No tienes permisos para ver el corte de caja de esta sucursal.';
    end if;
  else
    v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);
  end if;

  select
    coalesce(sum(amount_due), 0),
    coalesce(sum(amount_due) filter (where method = 'efectivo'), 0),
    coalesce(sum(amount_due) filter (where method = 'transferencia'), 0)
    into v_total, v_efectivo, v_transferencias
  from public.payments
  where recorded_at::date = p_date
    and location_id = v_loc_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'staff_id', u.id, 'name', u.name, 'role', u.role,
    'payments_count', agg.cnt, 'total', agg.total,
    'efectivo', agg.efectivo, 'transferencias', agg.transferencias
  ) order by u.name), '[]'::jsonb)
    into v_by_user
  from (
    select recorded_by, count(*) as cnt, sum(amount_due) as total,
      coalesce(sum(amount_due) filter (where method = 'efectivo'), 0) as efectivo,
      coalesce(sum(amount_due) filter (where method = 'transferencia'), 0) as transferencias
    from public.payments
    where recorded_at::date = p_date and location_id = v_loc_id
    group by recorded_by
  ) agg
  join public.staff_users u on u.id = agg.recorded_by;

  select count(*), coalesce(sum(total_amount), 0)
    into v_pending_count, v_pending_total
  from public.orders
  where created_at::date = p_date and location_id = v_loc_id
    and prep_status <> 'cancelado' and payment_status = 'pendiente';

  select count(*) into v_cancelled_count
  from public.orders
  where created_at::date = p_date and location_id = v_loc_id
    and prep_status = 'cancelado';

  return jsonb_build_object(
    'date', p_date,
    'location_id', v_loc_id,
    'sales_total', v_total,
    'efectivo_total', v_efectivo,
    'transferencias_total', v_transferencias,
    'by_user', v_by_user,
    'pending_count', v_pending_count,
    'pending_total', v_pending_total,
    'cancelled_count', v_cancelled_count
  );
end;
$$;

-- Inventario diario por sucursal
create or replace function public.save_inventory_entries(
  p_session_token uuid,
  p_date date,
  p_mode text,
  p_entries jsonb,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_loc_id uuid;
  v_entry jsonb;
  v_item_id uuid;
  v_qty numeric(10, 2);
  v_saved integer := 0;
begin
  v_user := public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);
  v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);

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
      insert into public.inventory_daily_records (inventory_date, location_id, item_id, opening_qty, updated_by)
      values (p_date, v_loc_id, v_item_id, v_qty, v_user.id)
      on conflict (inventory_date, location_id, item_id) do update set
        opening_qty = excluded.opening_qty, updated_by = excluded.updated_by, updated_at = now();
    else
      insert into public.inventory_daily_records (inventory_date, location_id, item_id, closing_qty, updated_by)
      values (p_date, v_loc_id, v_item_id, v_qty, v_user.id)
      on conflict (inventory_date, location_id, item_id) do update set
        closing_qty = excluded.closing_qty, updated_by = excluded.updated_by, updated_at = now();
    end if;
    v_saved := v_saved + 1;
  end loop;

  return jsonb_build_object('date', p_date, 'location_id', v_loc_id, 'mode', p_mode, 'saved_count', v_saved);
end;
$$;
