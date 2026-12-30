-- App Mariscos Shalom - Selección de sucursal al iniciar turno para Barra y Alo (Mesera)
-- Permite que Luis (barra), Alo (barra) y Alo (mesera) elijan Matriz o 5ta Poniente
-- al iniciar su turno, manteniendo a Toño (mesero Matriz) sin este selector.

create or replace function public.set_staff_shift(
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
begin
  v_user := public._require_session(
    p_session_token,
    array['barra', 'mesero', 'cocina', 'admin']::public.staff_role[]
  );

  if v_user.role = 'mesero' and lower(trim(v_user.name)) <> 'alo' then
    raise exception 'No tienes permisos para cambiar de sucursal.';
  end if;

  v_loc_id := coalesce(p_location_id, v_user.current_location_id, v_user.default_location_id);

  update public.staff_users
  set on_shift = p_on_shift,
      current_location_id = v_loc_id
  where id = v_user.id;

  return jsonb_build_object(
    'on_shift', p_on_shift,
    'location_id', v_loc_id
  );
end;
$$;
