import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { head } from './tools/head.ts';

export default defineConfig(({ mode }) => ({
  base: './',
  // `npm run build:single` packs everything into one HTML file for previews and embeds.
  // SITE_URL=https://… npm run build, once there is an address: link previews need it.
  plugins: [head(process.env['SITE_URL']), ...(mode === 'single' ? [viteSingleFile()] : [])],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 900,
  },
}));
