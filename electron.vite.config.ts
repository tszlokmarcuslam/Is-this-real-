import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const pages = ['pet', 'snip', 'overlay', 'settings', 'listen']

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    optimizeDeps: { exclude: ['@huggingface/transformers'] },
    build: {
      rollupOptions: {
        input: Object.fromEntries(pages.map((p) => [p, resolve(__dirname, `src/renderer/${p}.html`)]))
      }
    }
  }
})
