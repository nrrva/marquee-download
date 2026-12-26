import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const alias = { '@shared': resolve('src/shared') }

export default defineConfig({
  main: {
    resolve: { alias },
    // The speech engine runs in its own process, so it's a file of its own.
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), speechWorker: resolve('src/main/speechWorker.ts') } } }
  },
  preload: { resolve: { alias } },
  renderer: {
    resolve: { alias },
    plugins: [react(), tailwindcss()]
  }
})
