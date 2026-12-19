import { defineConfig } from 'vitest/config'

// No .env here on purpose: Shipway has no test mode, so tests never read real credentials.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 20000 } })
