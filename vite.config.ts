import { defineConfig } from 'vite';

// Relative base, so the build can be hosted from any folder of the portfolio.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 900 } });
