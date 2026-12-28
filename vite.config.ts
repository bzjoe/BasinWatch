import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    build: {
      rollupOptions: {
        input: path.resolve(__dirname, 'app.vite.html'),
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      // During dev (`npm run dev`), serve the Vite source entry (app.vite.html)
      // so root index.html can stay the compiled runnable static file for GitHub Pages.
      {
        name: 'serve-vite-dev-entry',
        configureServer(server) {
          server.middlewares.use((req, _res, next) => {
            if (req.url) {
              const qIdx = req.url.indexOf('?');
              const pathname = qIdx >= 0 ? req.url.slice(0, qIdx) : req.url;
              const search = qIdx >= 0 ? req.url.slice(qIdx) : '';
              if (pathname === '/' || pathname === '/index.html') {
                req.url = `/app.vite.html${search}`;
              }
            }
            next();
          });
        },
      },
      // Rename dist/app.vite.html -> dist/index.html after production builds.
      {
        name: 'rename-dist-entry-html',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const builtEntry = path.join(distDir, 'app.vite.html');
          const distIndex = path.join(distDir, 'index.html');
          if (fs.existsSync(builtEntry)) {
            fs.renameSync(builtEntry, distIndex);
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
