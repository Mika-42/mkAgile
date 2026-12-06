import { setTimeout as delay } from 'node:timers/promises'
import { openStorage } from '../server/storage.js'
import { createService } from '../server/service.js'
import { workspaceClient } from './client.js'
import { createCatalog } from '../server/catalog.js'

// A GUI owner and a short-lived embedded owner use the same exclusive file.
// Only discovery is retried. Once dispatched, an operation is never replayed.
export async function withMcpWorkspace(root, identity, run, {catalog = createCatalog(), expectedBoardId, initialName, initialBoardId} = {}) {
  const storage = await openStorage(root)
  await storage.assertBoardId(expectedBoardId)
  const deadline = Date.now() + 15000
  while (true) {
    const owner = await storage.getOwner()
    if (owner && (await storage.clearDeadOwner(owner))) continue
    if (owner?.port) {
      const remote = await workspaceClient(root, identity, expectedBoardId)
      if (await remote.online()) {
        try {
          await storage.assertBoardId(expectedBoardId)
          await storage.assertBoardId(initialBoardId)
          const board = await catalog.remember(storage)
          return await run({
            board,
            updateBoard:fields => remote.write('board','PATCH',fields),
            state: remote.state,
            guide: storage.readGuide,
            callTool: (name, args) => remote.write('mcp/' + name, 'POST', {...args, board_id:board.board_id})
          })
        } catch (issue) {
          if (issue.code === 'UNKNOWN_TOOL' || (issue.code === 'NOT_FOUND' && issue.message === 'Unknown API endpoint.')) {
            throw Object.assign(
              new Error('Restart the older MKanban UI process once to enable the updated MCP protocol.'),
              { code: 'COORDINATOR_UPGRADE_REQUIRED', status: 409 }
            )
          }
          if (!issue.beforeDispatch) throw issue
        }
      }
    } else if (!owner) {
      let acquired = false
      try {
        await storage.acquire('mcp')
        acquired = true
      } catch (issue) {
        if (issue.code !== 'WORKSPACE_OWNED') throw issue
      }
      if (acquired) {
        try {
          await storage.init(identity, {expectedBoardId, initialName, initialBoardId})
          const board = await catalog.remember(storage)
          const service = createService(storage,{catalog})
          return await run({
            board,
            updateBoard:fields => service.mutate('board','update',null,fields,identity),
            state: service.state,
            guide: storage.readGuide,
            callTool: (name, args) => service.callTool(name, {...args, board_id:board.board_id}, identity)
          })
        } finally {
          await storage.release()
        }
      }
    }
    if (Date.now() >= deadline) {
      throw Object.assign(
        new Error(
          'Cannot reach the current workspace owner. Check .kanban/runtime/owner.json and its host/process before recovering a stale lock.'
        ),
        { code: 'WORKSPACE_BUSY', status: 409 }
      )
    }
    await delay(25 + Math.random() * 40)
  }
}
