import { defineConfig } from 'vite';

// Relative base, so the build can be hosted from any folder of a website.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 900 } });
