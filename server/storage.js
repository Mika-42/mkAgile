import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  error, parseMarkdown, revision, serializeMarkdown, validateAgents, validateBoard, validateId, validateTask
} from './filesystem/metadata.js'
import { agentInstructions, defaultBoard, defaultTemplates } from './filesystem/defaults.js'

export { error, validateAgents, validateBoard, validateId, validateTask }
const MAX_BYTES = 8 * 1024 * 1024
const json = data => JSON.stringify(data, null, 2) + '\n'
const ownershipFile = ['runtime', 'owner.json']

function describeIssue(issue) {
  if (issue instanceof SyntaxError) return 'Invalid JSON configuration.'
  if (issue.status) return issue.message
  if (issue.code === 'ENOENT') return 'File or directory is missing.'
  return `Unable to read file (${issue.code || 'invalid contents'}).`
}

export async function openStorage(workspace, { initialize = false } = {}) {
  const root = await fs.realpath(path.resolve(workspace))
  if (!(await fs.stat(root)).isDirectory()) throw error(400, 'INVALID_WORKSPACE', 'Workspace must be a directory.')
  const base = path.join(root, '.kanban')
  let ownership = null

  async function directory(parts, create = false) {
    let target = root
    let created = false
    for (const part of ['.kanban', ...parts]) {
      target = path.join(target, part)
      created = false
      if (create) {
        try {
          await fs.mkdir(target, { mode: 0o700 })
          created = true
        } catch (issue) {
          if (issue.code !== 'EEXIST') throw issue
        }
      }
      const stat = await fs.lstat(target)
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw error(422, 'UNSAFE_PATH', 'Expected a workspace directory. Symbolic links are unsupported.')
      }
    }
    if (await fs.realpath(target) !== target) throw error(422, 'UNSAFE_PATH', 'Unexpected directory redirection.')
    return { target, created }
  }

  async function filePath(parts) {
    const { target } = await directory(parts.slice(0, -1))
    const file = path.join(target, parts.at(-1))
    const stat = await fs.lstat(file).catch(issue => {
      if (issue.code !== 'ENOENT') throw issue
    })
    if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw error(422, 'UNSAFE_PATH', 'Expected a regular workspace file.')
    return file
  }

  async function read(parts) {
    const file = await filePath(parts)
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > MAX_BYTES) throw error(422, 'FILE_LIMIT', 'Expected a regular file up to 8 MiB.')
      const bytes = await handle.readFile()
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      } catch {
        throw error(422, 'INVALID_ENCODING', 'Expected a UTF-8 file.')
      }
    } finally { await handle.close() }
  }

  // Use a hard link to publish a complete new file without clobbering an
  // existing file. An update uses an atomic rename on the same volume.
  async function replace(parts, content, { create = false, check } = {}) {
    if (Buffer.byteLength(content) > MAX_BYTES) throw error(422, 'FILE_LIMIT', 'File exceeds 8 MiB.')
    const file = await filePath(parts)
    const temporary = path.join(path.dirname(file), `.mkanban-${randomUUID()}.tmp`)
    const handle = await fs.open(temporary, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(content, 'utf8')
        await handle.sync()
      } finally { await handle.close() }
      if (check) await check()
      if (create) await fs.link(temporary, file)
      else await fs.rename(temporary, file)
    } finally { await fs.unlink(temporary).catch(issue => { if (issue.code !== 'ENOENT') throw issue }) }
  }

  async function seed(parts, content) {
    try { await replace(parts, content, { create: true }) }
    catch (issue) { if (issue.code !== 'EEXIST') throw issue }
  }

  async function init() {
    await directory(['tasks'], true)
    await directory(['runtime'], true)
    const templates = await directory(['templates'], true)
    await seed(['board.json'], json(defaultBoard(path.basename(root) || 'Project')))
    await seed(['agents.json'], json({ agents: [] }))
    await seed(['AGENTS.md'], agentInstructions)
    await seed(['.gitignore'], 'runtime/\n*.tmp\n')
    if (templates.created) {
      for (const { id, metadata, body } of defaultTemplates()) {
        await seed(['templates', id + '.md'], serializeMarkdown(metadata, body))
      }
    }
  }

  async function getOwner() {
    try {
      const record = JSON.parse(await read(ownershipFile))
      if (record.workspace !== root || typeof record.owner !== 'string' || !Number.isSafeInteger(record.pid)
        || typeof record.hostname !== 'string' || (record.port !== null && (!Number.isInteger(record.port) || record.port < 1 || record.port > 65535))) {
        throw error(503, 'INVALID_OWNERSHIP', 'Invalid workspace ownership record. Inspect .kanban/runtime/owner.json.')
      }
      return record
    } catch (issue) {
      if (issue.code === 'ENOENT') return null
      if (issue instanceof SyntaxError) throw error(503, 'INVALID_OWNERSHIP', 'Invalid workspace ownership record. Inspect .kanban/runtime/owner.json.')
      throw issue
    }
  }

  async function acquire() {
    await directory(['runtime'], true)
    const record = { workspace: root, owner: randomUUID(), pid: process.pid, hostname: os.hostname(), port: null }
    try { await replace(ownershipFile, json(record), { create: true }) }
    catch (issue) {
      if (issue.code !== 'EEXIST') throw issue
      throw error(409, 'WORKSPACE_OWNED', 'Workspace ownership already exists. Inspect .kanban/runtime/owner.json. After a crash, verify the recorded process on its host has stopped before manually removing the ownership file.')
    }
    ownership = record.owner
  }

  async function requireOwner() {
    const record = ownership && await getOwner()
    if (!record || record.owner !== ownership) throw error(503, 'NOT_OWNER', 'This process does not own the workspace.')
    return record
  }

  async function publishRuntime(port) {
    const record = await requireOwner()
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw error(400, 'INVALID_PORT', 'Invalid server port.')
    await replace(ownershipFile, json({ ...record, port }), { check: requireOwner })
  }

  async function release() {
    if (!ownership) return
    if ((await getOwner())?.owner === ownership) await fs.unlink(await filePath(ownershipFile))
    ownership = null
  }

  function markdownPath(folder, id) {
    return [folder, validateId(id) + '.md']
  }

  async function documentList(folder, diagnostics) {
    const entries = []
    let names
    try { names = await fs.readdir((await directory([folder])).target) }
    catch (issue) {
      diagnostics.push({ file: folder, message: describeIssue(issue) })
      return entries
    }
    for (const name of names.sort()) {
      if (!name.endsWith('.md')) continue
      try {
        const id = validateId(name.slice(0, -3))
        const source = await read(markdownPath(folder, id))
        const { metadata, body } = parseMarkdown(source, folder === 'templates')
        if (folder === 'templates') entries.push({ id, metadata, body })
        else {
          validateTask(metadata)
          if (metadata.id !== id) throw error(422, 'ID_MISMATCH', 'Task identifier and filename differ.')
          if ('body' in metadata || 'revision' in metadata) throw error(422, 'RESERVED_METADATA', 'body and revision are reserved transport fields.')
          entries.push({ ...metadata, body, revision: revision(source) })
        }
      } catch (issue) { diagnostics.push({ file: folder + '/' + name, message: describeIssue(issue) }) }
    }
    return entries
  }

  async function snapshot() {
    const diagnostics = []
    async function config(name, validate, fallback) {
      try { return validate(JSON.parse(await read([name]))) }
      catch (issue) {
        diagnostics.push({ file: name, message: describeIssue(issue) })
        return fallback
      }
    }
    const [board, agents, tasks, templates] = await Promise.all([
      config('board.json', validateBoard, null),
      config('agents.json', data => validateAgents(data?.agents), []),
      documentList('tasks', diagnostics), documentList('templates', diagnostics)
    ])
    return { board, agents, tasks, templates, diagnostics }
  }

  async function checkRevision(parts, expected, allowAbsent) {
    if (allowAbsent && expected === null) return
    if (typeof expected !== 'string' || !/^[a-f\d]{64}$/.test(expected)) {
      throw error(409, 'REVISION_REQUIRED', 'Supply the revision returned when the task was read.')
    }
    let source
    try { source = await read(parts) }
    catch (issue) {
      if (issue.code === 'ENOENT') throw error(409, 'REVISION_CONFLICT', 'The task was deleted since it was read.')
      throw issue
    }
    if (revision(source) !== expected) throw error(409, 'REVISION_CONFLICT', 'Task changed since it was read. Reload before updating.')
  }

  async function writeTask(task, expectedRevision) {
    const { body, revision: previous, ...metadata } = task
    validateTask(metadata)
    const parts = markdownPath('tasks', metadata.id)
    const source = serializeMarkdown(metadata, body)
    try {
      await replace(parts, source, { create: expectedRevision === null, check: async () => {
        await requireOwner()
        await checkRevision(parts, expectedRevision, true)
      } })
    } catch (issue) {
      if (issue.code === 'EEXIST') throw error(409, 'TASK_EXISTS', 'Task identifier already exists.')
      throw issue
    }
    return { ...metadata, body, revision: revision(source) }
  }

  async function deleteTask(id, expectedRevision) {
    const parts = markdownPath('tasks', id)
    await requireOwner()
    await checkRevision(parts, expectedRevision, false)
    await fs.unlink(await filePath(parts))
  }

  async function writeBoard(board) {
    validateBoard(board)
    await replace(['board.json'], json(board), { check: requireOwner })
    return board
  }

  async function writeAgents(agents) {
    validateAgents(agents)
    await replace(['agents.json'], json({ agents }), { check: requireOwner })
    return agents
  }

  async function writeTemplate(id, { metadata, body }) {
    const parts = markdownPath('templates', id)
    await replace(parts, serializeMarkdown(metadata, body), { check: requireOwner })
    return { id, metadata, body }
  }

  async function deleteTemplate(id) {
    await requireOwner()
    await fs.unlink(await filePath(markdownPath('templates', id)))
  }
  async function readRuntime() {
    const record = await getOwner()
    return record?.port ? record : null
  }

  if (initialize) await init()
  return { root, base, init, snapshot, readGuide: () => read(["AGENTS.md"]), acquire, publishRuntime, release, readRuntime, writeTask, deleteTask, writeBoard, writeAgents, writeTemplate, deleteTemplate }
}

export async function readRuntime(workspace) {
  return (await openStorage(workspace)).readRuntime()
}
