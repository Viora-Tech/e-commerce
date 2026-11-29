import { defineConfig } from 'vitest/config'

/** Pure logic and fetch-mocked Meta calls only: no database, no network. */
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } })
