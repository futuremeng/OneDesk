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
          '@onedesk/ui',
          'zod',
        ],
      }),
    ],
  },
  preload: {},
  renderer: { plugins: [react()] },
})
