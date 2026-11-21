import { defineConfig } from 'vitest/config'
import path from 'node:path'

// UI/component tests only. The existing node:test files in tests/*.test.mts keep running via `npm test`.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    environment: 'jsdom',
    include: ['tests/ui/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/ui/setup.ts'],
    globals: true,
    // jsdom suites are CPU heavy. With the 5s default and every core busy, individual tests that pass
    // alone (portfolio panel, guest tracker's key derivation, ...) intermittently timed out in full
    // runs, each time a different one. A realistic ceiling plus one spare core removes that without
    // hiding genuine hangs (a real hang still fails at 20s).
    testTimeout: 20_000,
    hookTimeout: 30_000,
    maxWorkers: 3,
  },
})
