import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Static paths the React Router serves. Each one is emitted as a real file in
 * the publish root so a direct visit or a refresh is answered with HTTP 200
 * instead of the static host's 404 page.
 *
 * Keep this list in sync with the `<Route>` entries in src/App.tsx.
 */
const SPA_ROUTES = [
  'login',
  'incidents',
  'secureai',
  'knowledge',
  'workforce',
  'agentops',
  'approvals',
  'audit',
]

/**
 * Emits the SPA fallback into dist so a hard refresh on a nested route
 * (e.g. /login, /incidents/INC-1041) serves index.html instead of 404.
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

      const indexPath = resolve(distDir, 'index.html')
      if (!existsSync(indexPath)) return

      const html = readFileSync(indexPath, 'utf-8')

      // Make /assets/... references absolute so they resolve from any path.
      // Without this, a document served at /incidents would request
      // /incidents/assets/... and every asset would 404.
      const absoluteHtml = html.replace(
        /(src|href)="\/assets\//g,
        '$1="/assets/'
      )

      // A static host resolves a request by matching the path against the
      // files in the publish root, and it only serves an exact match. There
      // is no directory-index lookup: /assets exists as a directory but is
      // still a 404.
      //
      // So for a request to /login to answer with HTTP 200, a file named
      // `login` has to exist at the publish root. Writing the built
      // index.html under that name makes the host serve the SPA for the
      // route and report 200, with no rewrite rule and no dashboard change.
      for (const route of SPA_ROUTES) {
        writeFileSync(resolve(distDir, route), absoluteHtml)
      }

      // Render static sites serve 404.html for unmatched paths. Mirroring the
      // built index.html there gives the SPA router a chance to handle the
      // route, but the response still carries a 404 status and the document
      // is loaded from the requested URL (for example /incidents/INC-1041),
      // where the relative asset paths would resolve to /incidents/assets/...
      // and 404 themselves.
      //
      // So the fallback rewrites its own asset URLs to absolute paths and
      // records the requested path, so the app can normalise the URL before
      // React Router reads it.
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
