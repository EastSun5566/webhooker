/// <reference types="vitest/config" />

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const serverTarget = 'http://127.0.0.1:5566'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 9527,
    strictPort: true,
    proxy: {
      '/api': { target: serverTarget, ws: true },
      '/hook': { target: serverTarget },
      '/healthz': { target: serverTarget },
    },
  },
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'http://localhost/' } },
    setupFiles: ['./src/test-setup.ts'],
    clearMocks: true,
    restoreMocks: true,
    unstubGlobals: true,
  },
})
