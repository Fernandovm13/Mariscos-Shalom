# Frontend — PWA (React + TypeScript + Vite + Tailwind CSS)

Interfaz web instalable (PWA) para Android, iOS y tablet, conectada a **Supabase** (backend en `../backend`).

## Configuración local

1. Instala dependencias:
   ```bash
   npm install
   ```
2. Copia `.env.example` a `.env` y coloca tus credenciales de Supabase:
   ```bash
   VITE_SUPABASE_URL=https://tu-proyecto.supabase.co
   VITE_SUPABASE_ANON_KEY=tu-anon-key
   ```
3. Inicia el servidor de desarrollo:
   ```bash
   npm run dev
   ```
4. Compilar para producción (Cloudflare Pages / Vercel):
   ```bash
   npm run build
   ```

## Pantallas base incluidas en este arranque

- **Inicio por PIN** (con botón táctil grande y desbloqueo de audio/sonido para iOS y Android).
- **Indicador de conexión** en vivo (online / offline / sin configurar Supabase).
- **Barra / Cajera** (shell base para comandas, pagos y corte).
- **Mesero** (shell base para toma de pedidos y seguimiento).
- **Cocina** (shell base sin precios, turno activo, cola FIFO e ingredientes agotados).

## Deploy gratuito

- **Cloudflare Pages** o **Vercel**: conecta el repo, define **Root directory** = `frontend`, **Build command** = `npm run build`, **Output directory** = `dist`, y agrega las variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.
