# App Mariscos Shalom

Sistema de comandas digitales en tiempo real para marisquería (barra fría), diseñado a partir de [Requerimientos_comandas_marisqueria.pdf](./Requerimientos_comandas_marisqueria.pdf).

## Estructura del proyecto

```text
AppMariscosShalom/
├── backend/    # Supabase (PostgreSQL): esquema, funciones RPC atómicas, Realtime y seed
└── frontend/   # PWA (React + TypeScript + Vite + Tailwind CSS) para tablet y celulares
```

> **Nota sobre conectividad:** el PDF original contemplaba operación 100% local sin internet. Por decisión de arquitectura actual, el backend corre en la nube (Supabase Free) y el frontend se publica gratis (Cloudflare Pages / Vercel), lo que requiere internet en el local (Wi-Fi o datos móviles).

## Inicio rápido

1. Configura el proyecto gratuito en Supabase siguiendo [backend/README.md](./backend/README.md).
2. Configura e inicia la PWA siguiendo [frontend/README.md](./frontend/README.md).
