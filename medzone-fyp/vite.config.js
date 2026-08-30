import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true, // Fail if port 5173 is in use instead of trying other ports
    host: 'localhost',
  },
  build: {
    rollupOptions: {
      output: {
        // Split the heavy third-party libraries out of the app bundle. Leaflet is
        // only used by the map pages and socket.io only once authenticated, so
        // separating them keeps the main chunk under the 500 kB warning limit and
        // lets the browser cache vendor code across app deploys.
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'map-vendor': ['leaflet', 'react-leaflet'],
          'socket-vendor': ['socket.io-client'],
        },
      },
    },
  },
})