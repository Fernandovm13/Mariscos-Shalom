-- App Mariscos Shalom - Eliminar sobrecargas antiguas de RPCs (previas a 004_locations.sql)
-- Corrige el error: "Could not choose the best candidate function between..."
-- dejando únicamente las versiones multi-sucursal (con p_location_id).

drop function if exists public.set_cook_shift(uuid, boolean);
drop function if exists public.get_active_cooks_count();
drop function if exists public.create_order(uuid, uuid, text, text, public.service_type, jsonb, uuid, text);
drop function if exists public.accept_next_order(uuid);
drop function if exists public.get_kitchen_orders(uuid);
drop function if exists public.toggle_ingredient_availability(uuid, uuid, boolean);
drop function if exists public.get_daily_cash_cut(uuid, date);
drop function if exists public.save_inventory_entries(uuid, date, text, jsonb);

-- También limpia la caché de esquema de PostgREST por si acaso
notify pgrst, 'reload schema';
