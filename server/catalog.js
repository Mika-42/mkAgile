import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { error } from './filesystem/metadata.js'
import { isBoardId, openStorage } from './storage.js'

const digest = (value) => createHash('sha256').update(value).digest('hex')
export const normalizeBoardName = (value) => value.trim().normalize('NFKC').toLowerCase()

export function boardName(value) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > 150 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw error(422, 'INVALID_BOARD_NAME', 'Choose a printable board name of 1 to 150 characters.')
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
    return { ...entry, available: true }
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

  async function list(query = '', onlyId) {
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
    const term = normalizeBoardName(query)
    return records
      .filter(
        (b) =>
          (b.available || !liveIds.has(b.board_id)) &&
          (!term || normalizeBoardName(b.name).includes(term) || b.board_id.includes(term))
      )
      .sort((a, b) => a.name.localeCompare(b.name) || a.workspace.localeCompare(b.workspace))
  }

  async function lookup(reference, byId = false) {
    if (typeof reference !== 'string' || !reference.trim())
      throw error(400, 'INVALID_BOARD_NAME', 'Supply a board name or ID.')
    const key = normalizeBoardName(reference)
    if (byId && !isBoardId(key))
      throw error(400, 'INVALID_BOARD_ID', 'Pass the board_id returned by board_list or board_create.')
    const candidates = await list('', byId ? key : undefined)
    let matches = candidates.filter((b) => b.board_id === key)
    if (!matches.length && !byId) matches = candidates.filter((b) => normalizeBoardName(b.name) === key)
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

  async function managedRoot(name) {
    const key = digest(normalizeBoardName(boardName(name)))
    const parent = await subdirectory('boards', true)
    const root = join(parent, key)
    await mkdir(root, { recursive: true, mode: 0o700 })
    if ((await realpath(root)) !== root) {
      throw error(422, 'UNSAFE_PATH', 'Unexpected managed board directory redirection.')
    }
    return root
  }

  return { remember, list, lookup, managedRoot }
}
