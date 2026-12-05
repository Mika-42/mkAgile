import {defineConfig} from '@playwright/test'
export default defineConfig({
  testDir:'tests/e2e', globalSetup:'./tests/helpers/catalog-environment.js', workers:2, timeout:40000,
  use:{ viewport:{width:1440,height:960}, launchOptions:{executablePath:process.env.MKANBAN_CHROMIUM || undefined} }
})
