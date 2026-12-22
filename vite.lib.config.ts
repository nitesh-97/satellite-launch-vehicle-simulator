import { defineConfig } from 'vite';

// One module, one stylesheet and the asset folders, for importing into another site.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist-lib', chunkSizeWarningLimit: 900,
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'vslv', cssFileName: 'vslv' },
  },
});
