import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { globalSetup:'./tests/helpers/catalog-environment.js', include: ['tests/{unit,integration}/**/*.test.js'], testTimeout: 30000, hookTimeout: 30000, maxWorkers: 3 }
})
