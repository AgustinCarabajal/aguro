import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3001', '/socket.io': { target: 'http://localhost:3001', ws: true } } },
  build: {
    target: 'es2020', cssMinify: true, chunkSizeWarningLimit: 1600,
    rollupOptions: { output: { manualChunks(id) {
      // Librerías pesadas en chunks propios: se cachean aparte y solo se descargan al entrar al duelo.
      if (id.includes('node_modules/phaser')) return 'phaser';
      if (id.includes('node_modules/three')) return 'three';
      if (id.includes('node_modules/socket.io') || id.includes('node_modules/engine.io') || id.includes('node_modules/@socket.io')) return 'socket';
      if (['react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler', '@remix-run'].some(p => id.includes('node_modules/' + p + '/'))) return 'react';
    } } },
  },
});
