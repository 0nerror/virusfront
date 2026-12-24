import { defineConfig } from 'vite';

export default defineConfig({
  // Relative, so the build runs from any folder, including a GitHub Pages project path.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
