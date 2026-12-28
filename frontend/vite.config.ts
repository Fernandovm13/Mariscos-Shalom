import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'logo-shalom.jpg'],
      manifest: {
        name: 'Aguachiles y Mariscos Shalom',
        short_name: 'Shalom',
        description: 'Sistema de comandas digitales para barra fría, meseros y cocina.',
        lang: 'es-MX',
        theme_color: '#0b2229',
        background_color: '#f2f7f8',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          {
            src: '/logo-shalom.jpg',
            sizes: '512x512',
            type: 'image/jpeg',
            purpose: 'any',
          },
          {
            src: '/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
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
