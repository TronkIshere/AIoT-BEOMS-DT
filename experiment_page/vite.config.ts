import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? './' : '/',
  plugins: [react(), tailwind()],
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:' + (process.env.HEC_API_PORT ?? '8000') } },
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes('/node_modules/three/build/three.core.js')) return 'three-core'
          if (id.includes('/node_modules/three/')) return 'three-renderer'
          if (id.includes('/node_modules/@react-three/')) return 'three-react'
        },
      },
    },
  },
}))
