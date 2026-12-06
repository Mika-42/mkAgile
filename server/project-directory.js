import { randomUUID } from 'node:crypto'
import { link, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { error } from './filesystem/metadata.js'

const empty = () => ({ revision: 0, projects: [], boards: {} })
const filename = (revision) => String(revision).padStart(12, '0') + '.json'

// The newest published revision contains the directory. Earlier revisions retain catalog history.
// A no-clobber link serializes independent CLI, MCP and UI writers without leaving a stale lock.
export function projectDirectory(subdirectory) {
  async function read() {
    try {
      const dir = await subdirectory('projects')
      const files = (await readdir(dir, { withFileTypes: true }))
        .filter((f) => f.isFile() && /^\d{12}\.json$/.test(f.name))
        .map((f) => f.name)
        .sort()
      if (!files.length) return empty()
      const name = files.at(-1)
      const state = JSON.parse(await readFile(join(dir, name), 'utf8'))
      if (
        !Number.isSafeInteger(state.revision) ||
        filename(state.revision) !== name ||
        !Array.isArray(state.projects) ||
        !state.boards ||
        typeof state.boards !== 'object'
      )
        throw error(422, 'INVALID_PROJECT_DIRECTORY', 'Invalid project directory revision.')
      return state
    } catch (issue) {
      if (issue.code === 'ENOENT') return empty()
      throw issue
    }
  }

  async function history({ before, limit = 20 } = {}) {
    const end = before === undefined ? Infinity : Number(before),
      size = Number(limit)
    if (
      (before !== undefined && (!Number.isSafeInteger(end) || end < 1)) ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > 100
    )
      throw error(400, 'INVALID_HISTORY_QUERY', 'Use a positive cursor and a page size from 1 to 100.')
    const { revision } = await read()
    const newest = Math.min(end - 1, revision)
    if (newest < 1) return { entries: [], next_before: null }
    const dir = await subdirectory('projects')
    const oldest = Math.max(1, newest - size + 1)
    const entries = []
    for (let n = newest; n >= oldest; n--) {
      const row = JSON.parse(await readFile(join(dir, filename(n)), 'utf8'))
      entries.push({ revision: n, ...row.activity })
    }
    return { entries, next_before: oldest > 1 ? oldest : null }
  }

  async function change(identity, operation, apply) {
    const dir = await subdirectory('projects', true)
    while (true) {
      const state = await read()
      const { result, target, label, changes, changed = true } = await apply(state)
      if (!changed) return result
      state.revision++
      state.activity = { ...identity, operation, target, label, changes, at: new Date().toISOString() }
      const temporary = join(dir, randomUUID() + '.tmp')
      await writeFile(temporary, JSON.stringify(state) + '\n', { flag: 'wx', mode: 0o600 })
      try {
        await link(temporary, join(dir, filename(state.revision)))
        return result
      } catch (issue) {
        if (issue.code !== 'EEXIST') throw issue
      } finally {
        await unlink(temporary)
      }
    }
  }
  return { read, change, history }
}
