import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  // Only crawl the app entry. Without this, Vite also scans demo HTML in
  // sibling folders (e.g. markedit-smooth-caret/) and bundles their nested
  // node_modules, loading a second CodeMirror instance.
  optimizeDeps: {
    entries: ['index.html']
  },
  server: {
    port: 1420,
    strictPort: true
  },
  build: {
    target: 'esnext'
  }
});
