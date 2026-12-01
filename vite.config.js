import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates an accurate offline precache manifest inside dist/sw.js
 * using relative './' paths so PWA offline caching works identically
 * on GitHub Pages subpaths and Capacitor local WebView.
 */
function pwaServiceWorkerManifestPlugin() {
  return {
    name: 'pwa-sw-manifest',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const files = [];
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            const rel = './' + path.relative(distDir, full).split(path.sep).join('/');
            if (rel !== './sw.js') {
              files.push(rel);
            }
          }
        }
      };
      walk(distDir);
      if (!files.includes('./')) files.unshift('./');

      const rawSw = fs.readFileSync(swPath, 'utf8');
      const updatedSw = rawSw.replace(
        '__PRECACHE_ASSETS__',
        JSON.stringify(files, null, 2)
      );
      fs.writeFileSync(swPath, updatedSw, 'utf8');
    }
  };
}

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false
  },
  plugins: [pwaServiceWorkerManifestPlugin()]
});
