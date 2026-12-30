import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      useCredentials: true,
      includeAssets: ['favicon.svg', 'logo-shalom.jpg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        id: '/',
        name: 'Aguachiles y Mariscos Shalom',
        short_name: 'Shalom',
        description: 'Sistema de comandas digitales para barra fría, meseros y cocina.',
        lang: 'es-MX',
        theme_color: '#0b2229',
        background_color: '#0b2229',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,ico}'],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
  },
});
