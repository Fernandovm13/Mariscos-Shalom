# Backend — Supabase (PostgreSQL + Realtime + RPC)

Este módulo contiene el modelo de datos, las reglas de negocio atómicas (funciones RPC), políticas RLS, datos de prueba (`seed.sql`) y la configuración de **Supabase Realtime**.

## Estructura

```text
backend/
└── supabase/
    ├── config.toml
    ├── migrations/
    │   ├── 001_initial_schema.sql   # Tablas, restricciones, índices, RLS y Realtime
    │   └── 002_rpc_functions.sql    # Lógica atómica: PIN, folios, FIFO, agotados, pagos, corte
    └── seed.sql                     # Datos iniciales ilustrativos (personal y menú del PDF)
```

## Cómo levantarlo gratis en Supabase

1. Crea una cuenta y un proyecto nuevo (**plan Free**) en [supabase.com](https://supabase.com).
2. En el panel de tu proyecto abre **SQL Editor** y ejecuta en orden:
   1. `supabase/migrations/001_initial_schema.sql`
   2. `supabase/migrations/002_rpc_functions.sql`
   3. `supabase/seed.sql` *(opcional, recomendado para pruebas)*
3. Ve a **Database → Replication / Publications** y verifica que `supabase_realtime` incluya:
   - `orders`
   - `order_items`
   - `ingredients`
   - `accounts`
   - `payments`
   *(El script `001_initial_schema.sql` ya intenta agregarlas automáticamente. Por seguridad, `staff_users` no se expone en Realtime.)*
4. Ve a **Project Settings → API** y copia:
   - `Project URL` → úsalo como `VITE_SUPABASE_URL` en `frontend/.env`
   - `anon public key` → úsalo como `VITE_SUPABASE_ANON_KEY` en `frontend/.env`

## Usuarios de prueba (`seed.sql`)

| Nombre | Rol | PIN |
|---|---|---|
| Admin General | `admin` | `9999` |
| Barra / Cajera | `barra` | `1234` |
| Mesero | `mesero` | `2222` |
| Cocina 1 | `cocina` | `3333` |
| Cocina 2 | `cocina` | `4444` |

> **Cambia estos PINs** antes de usar el sistema con clientes reales.

## Garantías de negocio implementadas en PostgreSQL

- **Folio consecutivo único** (`order_folio_seq`): nunca se reinicia ni reutiliza aunque se cancele el pedido.
- **Sin duplicados**: `client_request_id UUID UNIQUE` hace idempotente el envío de pedidos ante doble toque o reintentos.
- **Cola FIFO estricta y sin colisiones en cocina**: `accept_next_order()` usa bloqueo `FOR UPDATE` para que dos cocineros nunca puedan tomar la misma comanda.
- **Turnos de cocina**: al salir de turno (`set_cook_shift(..., false)`), las comandas `en_cola` asignadas al cocinero regresan a la cola común.
- **Snapshot de precios y opciones**: cambiar precios o desactivar platillos en el menú no altera pedidos anteriores.
- **Ingredientes agotados**: `camarón cocido` y `camarón crudo (pulpa)` van separados. Al agotar uno, se alerta automáticamente a los pedidos activos que lo usan.
- **Pagos y cambio calculados en servidor**: el total, el cambio y el corte diario (`get_daily_cash_cut`) se calculan en PostgreSQL; `cocina` no tiene acceso a precios ni pagos.
- **Sesiones por PIN con hash (`pgcrypto`)**: el `pin_hash` nunca sale de la base de datos. Cada login genera un token en `staff_sessions` que valida permisos por rol en las RPCs.

## Recordatorio del plan Free

Supabase Free pausa el proyecto tras **7 días seguidos sin actividad**. En operación diaria del restaurante no se pausará; si cierran por vacaciones o se detiene el desarrollo más de una semana, basta reactivarlo desde el panel.
