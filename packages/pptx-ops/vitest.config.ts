import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      // Resolve sibling sources by path (not via node_modules) so a worktree
      // whose node_modules is linked to another checkout still tests local edits.
      '@onedesk/pptx-engine/table-grid': resolve(here, '../pptx-engine/src/table-grid.ts'),
      '@onedesk/pptx-engine/identity': resolve(here, '../pptx-engine/src/identity.ts'),
      '@onedesk/pptx-engine/background-promote': resolve(
        here,
        '../pptx-engine/src/background-promote.ts',
      ),
      '@onedesk/pptx-engine/chart-subkind': resolve(here, '../pptx-engine/src/chart-subkind.ts'),
      '@onedesk/pptx-engine/chart-workbook': resolve(
        here,
        '../pptx-engine/src/chart-workbook.ts',
      ),
      '@onedesk/pptx-engine/chart-part': resolve(here, '../pptx-engine/src/chart-part.ts'),
      '@onedesk/pptx-engine/chartex-build': resolve(here, '../pptx-engine/src/chartex-build.ts'),
      '@onedesk/pptx-engine': resolve(here, '../pptx-engine/src/index.ts'),
      '@onedesk/pptx-render': resolve(here, '../pptx-render/src/index.ts'),
      '@onedesk/docx-engine/math': resolve(here, '../docx-engine/src/math.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
