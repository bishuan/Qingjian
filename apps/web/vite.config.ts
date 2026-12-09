import react from '@vitejs/plugin-react'
import { foliate } from '@qingjian/reader/vite'
import { defineConfig } from 'vitest/config'

// The Go server embeds dist/ and serves it on the same port as the API.
// In development Vite proxies /api to the server (default :8080).
export default defineConfig({
  plugins: [react(), foliate()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.QJ_API ?? 'http://localhost:8080' },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 800,
  },
  css: { modules: { localsConvention: 'camelCaseOnly' } },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
