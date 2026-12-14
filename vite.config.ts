import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // In development the browser talks to Vite, which proxies /api and /health to the backend project.
  const env = loadEnv(mode, process.cwd(), '')
  const backend = env.VITE_DEV_API_URL || 'http://127.0.0.1:5025'
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { proxy: { '/api': backend, '/health': backend } },
  }
})
