import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { openStorage } from '../../server/storage.js'
import { isDate, parseMarkdown, revision, serializeMarkdown, validateId, validateTask } from '../../server/filesystem/metadata.js'

const time = '2026-11-30T12:00:00Z'
const task = {
  id: 'TASK-example', title: 'Document the workflow', type: 'documentation', status: 'todo',
  priority: 'medium', dependencies: [], tags: ['docs'], position: 1000,
  created_at: time, updated_at: time, body: '\r\n## Acceptance Criteria\r\n- [ ] Reviewed', extension: { version: 2 }
}

describe('Markdown persistence', () => {
  it('preserves exact body and nested extension metadata through YAML serialization', () => {
    const { body, ...metadata } = task
    const source = serializeMarkdown(metadata, body)
    expect(parseMarkdown(source)).toEqual({ body, metadata })
    expect(revision(source)).toMatch(/^[a-f0-9]{64}$/)
    expect(revision(source + '\n')).not.toBe(revision(source))
  })
  it('reads unquoted ISO dates, empty bodies and CRLF headers', () => {
    const { metadata, body } = parseMarkdown('---\r\nstart_date: 2026-02-01\r\n---\r\n')
    expect(metadata.start_date).toBe('2026-02-01')
    expect(body).toBe('')
  })
  it('rejects malformed, unsafe and unsupported front matter', () => {
    for (const source of ['---js\nx\n---', '---\nvalues: [\n---', '---\nx: !!js/function x\n---', '---\ntitle: x', '---\nx: &x [*x]\n---']) {
      expect(() => parseMarkdown(source)).toThrow()
    }
  })
  it('validates dates and metadata', () => {
    expect(isDate('2024-02-29')).toBe(true)
    expect(isDate('2025-02-29')).toBe(false)
    expect(() => validateTask({ ...task, due_date: '2026-01-01', start_date: '2026-01-02' })).toThrow()
    expect(() => validateTask({ ...task, priority: 'extreme' })).toThrow()
    expect(() => validateTask({ ...task, created_at: '2026-02-31T12:00:00Z' })).toThrow()
    expect(() => validateId('../escape')).toThrow()
    expect(() => validateId('NUL')).toThrow()
  })
})

describe('workspace storage', () => {
  let workspace, store
  beforeEach(async () => {
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'mkanban-storage-'))
    store = await openStorage(workspace)
    await store.acquire()
    await store.init()
  })
  afterEach(async () => {
    await store.release()
    await fs.rm(workspace, { recursive: true, force: true })
  })

  it('seeds a board and templates, preserving config and task files on repeat initialization', async () => {
    const original = await store.snapshot()
    expect(original.diagnostics).toEqual([])
    expect(original.templates.map(t => t.id)).toEqual(['bug', 'feature', 'refactoring'])
    const saved = await store.writeTask(task, null)
    await store.writeBoard({ ...original.board, name: 'Renamed' })
    await store.deleteTemplate('bug')
    await store.init()
    const result = await store.snapshot()
    expect(result.board.name).toBe('Renamed')
    expect(result.templates.map(t => t.id)).toEqual(['feature', 'refactoring'])
    expect(result.tasks).toEqual([saved])
    expect(await fs.readFile(path.join(workspace, '.kanban/.gitignore'), 'utf8')).toContain('runtime/')
  })

  it('preserves originals when an update has an old revision or collides', async () => {
    const first = await store.writeTask(task, null)
    await expect(store.writeTask({ ...task, title: 'Collision' }, null)).rejects.toMatchObject({ status: 409 })
    const next = await store.writeTask({ ...first, title: 'Revision two' }, first.revision)
    await expect(store.writeTask(first, first.revision)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
    await expect(store.deleteTask(first.id, first.revision)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
    expect((await store.snapshot()).tasks).toEqual([next])
    await store.deleteTask(next.id, next.revision)
    expect((await store.snapshot()).tasks).toEqual([])
  })

  it('reports invalid external files and ignores temporary files', async () => {
    await fs.writeFile(path.join(store.base, 'tasks', 'broken.md'), 'invalid')
    await fs.writeFile(path.join(store.base, 'tasks', 'ignore.tmp'), 'invalid')
    await fs.writeFile(path.join(store.base, 'board.json'), '{invalid')
    await store.init()
    const result = await store.snapshot()
    expect(result.board).toBeNull()
    expect(result.diagnostics.map(d => d.file).sort()).toEqual(['board.json', 'tasks/broken.md'])
    expect(await fs.readFile(path.join(store.base, 'board.json'), 'utf8')).toBe('{invalid')
  })

  it('refuses symlink traversal for reads and writes', async () => {
    // Directory junctions work on Windows without symlink creation privileges.
    const outside = path.join(workspace, 'outside')
    await fs.mkdir(outside)
    await fs.rename(path.join(store.base, 'tasks'), path.join(store.base, 'saved-tasks'))
    await fs.symlink(outside, path.join(store.base, 'tasks'), 'junction')
    expect((await store.snapshot()).diagnostics).toContainEqual(expect.objectContaining({ file: 'tasks' }))
    await expect(store.writeTask(task, null)).rejects.toMatchObject({ code: 'UNSAFE_PATH' })
    expect(await fs.readdir(outside)).toEqual([])
  })

  it('allows only one owner, publishes the bound port, and permits clean restart', async () => {
    const other = await openStorage(workspace)
    await expect(other.acquire()).rejects.toMatchObject({ code: 'WORKSPACE_OWNED' })
    await expect(other.writeTask(task, null)).rejects.toMatchObject({ code: 'NOT_OWNER' })
    await store.publishRuntime(7331)
    expect(await other.readRuntime()).toMatchObject({ pid: process.pid, port: 7331, workspace: store.root })
    await other.release()
    expect(await other.readRuntime()).not.toBeNull()
    await store.release()
    await other.acquire()
    await other.release()
  })
})
