import { defineConfig } from 'vitest/config';
// fileParallelism:false -> los tests de integración comparten una misma base y la truncan.
export default defineConfig({ test: { include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'], fileParallelism: false } });
