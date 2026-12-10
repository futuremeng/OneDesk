import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup-equality.ts', 'tests/setup-strict-xml.ts'],
    // the 2000-level deep-table suites parse megabytes of XML; a moment they
    // outrun 20 s when the machine is loaded by 300 sibling test files
    testTimeout: 60000,
  },
})
