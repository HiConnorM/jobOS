import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const pkg = (name: string) => resolve(__dirname, `../../packages/${name}/src/index.ts`);

/**
 * Workspace packages are aliased to source rather than built dist output. This
 * keeps `pnpm dev` free of a pre-build step and makes it impossible to run the
 * app against a stale build of a package you just edited.
 */
const workspaceAliases = {
  // The stylesheet subpath must come first: alias matching is by prefix and in
  // declaration order, so a bare '@jobos/ui' entry would otherwise rewrite
  // '@jobos/ui/styles.css' into 'packages/ui/src/index.ts/styles.css'.
  '@jobos/ui/styles.css': resolve(__dirname, '../../packages/ui/src/styles.css'),
  '@jobos/shared/node': resolve(__dirname, '../../packages/shared/src/node.ts'),
  '@jobos/shared': pkg('shared'),
  '@jobos/database': pkg('database'),
  '@jobos/matching': pkg('matching'),
  '@jobos/job-sources': pkg('job-sources'),
  '@jobos/resume': pkg('resume'),
  '@jobos/application-assistant': pkg('application-assistant'),
  '@jobos/ui': pkg('ui'),
};

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: Object.keys(workspaceAliases) })],
    resolve: { alias: workspaceAliases },
    build: {
      outDir: 'dist-electron/main',
      rollupOptions: {
        input: resolve(__dirname, 'electron/main/index.ts'),
        // better-sqlite3 is a native addon and must stay a runtime require.
        external: ['better-sqlite3', 'electron'],
        // .cjs so Electron loads the main bundle as CommonJS despite the
        // package's "type": "module" — otherwise Node treats a .js entry as
        // ESM and the CJS output fails on its first `require`.
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@jobos/shared'] })],
    resolve: { alias: workspaceAliases },
    build: {
      outDir: 'dist-electron/preload',
      rollupOptions: {
        input: resolve(__dirname, 'electron/preload/index.ts'),
        external: ['electron'],
        // .cjs so Electron loads the preload as CommonJS regardless of the
        // package "type": "module" setting.
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'renderer'),
    plugins: [react()],
    resolve: { alias: workspaceAliases },
    build: {
      outDir: 'dist-electron/renderer',
      emptyOutDir: true,
      rollupOptions: { input: resolve(__dirname, 'renderer/index.html') },
    },
  },
});
