import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// One project, one build per Forge resource: `vite build --mode board` -> build/board, etc.
const ENTRIES = ['board', 'fault-panel', 'setup'] as const;

export default defineConfig(({ mode }) => {
  const entry = (ENTRIES as readonly string[]).includes(mode) ? mode : 'board';
  return {
    root: resolve(__dirname, 'src', entry),
    base: './', // Forge serves resources from a sub-path, so assets must be relative
    plugins: [react()],
    build: {
      outDir: resolve(__dirname, 'build', entry),
      emptyOutDir: true,
    },
  };
});
