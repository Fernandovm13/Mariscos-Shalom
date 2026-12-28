-- App Mariscos Shalom - Protección contra fuerza bruta en login por PIN
-- Importante: devuelve JSON ({ ok: false, ... }) en lugar de RAISE EXCEPTION para que
-- el INSERT del intento fallido SÍ se confirme (no se revierta por rollback).

create table if not exists public.pin_login_attempts (
  id uuid primary key default gen_random_uuid(),
  device_key text not null,
  attempted_at timestamptz not null default now()
);

create index if not exists idx_pin_attempts_device_time
  on public.pin_login_attempts(device_key, attempted_at desc);

create index if not exists idx_pin_attempts_time
  on public.pin_login_attempts(attempted_at desc);

alter table public.pin_login_attempts enable row level security;

-- Eliminar firma anterior de 1 parámetro para evitar ambigüedad en PostgREST/RPC
drop function if exists public.login_with_pin(text);

create or replace function public.login_with_pin(
  p_pin text,
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_device_key text;
  v_window interval := interval '15 minutes';
  v_max_device integer := 5;
  v_max_global integer := 20;
  v_device_fails integer := 0;
  v_global_fails integer := 0;
  v_oldest_in_window timestamptz;
  v_wait_seconds integer;
  v_wait_minutes integer;
  v_remaining integer;
  v_user public.staff_users;
  v_token uuid;
  v_loc public.locations;
  v_loc_id uuid;
begin
  v_device_key := coalesce(nullif(trim(p_device_id), ''), 'default');

  -- Limpieza oportuna de registros antiguos (> 1 día)
  delete from public.pin_login_attempts
  where attempted_at < now() - interval '1 day';

  -- Contar fallos recientes por dispositivo
  select count(*), min(attempted_at)
    into v_device_fails, v_oldest_in_window
  from public.pin_login_attempts
  where device_key = v_device_key
    and attempted_at >= now() - v_window;

  if v_device_fails >= v_max_device then
    v_wait_seconds := greatest(
      1,
      ceil(extract(epoch from ((v_oldest_in_window + v_window) - now())))::integer
    );
    v_wait_minutes := greatest(1, ceil(v_wait_seconds / 60.0)::integer);
    return jsonb_build_object(
      'ok', false,
      'locked', true,
      'wait_seconds', v_wait_seconds,
      'error', format('Demasiados intentos fallidos. Espera %s minuto(s) e intenta de nuevo.', v_wait_minutes)
    );
  end if;

  -- Contar fallos recientes globales (respaldo contra rotación de device_id)
  select count(*)
    into v_global_fails
  from public.pin_login_attempts
  where attempted_at >= now() - v_window;

  if v_global_fails >= v_max_global then
    return jsonb_build_object(
      'ok', false,
      'locked', true,
      'wait_seconds', 900,
      'error', 'Acceso temporalmente bloqueado por seguridad. Intenta en 15 minutos.'
    );
  end if;

  -- Validar PIN
  select * into v_user
  from public.staff_users
  where is_active = true
    and pin_hash = crypt(p_pin, pin_hash)
  limit 1;

  if not found then
    insert into public.pin_login_attempts(device_key)
    values (v_device_key);

    v_remaining := v_max_device - (v_device_fails + 1);
    if v_remaining <= 0 then
      return jsonb_build_object(
        'ok', false,
        'locked', true,
        'wait_seconds', 900,
        'remaining_attempts', 0,
        'error', 'PIN incorrecto. Límite de 5 intentos alcanzado; espera 15 minutos.'
      );
    end if;

    return jsonb_build_object(
      'ok', false,
      'locked', false,
      'remaining_attempts', v_remaining,
      'error', format('PIN incorrecto. Te quedan %s intento(s).', v_remaining)
    );
  end if;

  -- Login exitoso: limpiar fallos previos de este dispositivo
  delete from public.pin_login_attempts
  where device_key = v_device_key;

  v_loc_id := coalesce(v_user.current_location_id, v_user.default_location_id);
  if v_loc_id is null then
    select id into v_loc_id from public.locations where code = 'matriz' limit 1;
  end if;

  select * into v_loc from public.locations where id = v_loc_id;

  insert into public.staff_sessions(staff_id)
  values (v_user.id)
  returning token into v_token;

  return jsonb_build_object(
    'ok', true,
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
