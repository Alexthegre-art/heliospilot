import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { hardwareResearchPlugin } from './server/hardware/plugin.ts'
import { marketTariffPlugin } from './server/market.ts'

export default defineConfig({
  plugins: [
    react(),
    hardwareResearchPlugin(),
    marketTariffPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
      manifest: {
        id: './',
        name: 'HelioPilot',
        short_name: 'HelioPilot',
        description: 'Predictive hot water energy management · Ενεργειακή διαχείριση ζεστού νερού',
        lang: 'el',
        start_url: './',
        scope: './',
        display: 'standalone',
        theme_color: '#f3f5fa',
        background_color: '#f3f5fa',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{html,js,css,svg,png,woff2,webmanifest}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },
    }),
  ],
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
})
