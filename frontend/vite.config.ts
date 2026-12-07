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

      // Render static sites serve 404.html for unmatched paths. Mirroring the
      // built index.html there gives the SPA router a chance to handle the
      // route, but the response still carries a 404 status and the document
      // is loaded from the requested URL (for example /incidents/INC-0041),
      // where the relative asset paths would resolve to /incidents/assets/...
      // and 404 themselves.
      //
      // So the fallback rewrites its own asset URLs to absolute paths and
      // bounces the browser to the same route with a trailing slash-free
      // clean URL before the app boots.
      const indexPath = resolve(distDir, 'index.html')
      if (existsSync(indexPath)) {
        const html = readFileSync(indexPath, 'utf-8')

        // Make /assets/... references absolute so they resolve from any path.
        const absoluteHtml = html.replace(
          /(src|href)="\/assets\//g,
          '$1="/assets/'
        )

        // Signal to the app that it was served through the 404 fallback so
        // it can normalise the URL before React Router reads it.
        const bootstrap = [
          '<script>',
          '(function(){',
          '  var p = window.location.pathname;',
          '  if (p && p !== "/" && !p.endsWith("/")) {',
          '    try { sessionStorage.setItem("infrasphere_spa_fallback", p); } catch (e) {}',
          '  }',
          '})();',
          '</script>',
        ].join('\n')

        writeFileSync(
          resolve(distDir, '404.html'),
          absoluteHtml.replace('</head>', `${bootstrap}\n</head>`)
        )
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
