-- App Mariscos Shalom - Datos iniciales (menú base proporcionado, precios en $0 hasta confirmar)

-- 1. Usuarios de ejemplo (cambiar PINs antes de producción)
insert into public.staff_users (name, role, pin_hash, on_shift)
values
  ('Admin General', 'admin', crypt('9999', gen_salt('bf')), true),
  ('Barra / Cajera', 'barra', crypt('1234', gen_salt('bf')), true),
  ('Mesero', 'mesero', crypt('2222', gen_salt('bf')), true),
  ('Cocina 1', 'cocina', crypt('3333', gen_salt('bf')), true),
  ('Cocina 2', 'cocina', crypt('4444', gen_salt('bf')), false)
on conflict do nothing;

-- 2. Ingredientes (camarón cocido y camarón crudo van separados)
insert into public.ingredients (name)
values
  ('Camarón cocido'),
  ('Camarón crudo'),
  ('Pulpo'),
  ('Atún'),
  ('Callo de hacha'),
  ('Jaiba')
on conflict (name) do nothing;

-- 3. Categorías
insert into public.menu_categories (name, sort_order)
values
  ('Aguachiles y Tostis', 1),
  ('Tostadas', 2),
  ('Especialidades y Charolas', 3),
  ('Cocteles y Clamatadas', 4),
  ('Bebidas', 5)
on conflict (name) do nothing;

-- 4. Modificadores rápidos
insert into public.menu_modifiers (name, sort_order)
values
  ('Sin cebolla', 1),
  ('Sin pepino', 2),
  ('Sin cilantro', 3),
  ('Sin aderezo', 4),
  ('Poco picante', 5),
  ('Sin picante', 6),
  ('Salsa aparte', 7)
on conflict (name) do nothing;

-- 5. Platillos (sin precios aún -> $0.00; editables desde Barra / Cajera)
insert into public.menu_items (category_id, name, description, is_mixed, sort_order)
select c.id, v.name, v.description, v.is_mixed, v.sort_order
from (values
  ('Aguachiles y Tostis', 'Tostiaguachiles', 'Tostitos morados o verdes con aguachile y salsa a elegir.', false, 1),
  ('Aguachiles y Tostis', 'Aguachile', 'Tamaño único con salsa a elegir.', false, 2),
  ('Tostadas', 'Tostada de aguachile', 'Tostada de aguachile con salsa a elegir.', false, 1),
  ('Tostadas', 'Tostada de atún', 'Tostada fresca de atún.', false, 2),
  ('Tostadas', 'Tostada de jaiba', 'Tostada de jaiba.', false, 3),
  ('Especialidades y Charolas', 'Ceviche trukutru', 'Especialidad de la casa (mixto).', true, 1),
  ('Especialidades y Charolas', 'Callo de hacha', 'Orden de callo de hacha.', false, 2),
  ('Especialidades y Charolas', 'Charola', 'Charola mixta de mariscos.', true, 3),
  ('Especialidades y Charolas', 'Shalom VIP', 'Especialidad Shalom VIP (mixto).', true, 4),
  ('Especialidades y Charolas', 'Manitas de jaiba', 'Orden de manitas de jaiba.', false, 5),
  ('Cocteles y Clamatadas', 'Coctel de camarón', 'Coctel clásico de camarón cocido.', false, 1),
  ('Cocteles y Clamatadas', 'Clamatada', 'Clamato preparado de la casa.', false, 2),
  ('Bebidas', 'Refresco Coca-Cola', 'Refresco frío.', false, 1),
  ('Bebidas', 'Agua fresca', 'Sabor a elegir.', false, 2)
) as v(category_name, name, description, is_mixed, sort_order)
join public.menu_categories c on c.name = v.category_name
on conflict (name) do nothing;

-- 6. Tamaños (precios en $0.00 hasta que Barra / Admin los capture)
insert into public.menu_item_sizes (menu_item_id, name, price, sort_order)
select m.id, v.size_name, v.price, v.sort_order
from (values
  ('Tostiaguachiles', 'Único', 0.00, 1),
  ('Aguachile', 'Único', 0.00, 1),
  ('Tostada de aguachile', 'Único', 0.00, 1),
  ('Tostada de atún', 'Único', 0.00, 1),
  ('Tostada de jaiba', 'Único', 0.00, 1),
  ('Ceviche trukutru', 'Único', 0.00, 1),
  ('Callo de hacha', 'Único', 0.00, 1),
  ('Charola', 'Chica', 0.00, 1),
  ('Charola', 'Mediana', 0.00, 2),
  ('Charola', 'Grande', 0.00, 3),
  ('Shalom VIP', 'Único', 0.00, 1),
  ('Manitas de jaiba', 'Único', 0.00, 1),
  ('Coctel de camarón', 'Único', 0.00, 1),
  ('Clamatada', 'Único', 0.00, 1),
  ('Refresco Coca-Cola', 'Único', 0.00, 1),
  ('Agua fresca', 'Único', 0.00, 1)
) as v(item_name, size_name, price, sort_order)
join public.menu_items m on m.name = v.item_name
on conflict (menu_item_id, name) do nothing;

-- 7. Relación platillo <-> ingrediente (para bloqueo y alertas de agotados)
insert into public.menu_item_ingredients (menu_item_id, ingredient_id, is_required)
select m.id, i.id, true
from (values
  ('Tostiaguachiles', 'Camarón crudo'),
  ('Aguachile', 'Camarón crudo'),
  ('Tostada de aguachile', 'Camarón crudo'),
  ('Tostada de atún', 'Atún'),
  ('Tostada de jaiba', 'Jaiba'),
  ('Manitas de jaiba', 'Jaiba'),
  ('Callo de hacha', 'Callo de hacha'),
  ('Coctel de camarón', 'Camarón cocido'),
  ('Ceviche trukutru', 'Camarón cocido'),
  ('Ceviche trukutru', 'Camarón crudo'),
  ('Ceviche trukutru', 'Pulpo'),
  ('Charola', 'Camarón cocido'),
  ('Charola', 'Camarón crudo'),
  ('Charola', 'Pulpo'),
  ('Shalom VIP', 'Camarón cocido'),
  ('Shalom VIP', 'Camarón crudo'),
  ('Shalom VIP', 'Pulpo'),
  ('Shalom VIP', 'Callo de hacha')
) as v(item_name, ing_name)
join public.menu_items m on m.name = v.item_name
join public.ingredients i on i.name = v.ing_name
on conflict (menu_item_id, ingredient_id) do nothing;

-- 8. Opciones obligatorias por platillo (Tostitos, Salsa, Sabor, Modalidad para llevar)
-- Tostiaguachiles: Tostitos
insert into public.menu_presentation_groups (menu_item_id, name, applies_to, is_required)
select id, 'Tostitos', 'ambos'::public.presentation_scope, true
from public.menu_items where name = 'Tostiaguachiles'
on conflict (menu_item_id, name) do nothing;

insert into public.menu_presentation_options (group_id, label, extra_price, sort_order)
select g.id, v.label, 0.00, v.sort_order
from (values ('Tostitos morados', 1), ('Tostitos verdes', 2)) as v(label, sort_order)
join public.menu_presentation_groups g on g.name = 'Tostitos'
join public.menu_items m on m.id = g.menu_item_id and m.name = 'Tostiaguachiles'
on conflict (group_id, label) do nothing;

-- Tostiaguachiles: Modalidad para llevar
insert into public.menu_presentation_groups (menu_item_id, name, applies_to, is_required)
select id, 'Modalidad para llevar', 'para_llevar'::public.presentation_scope, true
from public.menu_items where name = 'Tostiaguachiles'
on conflict (menu_item_id, name) do nothing;

insert into public.menu_presentation_options (group_id, label, extra_price, sort_order)
select g.id, v.label, 0.00, v.sort_order
from (values ('Listo (en la bolsa)', 1), ('Aguachile en domo separado', 2)) as v(label, sort_order)
join public.menu_presentation_groups g on g.name = 'Modalidad para llevar'
join public.menu_items m on m.id = g.menu_item_id and m.name = 'Tostiaguachiles'
on conflict (group_id, label) do nothing;

-- Salsas (Mango habanero, Verde, Negra) para Tostiaguachiles, Aguachile y Tostada de aguachile
insert into public.menu_presentation_groups (menu_item_id, name, applies_to, is_required)
select id, 'Salsa', 'ambos'::public.presentation_scope, true
from public.menu_items where name in ('Tostiaguachiles', 'Aguachile', 'Tostada de aguachile')
on conflict (menu_item_id, name) do nothing;

insert into public.menu_presentation_options (group_id, label, extra_price, sort_order)
select g.id, v.label, 0.00, v.sort_order
from (values ('Mango habanero', 1), ('Verde', 2), ('Negra', 3)) as v(label, sort_order)
join public.menu_presentation_groups g on g.name = 'Salsa'
on conflict (group_id, label) do nothing;

-- Aguas frescas: Sabor
insert into public.menu_presentation_groups (menu_item_id, name, applies_to, is_required)
select id, 'Sabor', 'ambos'::public.presentation_scope, true
from public.menu_items where name = 'Agua fresca'
on conflict (menu_item_id, name) do nothing;

insert into public.menu_presentation_options (group_id, label, extra_price, sort_order)
select g.id, v.label, 0.00, v.sort_order
from (values ('Limón con fresa', 1), ('Mango', 2), ('Maracuyá', 3), ('Moras', 4)) as v(label, sort_order)
join public.menu_presentation_groups g on g.name = 'Sabor'
join public.menu_items m on m.id = g.menu_item_id and m.name = 'Agua fresca'
on conflict (group_id, label) do nothing;
