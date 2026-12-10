import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // the SHA-512 suite iterates 100k WebCrypto digests twice per case; on a
    // contended machine 20 s starves it (it needs ~5 s on an idle one)
    testTimeout: 60000,
  },
})
