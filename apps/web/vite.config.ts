import react from '@vitejs/plugin-react-swc';
import { defineConfig } from 'vite';
import { gzipBuildFiles, vendorChunk } from './build-output.js';

// The API the dev server forwards `/api` (REST and the live WebSocket) to. The e2e run points it
// at the throwaway API it starts; `pnpm dev` uses the default.
const apiTarget = process.env.RR_API_URL ?? 'http://localhost:3000';

// The build's name the error registry records with every report from the browser (RR_BUILD, set
// at build time: a version, a commit); `dev` when not set.
const build = process.env.RR_BUILD ?? 'dev';

export default defineConfig({
  plugins: [react(), gzipBuildFiles()],
  css: { transformer: 'postcss' },
  build: {
    cssMinify: 'esbuild',
    // Fonts stay files, however small: the Content-Security-Policy refuses one written into a style
    // sheet (nginx.conf, font-src 'self'). Everything else keeps Vite's own limit.
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
    // Screens and big parts load on first use (src/components/lazyPart.ts); the shared libraries
    // go in a long-cached file of their own (build-output.ts).
    rollupOptions: { output: { manualChunks: vendorChunk } },
  },
  define: { __RR_BUILD__: JSON.stringify(build) },
  server: {
    port: 5173,
    proxy: {
      // `ws: true` carries the `/api/v1/live` upgrade. The Origin header is left as the browser
      // sent it (no changeOrigin): the API checks it on cookie-authenticated sockets.
      '/api': { target: apiTarget, ws: true },
    },
  },
});
