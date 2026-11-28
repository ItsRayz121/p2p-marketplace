import { defineConfig } from 'vitest/config'

// Running Vitest from the repo root (an editor's test explorer, or `npx vitest` here) would otherwise
// use no config at all: no `@/` alias, no jsdom, no test env vars, the 5s default timeout. Point it at
// each package's own config instead.
//
// The backend's full suite (backend/vitest.config.ts) needs a real Postgres + Redis, so it is left out
// here. Run it with `npm test` inside backend/ against a local stack, or let Backend CI run it.
export default defineConfig({
  test: {
    projects: ['frontend/vitest.config.ts', 'backend/vitest.unit.config.ts'],
  },
})
