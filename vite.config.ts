import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: { port: 3000 },
  build: { target: 'es2022', chunkSizeWarningLimit: 800 }, // three.js is ~700 kB
  test: { include: ['src/**/*.test.ts'] },
});
