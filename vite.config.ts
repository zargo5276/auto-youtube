import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: {outDir: '../../build', emptyOutDir: true, rollupOptions: {input: ['src/web/index.html', 'src/web/render.html']}, modulePreload: {polyfill: false}},
  server: {host: '127.0.0.1', port: 5173, strictPort: true, proxy: {'/api': 'http://127.0.0.1:24317'}},
});
