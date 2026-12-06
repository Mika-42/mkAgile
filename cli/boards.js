import { boardName } from '../server/catalog.js'
import { openStorage } from '../server/storage.js'
import { error } from '../server/filesystem/metadata.js'
import { withMcpWorkspace } from './mcp-workspace.js'

export async function createManagedBoard(catalog, name, identity) {
  const initialName = boardName(name)
  // Reuse a matching project board too, including one registered after a move.
  try {
    return await catalog.lookup(initialName)
  } catch (issue) {
    if (issue.code !== 'BOARD_NOT_FOUND') throw issue
  }
  const root = await catalog.managedRoot(initialName)
  const expectedBoardId = await (await openStorage(root)).readBoardId()
  if (expectedBoardId) {
    try {
      return await catalog.lookup(expectedBoardId, true)
    } catch (issue) {
      if (issue.code !== 'BOARD_NOT_FOUND') throw issue
    }
  }
  return withMcpWorkspace(root, identity, (project) => project.board, {
    catalog,
    initialName,
    expectedBoardId
  })
}

export async function createProjectBoard(catalog, name, projectId, identity) {
  const allocation = await catalog.reserveBoard(name,projectId,identity)
  if (allocation.existing) return allocation.existing
  const root = await catalog.managedRoot(allocation.name,allocation.board_id)
  return withMcpWorkspace(root,identity,p => p.board,{
    catalog,initialName:allocation.name,initialBoardId:allocation.board_id
  })
}

export async function renameBoard(catalog, id, name, identity) {
  const label = boardName(name)
  const target = await catalog.lookup(id,true)
  const storage = await openStorage(target.workspace)
  return withMcpWorkspace(target.workspace,identity,async p => {
    await p.updateBoard({name:label})
    return catalog.remember(storage)
  },{catalog,expectedBoardId:id})
}

export async function registerBoard(catalog, directory, identity) {
  const storage = await openStorage(directory)
  try {
    await storage.readBoardName()
  } catch (issue) {
    if (issue.code === 'ENOENT')
      throw error(
        404,
        'BOARD_NOT_INITIALIZED',
        'Register a project that already contains .kanban/board.json.'
      )
    throw issue
  }
  return withMcpWorkspace(storage.root, identity, (project) => project.board, { catalog })
}
