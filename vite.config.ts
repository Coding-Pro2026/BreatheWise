import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

// BreatheWise is a static single-page app: `npm run build` outputs dist/, which any static
// host (Netlify, Vercel, GitHub Pages, S3...) can serve. See netlify.toml and public/_headers.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // The entry chunk (React, Motion, Zod data validation) is ~160 KB gzipped; heavy parts
    // (charts, Gemini SDK, each view) are already split out and loaded on demand.
    chunkSizeWarningLimit: 600,
  },
  server: {
    port: 3000,
    // HMR can be disabled (e.g. in hosted editors) by setting DISABLE_HMR=true
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
  preview: {
    port: 3000,
  },
});
