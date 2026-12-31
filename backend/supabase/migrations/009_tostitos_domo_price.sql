-- App Mariscos Shalom - Cargo extra de $5.00 en Tostitos preparados cuando es en domo separado
-- Aplica únicamente a la opción de domo del platillo "Tostitos preparados".

update public.menu_presentation_options o
set extra_price = 5.00
from public.menu_presentation_groups g
join public.menu_items m on m.id = g.menu_item_id
where o.group_id = g.id
  and lower(m.name) like '%tostitos%'
  and lower(o.label) like '%domo%';
