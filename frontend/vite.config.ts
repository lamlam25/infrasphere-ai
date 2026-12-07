import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Emits the SPA fallback into dist so a hard refresh on a nested route
 * (e.g. /login, /incidents/INC-0041) serves the app instead of a dead page.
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

      // Netlify/Cloudflare Pages style rewrite rule. These hosts read this
      // file and rewrite every path to index.html with a 200 status.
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
      // The host also picks the Content-Type from the file extension, and
      // falls back to binary/octet-stream for anything it does not know.
      // A browser handed that type downloads the file instead of rendering
      // it, so a route cannot be published as an extensionless file.
      //
      // The rewrite rule in render.yaml is therefore what turns a deep link
      // into a 200. The 404 document below is the fallback for hosts that
      // have no rewrite configured: it still boots the app, so the route
      // renders, but the response status stays 404.
      //
      // Render static sites serve 404.html for unmatched paths. Mirroring the
      // built index.html there gives the SPA router a chance to handle the
      // route, but the response still carries a 404 status and the document
      // is loaded from the requested URL (for example /incidents/INC-0041),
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
