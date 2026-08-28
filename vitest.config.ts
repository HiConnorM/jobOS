import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const pkg = (name: string) => resolve(root, `packages/${name}/src/index.ts`);

export default defineConfig({
  resolve: {
    // Resolve workspace packages to source so tests never run against a stale
    // dist build, and no build step is needed before `pnpm test`.
    alias: {
      // More specific subpath first — alias matching is by prefix, in order.
      '@jobos/shared/node': resolve(root, 'packages/shared/src/node.ts'),
      '@jobos/shared': pkg('shared'),
      '@jobos/matching': pkg('matching'),
      '@jobos/database': pkg('database'),
      '@jobos/job-sources': pkg('job-sources'),
      '@jobos/resume': pkg('resume'),
      '@jobos/application-assistant': pkg('application-assistant'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: [
      'packages/**/*.test.ts',
      'tests/**/*.test.ts',
      // Main-process services are testable in isolation; `electron` itself is
      // stubbed per-test since it only exists inside a running app.
      'apps/desktop/electron/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**'],
    testTimeout: 20_000,
    pool: 'threads',
  },
});
