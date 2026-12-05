import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'

// Config de pruebas separada de vite.config.ts para no cargar el plugin PWA.
// Las pruebas corren en Node; IndexedDB lo pone fake-indexeddb (ver src/test/setup.ts).
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
  },
})
