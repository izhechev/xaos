import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => ({
  base: './',
  // `npm run build:single` packs everything into one HTML file for previews and embeds.
  plugins: mode === 'single' ? [viteSingleFile()] : [],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 900,
  },
}));
