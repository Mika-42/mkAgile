import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [vue()],
  resolve: { alias: { 'frappe-gantt/dist-css': fileURLToPath(new URL('../node_modules/frappe-gantt/dist/frappe-gantt.css', import.meta.url)) } },
  build: { license: true, outDir: '../dist', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:7331',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', request => {
            // The development UI uses a separate loopback port.
            if (request.getHeader('origin') === 'http://127.0.0.1:5173') {
              request.setHeader('origin', 'http://127.0.0.1:7331')
            }
          })
        }
      }
    },
    strictPort: true
  }
})
