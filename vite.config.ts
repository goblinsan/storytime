import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

/**
 * Where the dev server sends what the API answers. The API's own port unless
 * CONTESORA_DEV_API names another, so a second working copy can run beside the
 * first on ports of its own (two sessions at work on the app at once).
 */
const API = process.env.CONTESORA_DEV_API || 'http://localhost:3001'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // Where the built client is served from. The gateway preview deployment
  // presents it under /storytime/; the public site at its own hostname serves
  // it from the root (CONTESORA_BASE=/ at build time). Dev is always the root.
  base: command === 'build' ? (process.env.CONTESORA_BASE || '/storytime/') : '/',
  plugins: [react()],
  test: {
    // These suites run against one real Postgres and each truncates it, so they
    // cannot run in parallel. Isolating by database per file would be the other
    // answer; this one is honest and costs a few seconds.
    fileParallelism: false,
    setupFiles: [
      // supertest binds the wildcard address and connects to 127.0.0.1; another
      // local daemon can hold that port on loopback and answer instead. See the
      // file: this was the intermittent failure.
      './server/__tests__/support/supertestLoopback.js',
      // Records every failing response with its body, but only when
      // STORYTIME_DIAGNOSE names a file to write to.
      './server/__tests__/support/diagnoseResponses.js',
    ],
  },
  server: {
    proxy: {
      '/api': {
        target: API,
        changeOrigin: true,
      },
      // Reference art is served by the API from import/, not from public/, so
      // it has to be proxied too or every portrait is a broken image in dev.
      '/reference': {
        target: API,
        changeOrigin: true,
      },
      // Kept pictures, likewise: the API reads them off the storage volume.
      // Without this the dev server answers with index.html and every accepted
      // portrait is a broken image that looks like the copy failed.
      '/media-files': {
        target: API,
        changeOrigin: true,
      },
      // A published work's pictures (server/editions.js).
      '/editions': {
        target: API,
        changeOrigin: true,
      },
    },
  },
}))
