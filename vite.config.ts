import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    // Keep the browser's Origin and cookie headers intact for backend checks.
    proxy: {
      '^/api(?:/|\\?|$)': 'http://127.0.0.1:3000',
      '^/health(?:\\?|$)': 'http://127.0.0.1:3000',
    },
  },
})
