import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
// @ts-ignore: the project has no Node types (only vite.config.ts runs in Node)
import { execSync } from 'node:child_process'

declare const process: { env: Record<string, string | undefined> }

// The websites' library (src/lib/threads.ts, docs/event-applications.md §7) goes with every build:
// <outDir>/lib/threads-<hash>.js + threads.json, served at chat.<domain>/lib/ (tools/build-lib.mjs).
function websitesLib(): Plugin {
  let out = 'dist'
  return {
    name: 'websites-lib',
    apply: 'build',
    configResolved(c) { out = c.build.outDir },
    closeBundle() { execSync(`node tools/build-lib.mjs ${JSON.stringify(out)}`, { stdio: ['ignore', 'ignore', 'inherit'] }) },
  }
}

// The Belfry look (VITE_THEME=belfry) is the community's chat, named "Chat": its own page title,
// install name, colours and icon. Any other build keeps Open Source Village's.
function belfryNames(): Plugin {
  const on = process.env.VITE_THEME === 'belfry'
  return {
    name: 'belfry-names',
    transformIndexHtml(html) {
      if (!on) return html
      return html
        .replace(/<title>[^<]*<\/title>/, '<title>Chat</title>')
        .replace(/(<meta name="theme-color" content=")[^"]*/, '$1#ffffff')
        .replace('./icons/apple-touch-icon.png', './icons/belfry/apple-touch-icon.png')
        .replace('./icons/icon-192.png', './icons/belfry/icon-192.png')
        // always at the root of chat.<domain>, also opened at a path (chat.<domain>/login/<username>,
        // served as is so the #l= secret survives): the page's own files from the root
        .replace(/(src|href)="\.\//g, '$1="/')
    },
    generateBundle() {
      if (!on) return
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: JSON.stringify({
          // the box puts its community's name in place of this one (`belfry apply`, app_brand: it
          // renames "Open Source Village"), as it does for the home-screen title: an installed chat
          // is "Belfry Brussels" in the dock, not one more "Chat"
          name: 'Open Source Village', short_name: 'Village',
          id: '/', start_url: '/', scope: '/', display: 'standalone',
          // a click on the dock icon brings back the open window instead of a second one
          launch_handler: { client_mode: 'focus-existing' },
          background_color: '#ffffff', theme_color: '#ffffff',
          icons: [
            { src: 'icons/belfry/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icons/belfry/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            // the mark sits inside the maskable safe circle (radius 0.4): masks can't clip it
            { src: 'icons/belfry/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        }, null, 2),
      })
    },
  }
}

// base './' so the build works from any sub-path (e.g. /projects/osv-app/); the Belfry chat is
// always at the root of chat.<domain> and is opened at paths too (/login/<username>): '/'
// the chat's version, shown in About Belfry: the commit it is built from and the day
const version = (() => {
  let sha = 'dev'
  try { sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { /* not a git checkout */ }
  return `${sha} · ${new Date().toISOString().slice(0, 10)}`
})()

export default defineConfig({
  base: process.env.VITE_THEME === 'belfry' ? '/' : './',
  plugins: [react(), belfryNames(), websitesLib()],
  define: { __CHAT_VERSION__: JSON.stringify(version) },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'vendor-react'
          if (id.includes('/nostr-tools/') || id.includes('/@noble/') || id.includes('/idb/')) return 'vendor-nostr'
        },
      },
    },
  },
})
