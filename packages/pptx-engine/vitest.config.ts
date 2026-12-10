import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // house standard; the 5 s default starves these build/zip suites when the
    // machine is loaded by ~200 sibling test files
    testTimeout: 20000,
  },
})
