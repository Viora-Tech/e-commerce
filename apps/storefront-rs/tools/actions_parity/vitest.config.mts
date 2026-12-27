import { fileURLToPath } from 'node:url'
import { loadTestEnv, parallelDbTests } from '@commerce/config/test-env'
import { defineConfig } from 'vitest/config'

// The test database only (`commerce_test_rsactions_w1`): the env file is loaded by the TS test
// helper, never read by hand; the Rust server gets the URL from this process.
loadTestEnv('rsactions', fileURLToPath(new URL('../../../../.env.test', import.meta.url)))

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // delivery-quote.parity.test.ts imports the storefront's own `checkoutDelivery`.
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: fileURLToPath(new URL('./server-only-stub.ts', import.meta.url)) },
      { find: /^@\/(.*)$/, replacement: `${fileURLToPath(new URL('../../../storefront/src', import.meta.url)).replaceAll('\\', '/')}/$1` },
    ],
  },
  test: {
    include: ['*.parity.test.ts'],
    globalSetup: [fileURLToPath(new URL('./global-setup.ts', import.meta.url))],
    ...parallelDbTests(),
    testTimeout: 60000,
    hookTimeout: 120000,
  },
})
