import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative, so the build runs from any folder, including a GitHub Pages project path.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
  plugins: [{
    // The published game carries its license and the notices its libraries require.
    name: 'license-files',
    apply: 'build',
    generateBundle() {
      for (const f of ['LICENSE.txt', 'THIRD-PARTY.txt']) this.emitFile({ type: 'asset', fileName: f, source: readFileSync(new URL(f, import.meta.url), 'utf8') });
    },
  }],
});
