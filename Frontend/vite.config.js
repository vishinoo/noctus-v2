import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_API_TARGET lets a second checkout (e.g. a worktree on another port)
// point its dev UI at its own backend.
const API = process.env.VITE_API_TARGET || 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.VITE_PORT) || 5173,
    proxy: {
      '/api': { target: API, changeOrigin: true },
      '/oauth': { target: API, changeOrigin: true },
      '/health': { target: API, changeOrigin: true },
    },
  },
});
