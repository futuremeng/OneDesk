import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@onedesk/electron-utils',
          '@onedesk/ai-provider',
          '@onedesk/ai-search',
          '@onedesk/i18n',
          '@onedesk/ui',
          '@onedesk/vsdx-reader',
          'zod',
        ],
      }),
    ],
  },
  preload: {},
  renderer: { plugins: [react()] },
})
