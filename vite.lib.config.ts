import { defineConfig } from 'vite'

// The websites' library (src/lib/threads.ts): one ES module, no React, no app modules
// (tools/build-lib.mjs names it by its content and writes dist/lib/threads.json).
export default defineConfig({
  build: {
    outDir: 'dist-lib',
    emptyOutDir: true,
    copyPublicDir: false,
    target: 'es2020',
    lib: { entry: 'src/lib/threads.ts', formats: ['es'], fileName: () => 'threads.js' },
    minify: true,
    sourcemap: false,
  },
})
