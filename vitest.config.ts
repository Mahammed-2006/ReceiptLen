import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
  },
  resolve: {
    alias: {
      '@/lib': path.resolve(__dirname, './src/lib'),
      '@/fixtures': path.resolve(__dirname, './fixtures'),
      '@': path.resolve(__dirname, './src'),
    },
  },
});
