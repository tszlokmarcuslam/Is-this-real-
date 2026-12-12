import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const root = resolve(__dirname, 'src/renderer')
const pages = ['pet', 'snip', 'overlay', 'settings', 'listen']

export default defineConfig({
  root,
  plugins: [react()],
  clearScreen: false, // keep tauri dev's Rust output visible
  server: { port: 5173, strictPort: true },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  build: {
    outDir: resolve(__dirname, 'out/renderer'),
    emptyOutDir: true,
    target: 'es2022', // WebView2 is evergreen Chromium
    rollupOptions: { input: Object.fromEntries(pages.map((p) => [p, resolve(root, `${p}.html`)])) }
  },
  test: { root: __dirname } // tests live in src/shared too, outside the Vite root
})
