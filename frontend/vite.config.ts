import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Emits the SPA fallback into dist so a hard refresh on a nested route
 * (e.g. /login, /incidents/INC-0041) serves index.html instead of 404.
 *
 * The files are written on every build because dist/ is regenerated from
 * scratch and a hand-placed file there would not survive.
 */
function spaFallback(): Plugin {
  return {
    name: 'spa-fallback',
    apply: 'build',
    closeBundle() {
      const distDir = resolve(process.cwd(), 'dist')

      // Netlify/Cloudflare Pages style rewrite rule.
      writeFileSync(resolve(distDir, '_redirects'), '/*    /index.html   200\n')

      // Render static sites serve 404.html for unmatched paths, so mirroring
      // the built index.html gives the SPA router a chance to handle the route.
      const indexPath = resolve(distDir, 'index.html')
      if (existsSync(indexPath)) {
        writeFileSync(resolve(distDir, '404.html'), readFileSync(indexPath, 'utf-8'))
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    spaFallback(),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8000',
        ws: true,
      },
    },
  },
})
