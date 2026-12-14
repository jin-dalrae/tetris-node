import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        side: resolve(__dirname, 'side.html'),
        wall: resolve(__dirname, 'wall.html'),
        live: resolve(__dirname, 'live.html'),
        tune: resolve(__dirname, 'tune.html'),
        story: resolve(__dirname, 'story.html'),
      },
    },
  },
});
