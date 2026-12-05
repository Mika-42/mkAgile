import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Each test run, including subprocess clients, gets a private user catalog.
export default async function setup() {
  const previous = process.env.MKANBAN_HOME
  const directory = await mkdtemp(join(tmpdir(), 'mkanban-test-catalog-'))
  process.env.MKANBAN_HOME = directory
  return async () => {
    if (previous === undefined) delete process.env.MKANBAN_HOME
    else process.env.MKANBAN_HOME = previous
    await rm(directory, { recursive: true, force: true })
  }
}
