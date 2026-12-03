import { defineConfig } from 'vitest/config'

export default defineConfig({
  server: { port: 5174, strictPort: true },
  worker: { format: 'es' },
  test: { name: 'viewer', environment: 'happy-dom' },
})
