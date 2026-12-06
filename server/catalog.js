import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { error } from './filesystem/metadata.js'
import { recordIdPattern } from '../shared/records.js'
import { projectAlm } from './alm-catalog.js'
import { projectDirectory } from './project-directory.js'
import { isBoardId, openStorage } from './storage.js'

const digest = (value) => createHash('sha256').update(value).digest('hex')
export const normalizeBoardName = (value) => value.trim().normalize('NFKC').toLowerCase()

export function boardName(value, kind = 'board') {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > 150 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw error(
      422,
      kind === 'project' ? 'INVALID_PROJECT_NAME' : 'INVALID_BOARD_NAME',
      'Choose a printable ' + kind + ' name of 1 to 150 characters.'
    )
  }
  return value.trim()
}

export function createCatalog(directory) {
  const data =
    process.env.XDG_DATA_HOME ||
    (process.platform === 'win32' && process.env.LOCALAPPDATA) ||
    join(homedir(), '.local', 'share')
  const home = directory ?? (process.env.MKANBAN_HOME || join(data, 'mkanban'))
  if (!isAbsolute(home)) throw error(400, 'INVALID_CATALOG_HOME', 'Use an absolute MKANBAN_HOME directory.')
  async function subdirectory(name, create = false) {
    if (create) await mkdir(home, { recursive: true, mode: 0o700 })
    const target = join(await realpath(home), name)
    if (create) await mkdir(target, { recursive: true, mode: 0o700 })
    if ((await realpath(target)) !== target)
      throw error(422, 'UNSAFE_PATH', 'Unexpected catalog directory redirection.')
    return target
  }

  const directoryState = projectDirectory(subdirectory)
  const catalogId = digest(home)

  // Independent processes publish one complete pointer per canonical location.
  // Registering two boards concurrently never rewrites a shared index.
  async function remember(storage) {
    const board_id = await storage.readBoardId()
    if (!board_id)
      throw error(
        409,
        'COORDINATOR_UPGRADE_REQUIRED',
        'Restart the older board server once to register its identity.'
      )
    const name = await storage.readBoardName().catch(() => basename(storage.root))
    const entry = { board_id, name, workspace: storage.root }
    const entries = await subdirectory('catalog', true)
    const path = join(entries, board_id + '.' + digest(storage.root) + '.json')
    const content = JSON.stringify(entry) + '\n'
    let previous
    try {
      previous = await readFile(path, 'utf8')
    } catch (issue) {
      if (issue.code !== 'ENOENT') throw issue
    }
    if (previous !== content) {
      const temporary = join(entries, randomUUID() + '.tmp')
      await writeFile(temporary, content, { flag: 'wx', mode: 0o600 })
      try {
        await rename(temporary, path)
      } finally {
        await unlink(temporary).catch((issue) => {
          if (issue.code !== 'ENOENT') throw issue
        })
      }
    }
    return placement(await directoryState.read(), { ...entry, available: true })
  }

  async function inspect(entries, file) {
    const entry = JSON.parse(await readFile(join(entries, file), 'utf8'))
    if (
      !entry ||
      typeof entry.workspace !== 'string' ||
      !isAbsolute(entry.workspace) ||
      !isBoardId(entry.board_id) ||
      entry.board_id + '.' + digest(entry.workspace) + '.json' !== file ||
      typeof entry.name !== 'string'
    ) {
      throw error(422, 'INVALID_CATALOG_ENTRY', 'Invalid MKanban catalog entry ' + file)
    }
    try {
      const storage = await openStorage(entry.workspace)
      if (storage.root === entry.workspace && (await storage.readBoardId()) === entry.board_id) {
        return { ...entry, name: await storage.readBoardName(), available: true }
      }
    } catch (issue) {
      if (
        !(issue instanceof SyntaxError) &&
        ![
          'ENOENT',
          'ENOTDIR',
          'EACCES',
          'EPERM',
          'UNSAFE_PATH',
          'INVALID_METADATA',
          'INVALID_ENCODING',
          'FILE_LIMIT',
          'INVALID_BOARD_ID',
          'INVALID_WORKSPACE'
        ].includes(issue.code)
      )
        throw issue
    }
    return { ...entry, available: false }
  }

  async function registered(onlyId) {
    let entries, files
    try {
      entries = await subdirectory('catalog')
      files = await readdir(entries, { withFileTypes: true })
    } catch (issue) {
      if (issue.code === 'ENOENT') return []
      throw issue
    }
    const records = await Promise.all(
      files
        .filter((f) => f.isFile() && f.name.endsWith('.json') && (!onlyId || f.name.startsWith(onlyId + '.')))
        .map((f) => inspect(entries, f.name))
    )
    const liveIds = new Set(records.filter((b) => b.available).map((b) => b.board_id))
    return records
      .filter((b) => b.available || !liveIds.has(b.board_id))
      .sort((a, b) => a.name.localeCompare(b.name) || a.workspace.localeCompare(b.workspace))
  }

  function placement(state, board) {
    const row = state.boards[board.board_id]
    return { ...board, project_id: row?.project_id ?? null, archived: row?.archived ?? false }
  }

  async function library() {
    const [state, entries] = await Promise.all([directoryState.read(), registered()])
    return {
      catalog_id: catalogId,
      projects: state.projects,
      boards: entries.map((b) => placement(state, b)),
      revision: state.revision
    }
  }

  async function list(query = '', onlyId, projectId) {
    const [entries, state] = await Promise.all([registered(onlyId), directoryState.read()])
    const term = normalizeBoardName(query)
    return entries
      .map((b) => placement(state, b))
      .filter(
        (b) =>
          !b.archived &&
          (projectId === undefined || b.project_id === projectId) &&
          (!term || normalizeBoardName(b.name).includes(term) || b.board_id.includes(term))
      )
  }

  async function lookup(reference, byId = false, projectId) {
    if (typeof reference !== 'string' || !reference.trim())
      throw error(400, 'INVALID_BOARD_NAME', 'Supply a board name or ID.')
    const key = normalizeBoardName(reference)
    if (byId && !isBoardId(key))
      throw error(400, 'INVALID_BOARD_ID', 'Pass the board_id returned by board_list or board_create.')
    const candidates = await list('', byId ? key : undefined, projectId)
    let matches = candidates.filter((b) => b.board_id === key)
    if (!matches.length && !byId) matches = candidates.filter((b) => normalizeBoardName(b.name) === key)
    if (!matches.length && byId && (await directoryState.read()).boards[key]?.archived)
      throw error(409, 'BOARD_ARCHIVED', 'Restore this board in Projects before opening it from the catalog.')
    if (!matches.length)
      throw error(404, 'BOARD_NOT_FOUND', 'No registered board matches. Use board_list or board_create.')
    const ids = new Set(matches.map((board) => board.board_id))
    const locations = candidates.filter((board) => ids.has(board.board_id))
    const available = locations.filter((board) => board.available)
    if (ids.size > 1 || available.length > 1) {
      throw error(
        409,
        'BOARD_AMBIGUOUS',
        'Multiple boards match. Use a unique board_id or pin the intended project with --workspace.',
        { boards: locations }
      )
    }
    if (!available.length)
      throw error(
        409,
        'BOARD_UNAVAILABLE',
        'Board files are unavailable. Register the project again if it moved.',
        { boards: locations }
      )
    return available[0]
  }

  function requireProject(state, projectId) {
    const project = state.projects.find((p) => p.project_id === projectId)
    if (!project) throw error(404, 'PROJECT_NOT_FOUND', 'This project no longer exists.')
    return project
  }

  async function editProject(action, id, name, identity) {
    return directoryState.change(identity, 'project.' + action, (state) => {
      const project =
        action === 'create' ? { project_id: 'project-' + randomUUID() } : requireProject(state, id)
      const before = project.name ?? null
      const changes = {}
      if (action === 'delete') {
        state.projects = state.projects.filter((p) => p !== project)
        for (const p of state.projects) if (p.dependencies?.includes(id)) {
          changes[p.project_id] = {before:p.dependencies,after:p.dependencies.filter(dep => dep !== id)}
          p.dependencies = changes[p.project_id].after
        }
        const released = []
        for (const [boardId, board] of Object.entries(state.boards)) {
          if (board.project_id === id) {
            board.project_id = null
            released.push(boardId)
          }
        }
        if (released.length) changes.boards = { before: released, after: [] }
      } else {
        const label = boardName(name, 'project')
        if (
          state.projects.some(
            (p) => p !== project && normalizeBoardName(p.name) === normalizeBoardName(label)
          )
        )
          throw error(409, 'PROJECT_NAME_IN_USE', 'A project already uses this name.')
        project.name = label
        if (action === 'create') state.projects.push(project)
      }
      changes.name = { before, after: action === 'delete' ? null : project.name }
      return {
        target: project.project_id,
        label: project.name,
        changes,
        result: project,
        changed: action !== 'update' || project.name !== before
      }
    })
  }

  async function arrangeBoard(id, fields, identity) {
    if (!isBoardId(id)) throw error(400, 'INVALID_BOARD_ID', 'Use a registered board ID.')
    if (
      !fields ||
      typeof fields !== 'object' ||
      !Object.keys(fields).length ||
      Object.keys(fields).some((key) => !['project_id', 'archived'].includes(key))
    )
      throw error(422, 'INVALID_BOARD_FIELDS', 'Supply a project_id or archived flag.')
    return directoryState.change(identity, 'board.organize', async (state) => {
      const [board] = await registered(id)
      if (!board) throw error(404, 'BOARD_NOT_FOUND', 'This board is no longer registered.')
      const previous = state.boards[id] ?? { project_id: null, archived: false }
      if (fields.project_id !== undefined && fields.project_id !== null)
        requireProject(state, fields.project_id)
      if (fields.archived !== undefined && typeof fields.archived !== 'boolean')
        throw error(422, 'INVALID_ARCHIVE', 'Use true or false for archived.')
      const next = { ...previous, ...fields }
      state.boards[id] = next
      const changes = {}
      for (const key of Object.keys(fields))
        if ((previous[key] ?? (key === 'archived' ? false : null)) !== next[key])
          changes[key] = { before: previous[key] ?? (key === 'archived' ? false : null), after: next[key] }
      return {
        target: id,
        label: board.name,
        changes,
        result: { board_id: id, project_id: next.project_id, archived: next.archived ?? false },
        changed: next.project_id !== previous.project_id || !!next.archived !== !!previous.archived
      }
    })
  }

  // Reserve the identity and membership together before initializing a new Markdown workspace.
  // Concurrent or retried creates in a project converge on the same board.
  async function reserveBoard(name, projectId, identity) {
    const label = boardName(name),
      key = normalizeBoardName(label)
    return directoryState.change(identity, 'board.create', async (state) => {
      if (projectId !== null) requireProject(state, projectId)
      const entries = (await registered()).map((b) => placement(state, b))
      const matches = entries.filter(
        (b) => !b.archived && b.project_id === projectId && normalizeBoardName(b.name) === key
      )
      if (matches.length > 1)
        throw error(409, 'BOARD_AMBIGUOUS', 'More than one board has this name in the project.', {
          boards: matches
        })
      if (matches.length) {
        if (!matches[0].available)
          throw error(409, 'BOARD_UNAVAILABLE', 'This board is unavailable at its registered location.')
        return { result: { existing: matches[0] }, changed: false }
      }
      const known = new Set(entries.map((b) => b.board_id))
      for (const [id, row] of Object.entries(state.boards)) {
        if (
          !known.has(id) &&
          !row.archived &&
          row.project_id === projectId &&
          row.initial_name &&
          normalizeBoardName(row.initial_name) === key
        )
          return { result: { board_id: id, name: row.initial_name }, changed: false }
      }
      const id = 'board-' + randomUUID()
      state.boards[id] = { project_id: projectId, initial_name: label }
      return {
        target: id,
        label,
        changes: { name: { before: null, after: label }, project_id: { before: null, after: projectId } },
        result: { board_id: id, name: label }
      }
    })
  }

  async function managedRoot(name, allocatedId) {
    if (allocatedId && !isBoardId(allocatedId))
      throw error(400, 'INVALID_BOARD_ID', 'Invalid managed board ID.')
    const key = allocatedId ?? digest(normalizeBoardName(boardName(name)))
    const parent = await subdirectory('boards', true)
    const root = join(parent, key)
    await mkdir(root, { recursive: true, mode: 0o700 })
    if ((await realpath(root)) !== root) {
      throw error(422, 'UNSAFE_PATH', 'Unexpected managed board directory redirection.')
    }
    return root
  }

  return {
    id: catalogId,
    ...projectAlm(directoryState, {lookup, library}),
    async almWatchPaths(boardId) {
      const directory = await subdirectory('projects', true)
      const pointers = (await directoryState.read()).standards ?? []
      const files = []
      if (pointers.length) {
        const boards = await list()
        for (const pointer of pointers) {
          const sources = boards.filter(board => board.board_id === pointer.board_id && board.available)
          if (pointer.board_id !== boardId && sources.length === 1 && recordIdPattern.test(pointer.record_id))
            files.push(join(sources[0].workspace, '.kanban', 'records', pointer.record_id + '.md'))
        }
      }
      return {directory, files}
    },
    remember,
    list,
    lookup,
    managedRoot,
    library,
    history: directoryState.history,
    editProject,
    arrangeBoard,
    reserveBoard
  }
}
