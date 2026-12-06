import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createHistory } from './history.js'
import { operation } from './activity.js'
import {
  error, parseMarkdown, revision, serializeMarkdown, validateAgents, validateBoard, validateId, validateRecord, validateReferences, validateTask
} from './filesystem/metadata.js'
import { agentInstructions, defaultBoard, defaultTemplates, previousGuideRevisions } from './filesystem/defaults.js'

export { error, validateAgents, validateBoard, validateId, validateTask }
const MAX_BYTES = 8 * 1024 * 1024
// JSON escaping can make an archived version larger than its canonical UTF-8 file.
const byteLimit = parts => parts[0] === 'history' ? 64 * MAX_BYTES : MAX_BYTES
const json = data => JSON.stringify(data, null, 2) + '\n'
const ownershipFile = ['runtime', 'owner.json']
const identityFile = ['identity.json']
export const isBoardId = value => typeof value === 'string' && /^board-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)

// A hostname alone cannot distinguish PID namespaces or even separate machines.
async function processScope() {
  if (process.platform !== 'linux') return null
  try {
    const [boot,namespace]=await Promise.all([fs.readFile('/proc/sys/kernel/random/boot_id','utf8'),fs.stat('/proc/self/ns/pid')])
    return boot.trim()+'/'+namespace.ino
  } catch { return null }
}
const localScope=processScope()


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
      if (!stat.isFile() || stat.size > byteLimit(parts)) throw error(422, 'FILE_LIMIT', 'Workspace file exceeds the supported size.')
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
    if (Buffer.byteLength(content) > byteLimit(parts)) throw error(422, 'FILE_LIMIT', 'Workspace file exceeds the supported size.')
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

  async function optional(parts) {
    try { return await read(parts) }
    catch (issue) { if (issue.code === 'ENOENT') return null; throw issue }
  }

  const history = createHistory({
    read, optional, requireOwner,
    list: async folder => fs.readdir((await directory([folder])).target),
    ensureDirectory: folder => directory([folder], true),
    save: (parts, content, create) => replace(parts, content, { create, check:requireOwner }),
    async publish(from,to) {
      await requireOwner()
      await fs.link(await filePath(from),await filePath(to))
    },
    async remove(parts) {
      await requireOwner()
      await fs.unlink(await filePath(parts))
    }
  })

  async function persist(parts, content, {create = false, check} = {}) {
    return history.change(parts, content, async verify => {
      async function guard() {
        await requireOwner()
        if (check) await check()
        await verify()
      }
      if (content !== null) return replace(parts, content, {create, check:guard})
      await guard()
      await fs.unlink(await filePath(parts))
    })
  }

  async function seed(parts, content, audited = true) {
    // Existing files need neither an overwrite nor a temporary link.
    const dest = await filePath(parts)
    try { await fs.access(dest); return } catch (issue) { if (issue.code !== 'ENOENT') throw issue }
    try {
      if (audited) await persist(parts, content, {create:true})
      else await replace(parts, content, {create:true, check:requireOwner})
    } catch (issue) { if (issue.code !== 'EEXIST') throw issue }
  }

  async function auditPaths() {
    const paths = ['board.json','agents.json','AGENTS.md',...history.trackedFiles()]
    for (const folder of ['tasks','templates','records']) {
      let files
      try { files=await fs.readdir((await directory([folder])).target) }
      catch (issue) {
        if (['ENOENT','UNSAFE_PATH','EACCES','EPERM'].includes(issue.code)) continue
        throw issue
      }
      for (const name of files) {
        if (!name.endsWith('.md')) continue
        try { validateId(name.slice(0,-3)) } catch { continue }
        paths.push(folder+'/'+name)
      }
    }
    return paths
  }

  async function readBoardId() {
    const text = await optional(identityFile)
    if (text === null) return null
    let id
    try { id = JSON.parse(text).board_id } catch { /* Report the identity file, not its contents. */ }
    if (!isBoardId(id)) {
      throw error(422, 'INVALID_BOARD_ID', 'Invalid .kanban/identity.json.')
    }
    return id
  }

  async function assertBoardId(expected) {
    if (expected && await readBoardId() !== expected) {
      throw error(409, 'BOARD_MISMATCH', 'The selected directory no longer contains this board.')
    }
  }

  async function readBoardName() {
    return validateBoard(JSON.parse(await read(['board.json']))).name
  }

  async function init(identity = {source:'system',actor:'MKanban'}, {initialName, expectedBoardId, initialBoardId} = {}) {
    await requireOwner()
    await assertBoardId(expectedBoardId)
    if (expectedBoardId) await readBoardName()
    const existingId = await readBoardId()
    if (initialBoardId && (!isBoardId(initialBoardId) || existingId && existingId !== initialBoardId))
      throw error(409,'BOARD_MISMATCH','This location belongs to another board.')
    if (!existingId) await seed(identityFile, json({board_id:initialBoardId ?? 'board-' + randomUUID()}), false)
    await directory(['tasks'], true)
    await directory(['runtime'], true)
    const templates = await directory(['templates'], true)
    await history.start()
    await history.observe(await auditPaths(), history.head === 0)
    await history.run(operation(identity,initialName ? 'board_create' : 'workspace.init'), async () => {
      await seed(['board.json'], json(defaultBoard(initialName || path.basename(root) || 'Project')))
      await seed(['agents.json'], json({ agents: [] }))
      const guide = ['AGENTS.md']
      const existing = await optional(guide)
      if (existing === null) await seed(guide, agentInstructions)
      else if (existing !== agentInstructions && previousGuideRevisions.has(revision(existing))) {
        await persist(guide, agentInstructions, {check:async () => {
          if (await optional(guide) !== existing) throw error(409,'REVISION_CONFLICT','Workspace instructions changed during upgrade.')
        }})
      }
      await seed(['.gitignore'], 'runtime/\n*.tmp\n', false)
      if (templates.created) {
        for (const { id, metadata, body } of defaultTemplates()) {
          await seed(['templates', id + '.md'], serializeMarkdown(metadata, body))
        }
      }
    }, false)
  }

  async function getOwner() {
    try {
      const record = JSON.parse(await read(ownershipFile))
      if (record.workspace !== root || typeof record.owner !== 'string' || !Number.isSafeInteger(record.pid) || record.pid<=0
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

  async function clearDeadOwner(record) {
    if (!record || record.hostname!==os.hostname() || !record.process_scope || record.process_scope!==await localScope) return false
    try { process.kill(record.pid,0); return false }
    catch (issue) { if (issue.code!=='ESRCH') return false }
    // Only one contender may retire this specific dead owner's record. A late
    // contender rechecks the UUID under the guard, so cannot unlink a successor.
    const guard=['runtime','recover-'+revision(record.owner)+'.tmp']
    try { await replace(guard,json({pid:process.pid}),{create:true}) }
    catch (issue) { if (issue.code==='EEXIST') return false; throw issue }
    try {
      if ((await getOwner())?.owner!==record.owner) return false
      await fs.unlink(await filePath(ownershipFile))
      return true
    } finally { await fs.unlink(await filePath(guard)) }
  }

  async function acquire(kind = 'server') {
    await directory(['runtime'], true)
    const record = { workspace: root, owner: randomUUID(), pid: process.pid, hostname: os.hostname(), process_scope:await localScope, port: null, kind }
    const until = Date.now() + 15000
    while (true) {
      try {
        await replace(ownershipFile, json(record), { create: true })
        ownership = record.owner
        return
      } catch (issue) {
        if (issue.code !== 'EEXIST') throw issue
      }
      const current = await getOwner()
      if ((!current || await clearDeadOwner(current)) && Date.now() < until) continue
      // An offline MCP call holds ownership only for that call. A UI starting
      // concurrently can take over as soon as the call has committed.
      if (current?.kind === 'mcp' && kind !== 'mcp' && Date.now() < until) {
        await delay(35)
        continue
      }
      throw error(409, 'WORKSPACE_OWNED', 'The workspace already has an owner. Inspect .kanban/runtime/owner.json. After a crash, verify that the recorded process on its host has stopped before removing the ownership file.')
    }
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
      if (folder === 'records' && issue.code === 'ENOENT') return entries
      diagnostics.push({ file: folder, message: describeIssue(issue) })
      return entries
    }
    for (const name of names.sort()) {
      if (!name.endsWith('.md')) continue
      try {
        const id = validateId(name.slice(0, -3))
        const source = await read(markdownPath(folder, id))
        const { metadata, body } = parseMarkdown(source, folder === 'templates')
        if (folder === 'templates') {
          validateReferences(metadata.references)
          entries.push({ id, metadata, body })
        } else {
          if (folder === 'records') validateRecord(metadata)
          else validateTask(metadata)
          const label = folder === 'records' ? 'Record' : 'Task'
          if (metadata.id !== id) throw error(422, 'ID_MISMATCH', label + ' identifier and filename differ.')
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
    const [board, agents, tasks, templates, records] = await Promise.all([
      config('board.json', validateBoard, null),
      config('agents.json', data => validateAgents(data?.agents), []),
      documentList('tasks', diagnostics), documentList('templates', diagnostics), documentList('records', diagnostics)
    ])
    return { board, agents, tasks, templates, records, diagnostics }
  }

  async function checkRevision(parts, expected, allowAbsent) {
    if (allowAbsent && expected === null) return
    const kind = parts[0] === 'records' ? 'record' : 'task'
    if (typeof expected !== 'string' || !/^[a-f\d]{64}$/.test(expected)) {
      throw error(409, 'REVISION_REQUIRED', 'Supply the revision returned when the ' + kind + ' was read.')
    }
    let source
    try { source = await read(parts) }
    catch (issue) {
      if (issue.code === 'ENOENT') throw error(409, 'REVISION_CONFLICT', 'The ' + kind + ' was deleted since it was read.')
      throw issue
    }
    if (revision(source) !== expected) throw error(409, 'REVISION_CONFLICT', (kind === 'task' ? 'Task' : 'Record') + ' changed since it was read. Reload before updating.')
  }

  async function writeDocument(folder, document, expectedRevision) {
    const { body, revision: previous, ...metadata } = document
    if (folder === 'records') {
      validateRecord(metadata)
      await requireOwner()
      await directory(['records'], true)
    } else validateTask(metadata)
    const parts = markdownPath(folder, metadata.id)
    const source = serializeMarkdown(metadata, body)
    try {
      await persist(parts, source, { create: expectedRevision === null, check: async () => {
        await checkRevision(parts, expectedRevision, true)
      } })
    } catch (issue) {
      if (issue.code === 'EEXIST') {
        if (folder === 'records') throw error(409, 'RECORD_EXISTS', 'Record identifier already exists.')
        throw error(409, 'TASK_EXISTS', 'Task identifier already exists.')
      }
      throw issue
    }
    return { ...metadata, body, revision: revision(source) }
  }

  async function deleteDocument(folder, id, expectedRevision) {
    const parts = markdownPath(folder, id)
    await persist(parts, null, {check:() => checkRevision(parts, expectedRevision, false)})
  }

  async function writeBoard(board) {
    validateBoard(board)
    await persist(['board.json'], json(board))
    return board
  }

  async function writeAgents(agents) {
    validateAgents(agents)
    await persist(['agents.json'], json({ agents }))
    return agents
  }

  async function writeTemplate(id, { metadata, body }) {
    const parts = markdownPath('templates', id)
    await persist(parts, serializeMarkdown(metadata, body))
    return { id, metadata, body }
  }

  async function deleteTemplate(id) {
    await persist(markdownPath('templates', id), null)
  }
  async function readRuntime() {
    const record = await getOwner()
    return record?.port ? record : null
  }

  if (initialize) {
    await acquire('init')
    try { await init() } finally { await release() }
  }
  return { root, base, init, snapshot, history, auditPaths, getOwner, clearDeadOwner, readBoardId, assertBoardId, readBoardName, readGuide: async () => (await optional(['AGENTS.md'])) ?? agentInstructions, acquire, publishRuntime, release, readRuntime,
    writeTask: (task, expected) => writeDocument('tasks', task, expected),
    deleteTask: (id, expected) => deleteDocument('tasks', id, expected),
    writeRecord: (adr, expected) => writeDocument('records', adr, expected),
    deleteRecord: (id, expected) => deleteDocument('records', id, expected),
    writeBoard, writeAgents, writeTemplate, deleteTemplate }
}

export async function readRuntime(workspace) {
  return (await openStorage(workspace)).readRuntime()
}
