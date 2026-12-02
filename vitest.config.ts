import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/shared/src/tests/**/*.test.ts',
      'apps/server/src/tests/**/*.test.ts',
      'apps/web/src/tests/**/*.test.ts',
    ],
  },
});
