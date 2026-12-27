import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  // `npm run dev` runs this server inside Tauri; the app's Rust server (src-tauri) handles /api and /auth on 3001.
  // The Host header is passed through so Microsoft sign-in returns to this port.
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://localhost:3001', changeOrigin: false },
      '/auth': { target: 'http://localhost:3001', changeOrigin: false },
    },
  },
})
