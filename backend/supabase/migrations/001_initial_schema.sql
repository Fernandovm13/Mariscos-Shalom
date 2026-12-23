-- App Mariscos Shalom - Esquema inicial (PostgreSQL / Supabase)
-- Cubre: usuarios por PIN, sesiones, ingredientes, menú dinámico con snapshots,
-- cuentas abiertas por mesa, órdenes con folio consecutivo e idempotencia,
-- pagos separados, auditoría y cortes del día.

create extension if not exists pgcrypto;

-- =============================================================================
-- 1. Tipos enumerados
-- =============================================================================
do $$ begin
  create type public.staff_role as enum ('barra', 'mesero', 'cocina', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.service_type as enum ('comer_aqui', 'para_llevar');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.prep_status as enum (
    'en_cola',
    'en_preparacion',
    'listo',
    'entregado',
    'cancelado'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_status as enum ('pendiente', 'pagado');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_method as enum ('efectivo', 'transferencia');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.presentation_scope as enum ('comer_aqui', 'para_llevar', 'ambos');
exception when duplicate_object then null; end $$;

-- =============================================================================
-- 2. Personal y sesiones (PIN nunca se expone al cliente)
-- =============================================================================
create table if not exists public.staff_users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role public.staff_role not null,
  pin_hash text not null,
  on_shift boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.staff_sessions (
  token uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '18 hours'),
  revoked_at timestamptz
);

create index if not exists idx_staff_sessions_staff on public.staff_sessions(staff_id);

-- =============================================================================
-- 3. Ingredientes (camarón cocido y camarón crudo/pulpa van separados)
-- =============================================================================
create table if not exists public.ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_available boolean not null default true,
  is_active boolean not null default true,
  updated_by uuid references public.staff_users(id),
  updated_at timestamptz not null default now()
);

-- =============================================================================
-- 4. Administración dinámica del menú
-- =============================================================================
create table if not exists public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  is_active boolean not null default true
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.menu_categories(id),
  name text not null unique,
  description text,
  is_mixed boolean not null default false, -- Si es mixto, se avisa para ofrecer cambio al cliente
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.menu_item_sizes (
  id uuid primary key default gen_random_uuid(),
  menu_item_id uuid not null references public.menu_items(id) on delete cascade,
  name text not null, -- ej: Chico, Mediano, Grande, Único
  price numeric(10, 2) not null check (price >= 0),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  unique (menu_item_id, name)
);

-- Relación platillo <-> ingrediente (is_required bloquea el platillo si falta; en mixtos alerta)
create table if not exists public.menu_item_ingredients (
  menu_item_id uuid not null references public.menu_items(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete restrict,
  is_required boolean not null default true,
  primary key (menu_item_id, ingredient_id)
);

-- Modificadores rápidos (sin cebolla, sin picante, salsa aparte, etc.)
create table if not exists public.menu_modifiers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  is_active boolean not null default true
);

-- Grupos de presentación obligatorios por platillo (ej: Tostiaguachile para llevar)
create table if not exists public.menu_presentation_groups (
  id uuid primary key default gen_random_uuid(),
  menu_item_id uuid not null references public.menu_items(id) on delete cascade,
  name text not null, -- ej: "Presentación para llevar"
  applies_to public.presentation_scope not null default 'ambos',
  is_required boolean not null default true,
  is_active boolean not null default true,
  unique (menu_item_id, name)
);

create table if not exists public.menu_presentation_options (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.menu_presentation_groups(id) on delete cascade,
  label text not null, -- ej: "Listo (en la bolsa)" / "Aguachile en domo separado"
  extra_price numeric(10, 2) not null default 0 check (extra_price >= 0),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  unique (group_id, label)
);

-- =============================================================================
-- 5. Cuentas abiertas (para ligar órdenes adicionales de la misma mesa)
-- =============================================================================
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  table_number text,
  service_type public.service_type not null,
  is_closed boolean not null default false,
  opened_by uuid not null references public.staff_users(id),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists idx_accounts_open on public.accounts(is_closed, opened_at);

-- =============================================================================
-- 6. Órdenes / Comandas y secuencia de folio consecutivo
-- =============================================================================
-- Folio único y consecutivo. Nunca se reinicia ni reutiliza (tampoco al cancelar).
create sequence if not exists public.order_folio_seq
  as bigint
  start with 1
  increment by 1
  no minvalue
  no maxvalue
  no cycle;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  folio bigint not null unique default nextval('public.order_folio_seq'),
  client_request_id uuid not null unique, -- Idempotencia contra doble toque / reintentos
  account_id uuid not null references public.accounts(id),
  customer_name text not null,
  table_number text,
  service_type public.service_type not null,
  prep_status public.prep_status not null default 'en_cola',
  payment_status public.payment_status not null default 'pendiente',
  total_amount numeric(10, 2) not null default 0 check (total_amount >= 0),
  notes text,

  -- Control de turnos y alertas
  assigned_cook_id uuid references public.staff_users(id),
  change_pending boolean not null default false,
  change_summary text,
  has_out_of_stock_alert boolean not null default false,
  cancel_reason text,

  -- Trazabilidad completa
  created_by uuid not null references public.staff_users(id),
  created_at timestamptz not null default now(),
  accepted_by uuid references public.staff_users(id),
  accepted_at timestamptz,
  ready_by uuid references public.staff_users(id),
  ready_at timestamptz,
  delivered_by uuid references public.staff_users(id),
  delivered_at timestamptz,
  cancelled_by uuid references public.staff_users(id),
  cancelled_at timestamptz,
  paid_by uuid references public.staff_users(id),
  paid_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_orders_queue on public.orders(prep_status, created_at);
create index if not exists idx_orders_account on public.orders(account_id);
create index if not exists idx_orders_cook on public.orders(assigned_cook_id, prep_status);
create index if not exists idx_orders_created_at on public.orders(created_at);

-- =============================================================================
-- 7. Detalle de comanda (con snapshot de precios, modificadores y presentación)
-- =============================================================================
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  menu_item_id uuid not null references public.menu_items(id),
  menu_item_size_id uuid not null references public.menu_item_sizes(id),
  quantity integer not null check (quantity > 0),

  -- Snapshots para que cambios futuros en el menú no alteren pedidos anteriores
  item_name_snapshot text not null,
  size_name_snapshot text not null,
  unit_price_snapshot numeric(10, 2) not null check (unit_price_snapshot >= 0),
  extra_price_snapshot numeric(10, 2) not null default 0 check (extra_price_snapshot >= 0),
  line_total numeric(10, 2) not null check (line_total >= 0),
  modifiers_snapshot jsonb not null default '[]'::jsonb,
  presentations_snapshot jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_items_order on public.order_items(order_id);

-- =============================================================================
-- 8. Pagos (sin pasarela bancaria; solo registro y cálculo de cambio)
-- =============================================================================
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id),
  account_id uuid not null references public.accounts(id),
  method public.payment_method not null,
  amount_due numeric(10, 2) not null check (amount_due >= 0),
  cash_received numeric(10, 2),
  change_given numeric(10, 2),
  transfer_verified boolean not null default false,
  recorded_by uuid not null references public.staff_users(id),
  recorded_at timestamptz not null default now(),
  constraint chk_cash_payment check (
    (method = 'efectivo' and cash_received is not null and cash_received >= amount_due and change_given is not null)
    or
    (method = 'transferencia' and transfer_verified = true)
  )
);

create index if not exists idx_payments_recorded_at on public.payments(recorded_at);
create index if not exists idx_payments_recorded_by on public.payments(recorded_by);

-- =============================================================================
-- 9. Bitácora de eventos (auditoría de cambios y alertas)
-- =============================================================================
create table if not exists public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  actor_id uuid references public.staff_users(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_order_events_order on public.order_events(order_id, created_at);

-- =============================================================================
-- 10. Trigger updated_at
-- =============================================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_staff_users_updated on public.staff_users;
create trigger trg_staff_users_updated
before update on public.staff_users
for each row execute function public.set_updated_at();

drop trigger if exists trg_menu_items_updated on public.menu_items;
create trigger trg_menu_items_updated
before update on public.menu_items
for each row execute function public.set_updated_at();

drop trigger if exists trg_orders_updated on public.orders;
create trigger trg_orders_updated
before update on public.orders
for each row execute function public.set_updated_at();

-- =============================================================================
-- 11. Seguridad base (RLS)
-- Bloqueamos lectura directa de staff_users (pin_hash) y staff_sessions.
-- Las mutaciones críticas se ejecutan vía funciones RPC SECURITY DEFINER.
-- =============================================================================
alter table public.staff_users enable row level security;
alter table public.staff_sessions enable row level security;
alter table public.ingredients enable row level security;
alter table public.menu_categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.menu_item_sizes enable row level security;
alter table public.menu_item_ingredients enable row level security;
alter table public.menu_modifiers enable row level security;
alter table public.menu_presentation_groups enable row level security;
alter table public.menu_presentation_options enable row level security;
alter table public.accounts enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.order_events enable row level security;

-- Lectura de catálogo e ingredientes para la PWA (no contiene datos sensibles)
drop policy if exists "read_ingredients" on public.ingredients;
create policy "read_ingredients" on public.ingredients for select using (true);

drop policy if exists "read_menu_categories" on public.menu_categories;
create policy "read_menu_categories" on public.menu_categories for select using (true);

drop policy if exists "read_menu_items" on public.menu_items;
create policy "read_menu_items" on public.menu_items for select using (true);

drop policy if exists "read_menu_item_sizes" on public.menu_item_sizes;
create policy "read_menu_item_sizes" on public.menu_item_sizes for select using (true);

drop policy if exists "read_menu_item_ingredients" on public.menu_item_ingredients;
create policy "read_menu_item_ingredients" on public.menu_item_ingredients for select using (true);

drop policy if exists "read_menu_modifiers" on public.menu_modifiers;
create policy "read_menu_modifiers" on public.menu_modifiers for select using (true);

drop policy if exists "read_menu_presentation_groups" on public.menu_presentation_groups;
create policy "read_menu_presentation_groups" on public.menu_presentation_groups for select using (true);

drop policy if exists "read_menu_presentation_options" on public.menu_presentation_options;
create policy "read_menu_presentation_options" on public.menu_presentation_options for select using (true);

-- Lectura en tiempo real de operación (las vistas de cocina se filtran por RPC sin precios)
drop policy if exists "read_accounts" on public.accounts;
create policy "read_accounts" on public.accounts for select using (true);

drop policy if exists "read_orders" on public.orders;
create policy "read_orders" on public.orders for select using (true);

drop policy if exists "read_order_items" on public.order_items;
create policy "read_order_items" on public.order_items for select using (true);

drop policy if exists "read_payments" on public.payments;
create policy "read_payments" on public.payments for select using (true);

drop policy if exists "read_order_events" on public.order_events;
create policy "read_order_events" on public.order_events for select using (true);

-- =============================================================================
-- 12. Habilitar Supabase Realtime
-- =============================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'orders',
    'order_items',
    'ingredients',
    'accounts',
    'payments',
    'menu_presentation_options'
  ] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
