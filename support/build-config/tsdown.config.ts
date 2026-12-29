import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/coverage-setup.ts'],
  outDir: 'dist',
  format: ['esm'],
  platform: 'node',
  dts: true,
  sourcemap: true,
  clean: true,
  fixedExtension: false,
  deps: { neverBundle: true },
});
