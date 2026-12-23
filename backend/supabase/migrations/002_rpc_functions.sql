-- App Mariscos Shalom - Funciones RPC atómicas y seguras (PostgreSQL / Supabase)

-- =============================================================================
-- Helper interno: valida token de sesión y rol permitido
-- =============================================================================
create or replace function public._require_session(
  p_session_token uuid,
  p_allowed_roles public.staff_role[] default null
)
returns public.staff_users
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
begin
  select u.*
    into v_user
  from public.staff_sessions s
  join public.staff_users u on u.id = s.staff_id
  where s.token = p_session_token
    and s.revoked_at is null
    and s.expires_at > now()
    and u.is_active = true;

  if not found then
    raise exception 'Sesión inválida o expirada. Inicia sesión con tu PIN.';
  end if;

  if p_allowed_roles is not null and not (v_user.role = any(p_allowed_roles)) then
    raise exception 'No tienes permisos para realizar esta acción.';
  end if;

  return v_user;
end;
$$;

revoke all on function public._require_session(uuid, public.staff_role[]) from public;

-- =============================================================================
-- 1. Personal y autenticación por PIN (sin exponer pin_hash)
-- =============================================================================
create or replace function public.list_staff_public()
returns table (
  id uuid,
  name text,
  role public.staff_role,
  on_shift boolean,
  is_active boolean
)
language sql
security definer
set search_path = public
as $$
  select id, name, role, on_shift, is_active
  from public.staff_users
  where is_active = true
  order by role, name;
$$;

create or replace function public.login_with_pin(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_token uuid;
begin
  select *
    into v_user
  from public.staff_users
  where is_active = true
    and pin_hash = crypt(p_pin, pin_hash)
  limit 1;

  if not found then
    raise exception 'PIN incorrecto.';
  end if;

  insert into public.staff_sessions(staff_id)
  values (v_user.id)
  returning token into v_token;

  return jsonb_build_object(
    'session_token', v_token,
    'user', jsonb_build_object(
      'id', v_user.id,
      'name', v_user.name,
      'role', v_user.role,
      'on_shift', v_user.on_shift
    )
  );
end;
$$;

create or replace function public.logout_session(p_session_token uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.staff_sessions
  set revoked_at = now()
  where token = p_session_token;
end;
$$;

-- Turno de cocina: si sale de turno, sus pedidos no iniciados regresan a la cola
create or replace function public.set_cook_shift(
  p_session_token uuid,
  p_on_shift boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_released integer := 0;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'admin']::public.staff_role[]);

  update public.staff_users
  set on_shift = p_on_shift
  where id = v_user.id;

  if not p_on_shift then
    update public.orders
    set assigned_cook_id = null
    where assigned_cook_id = v_user.id
      and prep_status = 'en_cola';
    get diagnostics v_released = row_count;
  end if;

  return jsonb_build_object(
    'on_shift', p_on_shift,
    'released_orders', v_released
  );
end;
$$;

-- =============================================================================
-- 2. Crear pedido (idempotente, folio consecutivo, snapshot de precios)
-- =============================================================================
-- p_items formato JSONB:
-- [
--   {
--     "menu_item_id": "uuid",
--     "menu_item_size_id": "uuid",
--     "quantity": 2,
--     "modifier_ids": ["uuid"],
--     "presentation_option_ids": ["uuid"],
--     "notes": "opcional"
--   }
-- ]
create or replace function public.create_order(
  p_session_token uuid,
  p_client_request_id uuid,
  p_customer_name text,
  p_table_number text,
  p_service_type public.service_type,
  p_items jsonb,
  p_account_id uuid default null,
  p_notes text default null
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

  -- Idempotencia: si ya existe este client_request_id, devuelve el mismo pedido
  select * into v_existing
  from public.orders
  where client_request_id = p_client_request_id;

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

  -- Cuenta existente (mesa que pide algo más) o nueva cuenta
  if p_account_id is not null then
    select id into v_account_id
    from public.accounts
    where id = p_account_id and is_closed = false;
    if not found then
      raise exception 'La cuenta seleccionada no existe o ya está cerrada.';
    end if;
  else
    insert into public.accounts(customer_name, table_number, service_type, opened_by)
    values (trim(p_customer_name), nullif(trim(p_table_number), ''), p_service_type, v_user.id)
    returning id into v_account_id;
  end if;

  -- Crear cabecera (asigna folio consecutivo único en order_folio_seq)
  insert into public.orders(
    client_request_id,
    account_id,
    customer_name,
    table_number,
    service_type,
    notes,
    created_by
  ) values (
    p_client_request_id,
    v_account_id,
    trim(p_customer_name),
    nullif(trim(p_table_number), ''),
    p_service_type,
    nullif(trim(p_notes), ''),
    v_user.id
  )
  returning * into v_order;

  -- Insertar cada platillo con validación y snapshot
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item->>'quantity')::integer, 0);
    if v_qty <= 0 then
      raise exception 'La cantidad debe ser mayor a 0.';
    end if;

    select * into v_menu_item
    from public.menu_items
    where id = (v_item->>'menu_item_id')::uuid and is_active = true;

    if not found then
      raise exception 'Platillo no disponible.';
    end if;

    select * into v_size
    from public.menu_item_sizes
    where id = (v_item->>'menu_item_size_id')::uuid
      and menu_item_id = v_menu_item.id
      and is_active = true;

    if not found then
      raise exception 'Tamaño no válido para %.', v_menu_item.name;
    end if;

    -- Validar ingredientes agotados
    select i.name into v_missing_required_ing
    from public.menu_item_ingredients mii
    join public.ingredients i on i.id = mii.ingredient_id
    where mii.menu_item_id = v_menu_item.id
      and mii.is_required = true
      and i.is_available = false
      and v_menu_item.is_mixed = false
    limit 1;

    if v_missing_required_ing is not null then
      raise exception 'Platillo bloqueado: % está agotado.', v_missing_required_ing;
    end if;

    if v_menu_item.is_mixed then
      select exists (
        select 1
        from public.menu_item_ingredients mii
        join public.ingredients i on i.id = mii.ingredient_id
        where mii.menu_item_id = v_menu_item.id and i.is_available = false
      ) into v_missing_mixed_ing;
      if v_missing_mixed_ing then
        v_order_has_out_of_stock_alert := true;
      end if;
    end if;

    -- Validar presentaciones obligatorias según tipo de servicio
    select g.name into v_missing_pres
    from public.menu_presentation_groups g
    where g.menu_item_id = v_menu_item.id
      and g.is_active = true
      and g.is_required = true
      and (g.applies_to = 'ambos' or g.applies_to::text = p_service_type::text)
      and not exists (
        select 1
        from public.menu_presentation_options o
        where o.group_id = g.id
          and o.is_active = true
          and o.id in (
            select (val)::uuid
            from jsonb_array_elements_text(coalesce(v_item->'presentation_option_ids', '[]'::jsonb)) as val
          )
      )
    limit 1;

    if v_missing_pres is not null then
      raise exception 'Debes elegir una opción para "%" en %.', v_missing_pres, v_menu_item.name;
    end if;

    -- Snapshot de modificadores
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.sort_order), '[]'::jsonb)
      into v_modifiers
    from public.menu_modifiers m
    where m.is_active = true
      and m.id in (
        select (val)::uuid
        from jsonb_array_elements_text(coalesce(v_item->'modifier_ids', '[]'::jsonb)) as val
      );

    -- Snapshot de presentaciones y precio extra
    select
      coalesce(jsonb_agg(jsonb_build_object(
        'group_name', g.name,
        'option_id', o.id,
        'label', o.label,
        'extra_price', o.extra_price
      ) order by o.sort_order), '[]'::jsonb),
      coalesce(sum(o.extra_price), 0)
      into v_presentations, v_extra
    from public.menu_presentation_options o
    join public.menu_presentation_groups g on g.id = o.group_id
    where o.is_active = true
      and g.menu_item_id = v_menu_item.id
      and o.id in (
        select (val)::uuid
        from jsonb_array_elements_text(coalesce(v_item->'presentation_option_ids', '[]'::jsonb)) as val
      );

    v_line_total := (v_size.price + v_extra) * v_qty;
    v_total := v_total + v_line_total;

    insert into public.order_items(
      order_id,
      menu_item_id,
      menu_item_size_id,
      quantity,
      item_name_snapshot,
      size_name_snapshot,
      unit_price_snapshot,
      extra_price_snapshot,
      line_total,
      modifiers_snapshot,
      presentations_snapshot,
      notes
    ) values (
      v_order.id,
      v_menu_item.id,
      v_size.id,
      v_qty,
      v_menu_item.name,
      v_size.name,
      v_size.price,
      v_extra,
      v_line_total,
      v_modifiers,
      v_presentations,
      nullif(trim(v_item->>'notes'), '')
    );
  end loop;

  update public.orders
  set total_amount = v_total,
      has_out_of_stock_alert = v_order_has_out_of_stock_alert
  where id = v_order.id;

  insert into public.order_events(order_id, event_type, payload, actor_id)
  values (
    v_order.id,
    'created',
    jsonb_build_object('folio', v_order.folio, 'total_amount', v_total),
    v_user.id
  );

  return jsonb_build_object(
    'order_id', v_order.id,
    'folio', v_order.folio,
    'account_id', v_account_id,
    'total_amount', v_total,
    'duplicate_prevented', false
  );
end;
$$;

-- =============================================================================
-- 3. Cocina acepta la siguiente comanda en orden FIFO estricto (sin duplicar)
-- =============================================================================
create or replace function public.accept_next_order(p_session_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_order public.orders;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'admin']::public.staff_role[]);

  if v_user.role = 'cocina' and not v_user.on_shift then
    raise exception 'Marca que estás en turno antes de aceptar comandas.';
  end if;

  -- Regla de negocio: un cocinero solo puede preparar 1 comanda a la vez
  if exists (
    select 1
    from public.orders
    where assigned_cook_id = v_user.id
      and prep_status = 'en_preparacion'
  ) then
    raise exception 'Ya tienes una comanda en preparación. Márcala como Lista antes de aceptar otra.';
  end if;

  -- Orden estricto de llegada (FIFO). SKIP LOCKED evita que dos cocineros tomen la misma.
  select *
    into v_order
  from public.orders
  where prep_status = 'en_cola'
    and assigned_cook_id is null
  order by created_at asc, folio asc
  for update skip locked
  limit 1;

  if not found then
    return jsonb_build_object('accepted', false, 'reason', 'No hay pedidos en cola.');
  end if;

  update public.orders
  set prep_status = 'en_preparacion',
      assigned_cook_id = v_user.id,
      accepted_by = v_user.id,
      accepted_at = now()
  where id = v_order.id;

  insert into public.order_events(order_id, event_type, actor_id)
  values (v_order.id, 'accepted', v_user.id);

  return jsonb_build_object(
    'accepted', true,
    'order_id', v_order.id,
    'folio', v_order.folio
  );
end;
$$;

-- Vista de cocina sin precios
create or replace function public.get_kitchen_orders(p_session_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_result jsonb;
begin
  perform public._require_session(p_session_token, array['cocina', 'barra', 'admin']::public.staff_role[]);

  select coalesce(jsonb_agg(row_data order by created_at asc, folio asc), '[]'::jsonb)
    into v_result
  from (
    select
      o.created_at,
      o.folio,
      jsonb_build_object(
        'id', o.id,
        'folio', o.folio,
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
            'id', oi.id,
            'quantity', oi.quantity,
            'item_name', oi.item_name_snapshot,
            'size_name', oi.size_name_snapshot,
            'modifiers', oi.modifiers_snapshot,
            'presentations', oi.presentations_snapshot,
            'notes', oi.notes
          ) order by oi.created_at asc), '[]'::jsonb)
          from public.order_items oi
          where oi.order_id = o.id
        )
      ) as row_data
    from public.orders o
    where o.prep_status in ('en_cola', 'en_preparacion', 'listo')
  ) t;

  return v_result;
end;
$$;

-- =============================================================================
-- 4. Cambios de estado y confirmación de cambios en preparación
-- =============================================================================
create or replace function public.update_order_status(
  p_session_token uuid,
  p_order_id uuid,
  p_new_status public.prep_status,
  p_cancel_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_order public.orders;
begin
  v_user := public._require_session(p_session_token);

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pedido no encontrado.';
  end if;

  if p_new_status = 'listo' then
    if v_user.role not in ('cocina', 'admin') then
      raise exception 'Solo cocina puede marcar un pedido como Listo.';
    end if;
    if v_order.prep_status <> 'en_preparacion' then
      raise exception 'Solo se puede marcar Listo un pedido en preparación.';
    end if;
    update public.orders
    set prep_status = 'listo', ready_by = v_user.id, ready_at = now()
    where id = p_order_id;

  elsif p_new_status = 'entregado' then
    if v_user.role not in ('barra', 'mesero', 'admin') then
      raise exception 'Solo barra o mesero puede marcar un pedido como Entregado.';
    end if;
    if v_order.prep_status <> 'listo' then
      raise exception 'El pedido debe estar Listo antes de entregarse.';
    end if;
    update public.orders
    set prep_status = 'entregado', delivered_by = v_user.id, delivered_at = now()
    where id = p_order_id;

  elsif p_new_status = 'cancelado' then
    if v_user.role not in ('barra', 'mesero', 'admin') then
      raise exception 'Solo barra o mesero puede cancelar un pedido.';
    end if;
    if v_order.prep_status in ('entregado', 'cancelado') then
      raise exception 'No se puede cancelar un pedido ya entregado o cancelado.';
    end if;
    update public.orders
    set prep_status = 'cancelado',
        cancelled_by = v_user.id,
        cancelled_at = now(),
        cancel_reason = nullif(trim(p_cancel_reason), '')
    where id = p_order_id;
  else
    raise exception 'Transición de estado no permitida.';
  end if;

  insert into public.order_events(order_id, event_type, payload, actor_id)
  values (
    p_order_id,
    'status_' || p_new_status::text,
    jsonb_build_object('reason', p_cancel_reason),
    v_user.id
  );

  return jsonb_build_object('order_id', p_order_id, 'prep_status', p_new_status);
end;
$$;

create or replace function public.request_order_change(
  p_session_token uuid,
  p_order_id uuid,
  p_summary text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_order public.orders;
begin
  v_user := public._require_session(p_session_token, array['barra', 'mesero', 'admin']::public.staff_role[]);

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Pedido no encontrado.';
  end if;

  if v_order.prep_status not in ('en_cola', 'en_preparacion') then
    raise exception 'No se pueden solicitar cambios cuando el pedido ya está listo o cerrado.';
  end if;

  update public.orders
  set change_pending = (v_order.prep_status = 'en_preparacion'),
      change_summary = trim(p_summary)
  where id = p_order_id;

  insert into public.order_events(order_id, event_type, payload, actor_id)
  values (p_order_id, 'change_requested', jsonb_build_object('summary', trim(p_summary)), v_user.id);

  return jsonb_build_object(
    'order_id', p_order_id,
    'requires_kitchen_confirmation', (v_order.prep_status = 'en_preparacion')
  );
end;
$$;

create or replace function public.confirm_order_change(
  p_session_token uuid,
  p_order_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'admin']::public.staff_role[]);

  update public.orders
  set change_pending = false
  where id = p_order_id;

  insert into public.order_events(order_id, event_type, actor_id)
  values (p_order_id, 'change_confirmed', v_user.id);

  return jsonb_build_object('order_id', p_order_id, 'confirmed', true);
end;
$$;

-- =============================================================================
-- 5. Ingredientes agotados (alerta automática a pedidos ya enviados)
-- =============================================================================
create or replace function public.toggle_ingredient_availability(
  p_session_token uuid,
  p_ingredient_id uuid,
  p_is_available boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.staff_users;
  v_alerted integer := 0;
begin
  v_user := public._require_session(p_session_token, array['cocina', 'barra', 'admin']::public.staff_role[]);

  update public.ingredients
  set is_available = p_is_available,
      updated_by = v_user.id,
      updated_at = now()
  where id = p_ingredient_id;

  if not found then
    raise exception 'Ingrediente no encontrado.';
  end if;

  if not p_is_available then
    update public.orders o
    set has_out_of_stock_alert = true
    where o.prep_status in ('en_cola', 'en_preparacion')
      and exists (
        select 1
        from public.order_items oi
        join public.menu_item_ingredients mii on mii.menu_item_id = oi.menu_item_id
        where oi.order_id = o.id
          and mii.ingredient_id = p_ingredient_id
      );
    get diagnostics v_alerted = row_count;
  end if;

  return jsonb_build_object(
    'ingredient_id', p_ingredient_id,
    'is_available', p_is_available,
    'alerted_orders', v_alerted
  );
end;
$$;

-- =============================================================================
-- 6. Registro de pago y cálculo de cambio (sin pasarela bancaria)
-- =============================================================================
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

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pedido no encontrado.';
  end if;

  if v_order.prep_status = 'cancelado' then
    raise exception 'No se puede cobrar un pedido cancelado.';
  end if;

  if v_order.payment_status = 'pagado' then
    raise exception 'Este pedido ya fue pagado.';
  end if;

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
    order_id,
    account_id,
    method,
    amount_due,
    cash_received,
    change_given,
    transfer_verified,
    recorded_by
  ) values (
    v_order.id,
    v_order.account_id,
    p_method,
    v_order.total_amount,
    case when p_method = 'efectivo' then p_cash_received else null end,
    case when p_method = 'efectivo' then v_change else null end,
    case when p_method = 'transferencia' then true else false end,
    v_user.id
  );

  update public.orders
  set payment_status = 'pagado',
      paid_by = v_user.id,
      paid_at = now()
  where id = v_order.id;

  -- Si todas las órdenes no canceladas de la cuenta ya están pagadas, cerramos la cuenta
  if not exists (
    select 1
    from public.orders
    where account_id = v_order.account_id
      and prep_status <> 'cancelado'
      and payment_status = 'pendiente'
  ) then
    update public.accounts
    set is_closed = true, closed_at = now()
    where id = v_order.account_id;
  end if;

  insert into public.order_events(order_id, event_type, payload, actor_id)
  values (
    v_order.id,
    'paid',
    jsonb_build_object('method', p_method, 'amount', v_order.total_amount, 'change_given', v_change),
    v_user.id
  );

  return jsonb_build_object(
    'order_id', v_order.id,
    'folio', v_order.folio,
    'method', p_method,
    'amount_due', v_order.total_amount,
    'change_given', v_change
  );
end;
$$;

-- =============================================================================
-- 7. Corte del día (solo Barra / Cajera y Admin)
-- =============================================================================
create or replace function public.get_daily_cash_cut(
  p_session_token uuid,
  p_date date default current_date
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_total numeric(10, 2);
  v_efectivo numeric(10, 2);
  v_transferencias numeric(10, 2);
  v_by_user jsonb;
  v_pending_count integer;
  v_pending_total numeric(10, 2);
  v_cancelled_count integer;
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  select
    coalesce(sum(amount_due), 0),
    coalesce(sum(amount_due) filter (where method = 'efectivo'), 0),
    coalesce(sum(amount_due) filter (where method = 'transferencia'), 0)
    into v_total, v_efectivo, v_transferencias
  from public.payments
  where recorded_at::date = p_date;

  select coalesce(jsonb_agg(jsonb_build_object(
    'staff_id', u.id,
    'name', u.name,
    'role', u.role,
    'payments_count', agg.cnt,
    'total', agg.total,
    'efectivo', agg.efectivo,
    'transferencias', agg.transferencias
  ) order by u.name), '[]'::jsonb)
    into v_by_user
  from (
    select
      recorded_by,
      count(*) as cnt,
      sum(amount_due) as total,
      coalesce(sum(amount_due) filter (where method = 'efectivo'), 0) as efectivo,
      coalesce(sum(amount_due) filter (where method = 'transferencia'), 0) as transferencias
    from public.payments
    where recorded_at::date = p_date
    group by recorded_by
  ) agg
  join public.staff_users u on u.id = agg.recorded_by;

  select count(*), coalesce(sum(total_amount), 0)
    into v_pending_count, v_pending_total
  from public.orders
  where created_at::date = p_date
    and prep_status <> 'cancelado'
    and payment_status = 'pendiente';

  select count(*)
    into v_cancelled_count
  from public.orders
  where created_at::date = p_date
    and prep_status = 'cancelado';

  return jsonb_build_object(
    'date', p_date,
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

-- =============================================================================
-- 8. Cobrar cuenta completa (suma todas las órdenes pendientes de una mesa)
-- =============================================================================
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

  -- Bloquear las órdenes pendientes de la cuenta
  select count(*), coalesce(sum(total_amount), 0)
    into v_orders_count, v_orders_total
  from public.orders
  where account_id = p_account_id
    and prep_status <> 'cancelado'
    and payment_status = 'pendiente';

  if v_orders_count = 0 then
    raise exception 'Esta cuenta no tiene órdenes pendientes de pago.';
  end if;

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
    select *
    from public.orders
    where account_id = p_account_id
      and prep_status <> 'cancelado'
      and payment_status = 'pendiente'
    order by created_at asc, folio asc
    for update
  loop
    v_applied_cash := case
      when p_method = 'efectivo' then v_remaining_cash
      else null
    end;

    insert into public.payments(
      order_id,
      account_id,
      method,
      amount_due,
      cash_received,
      change_given,
      transfer_verified,
      recorded_by
    ) values (
      v_order.id,
      v_order.account_id,
      p_method,
      v_order.total_amount,
      case when p_method = 'efectivo' then greatest(v_order.total_amount, v_applied_cash) else null end,
      case when p_method = 'efectivo' then round(greatest(v_order.total_amount, v_applied_cash) - v_order.total_amount, 2) else null end,
      case when p_method = 'transferencia' then true else false end,
      v_user.id
    );

    if p_method = 'efectivo' then
      v_remaining_cash := greatest(0, v_remaining_cash - v_order.total_amount);
    end if;

    update public.orders
    set payment_status = 'pagado',
        paid_by = v_user.id,
        paid_at = now()
    where id = v_order.id;

    insert into public.order_events(order_id, event_type, payload, actor_id)
    values (
      v_order.id,
      'paid_account',
      jsonb_build_object('account_id', p_account_id, 'method', p_method, 'amount', v_order.total_amount),
      v_user.id
    );
  end loop;

  update public.accounts
  set is_closed = true, closed_at = now()
  where id = p_account_id;

  return jsonb_build_object(
    'account_id', p_account_id,
    'orders_paid', v_orders_count,
    'method', p_method,
    'amount_due', v_orders_total,
    'change_given', v_change
  );
end;
$$;

-- =============================================================================
-- 9. Contador público de cocineros en turno (para encabezado de Cocina)
-- =============================================================================
create or replace function public.get_active_cooks_count()
returns integer
language sql
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.staff_users
  where role = 'cocina'
    and is_active = true
    and on_shift = true;
$$;

-- =============================================================================
-- 10. Administración del menú (Barra / Cajera y Admin)
-- =============================================================================
create or replace function public.admin_update_size_price(
  p_session_token uuid,
  p_size_id uuid,
  p_price numeric,
  p_is_active boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  if p_price < 0 then
    raise exception 'El precio no puede ser negativo.';
  end if;

  update public.menu_item_sizes
  set price = round(p_price, 2),
      is_active = p_is_active
  where id = p_size_id;

  if not found then
    raise exception 'Tamaño no encontrado.';
  end if;

  return jsonb_build_object('size_id', p_size_id, 'price', round(p_price, 2), 'is_active', p_is_active);
end;
$$;

create or replace function public.admin_toggle_menu_item(
  p_session_token uuid,
  p_menu_item_id uuid,
  p_is_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  update public.menu_items
  set is_active = p_is_active
  where id = p_menu_item_id;

  if not found then
    raise exception 'Platillo no encontrado.';
  end if;

  return jsonb_build_object('menu_item_id', p_menu_item_id, 'is_active', p_is_active);
end;
$$;

create or replace function public.admin_add_menu_item(
  p_session_token uuid,
  p_category_id uuid,
  p_name text,
  p_size_name text,
  p_price numeric,
  p_is_mixed boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_item_id uuid;
  v_size_id uuid;
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  if coalesce(trim(p_name), '') = '' then
    raise exception 'El nombre del platillo es obligatorio.';
  end if;

  insert into public.menu_items(category_id, name, is_mixed)
  values (p_category_id, trim(p_name), coalesce(p_is_mixed, false))
  returning id into v_item_id;

  insert into public.menu_item_sizes(menu_item_id, name, price, sort_order)
  values (v_item_id, coalesce(nullif(trim(p_size_name), ''), 'Único'), greatest(0, round(coalesce(p_price, 0), 2)), 1)
  returning id into v_size_id;

  return jsonb_build_object('menu_item_id', v_item_id, 'size_id', v_size_id);
end;
$$;

create or replace function public.admin_add_size(
  p_session_token uuid,
  p_menu_item_id uuid,
  p_size_name text,
  p_price numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_size_id uuid;
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  insert into public.menu_item_sizes(menu_item_id, name, price, sort_order)
  values (p_menu_item_id, trim(p_size_name), greatest(0, round(coalesce(p_price, 0), 2)), 10)
  returning id into v_size_id;

  return jsonb_build_object('size_id', v_size_id);
end;
$$;

create or replace function public.admin_add_modifier(
  p_session_token uuid,
  p_name text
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

  insert into public.menu_modifiers(name, sort_order)
  values (trim(p_name), 20)
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.admin_add_ingredient(
  p_session_token uuid,
  p_name text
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

  insert into public.ingredients(name, is_available)
  values (trim(p_name), true)
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

-- =============================================================================
-- 11. Administración de opciones de presentación (ej. sabores de Aguas frescas)
-- =============================================================================
create or replace function public.admin_add_presentation_option(
  p_session_token uuid,
  p_group_id uuid,
  p_label text,
  p_extra_price numeric default 0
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

  if coalesce(trim(p_label), '') = '' then
    raise exception 'Escribe el nombre de la opción.';
  end if;

  insert into public.menu_presentation_options(group_id, label, extra_price, sort_order, is_active)
  values (p_group_id, trim(p_label), greatest(0, round(coalesce(p_extra_price, 0), 2)), 20, true)
  on conflict (group_id, label) do update
    set is_active = true,
        extra_price = excluded.extra_price
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'label', trim(p_label), 'is_active', true);
end;
$$;

create or replace function public.admin_toggle_presentation_option(
  p_session_token uuid,
  p_option_id uuid,
  p_is_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  update public.menu_presentation_options
  set is_active = p_is_active
  where id = p_option_id;

  if not found then
    raise exception 'Opción no encontrada.';
  end if;

  return jsonb_build_object('id', p_option_id, 'is_active', p_is_active);
end;
$$;

create or replace function public.admin_delete_presentation_option(
  p_session_token uuid,
  p_option_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public._require_session(p_session_token, array['barra', 'admin']::public.staff_role[]);

  delete from public.menu_presentation_options
  where id = p_option_id;

  if not found then
    raise exception 'Opción no encontrada.';
  end if;

  return jsonb_build_object('id', p_option_id, 'deleted', true);
end;
$$;
