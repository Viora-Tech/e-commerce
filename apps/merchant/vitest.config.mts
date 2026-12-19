import path from 'node:path'
import { defineConfig } from 'vitest/config'

/** Pure functions only: nothing here may import react-native. */
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: { include: ['test/**/*.test.ts'] },
})
