import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export default defineConfig(({ command }) => {
  const localLayoutRoot = fileURLToPath(new URL('../../fo-standard-layout', import.meta.url))
  const useLocalLayout = command === 'serve' && existsSync(localLayoutRoot)

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: useLocalLayout ? [
        { find: '@finding-order/standard-layout/style.css', replacement: `${localLayoutRoot}/src/lib/styles.css` },
        { find: '@finding-order/standard-layout/auth/client', replacement: `${localLayoutRoot}/src/auth/client.tsx` },
        { find: /^@finding-order\/standard-layout$/, replacement: `${localLayoutRoot}/src/lib/index.ts` },
      ] : [],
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
      ...(useLocalLayout ? { fs: { allow: [fileURLToPath(new URL('..', import.meta.url)), localLayoutRoot] } } : {}),
    },
  }
})
