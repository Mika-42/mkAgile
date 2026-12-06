import http from 'node:http'
import {createBoardPool} from './library-web.js'
import {createApp} from './app.js'
import {watchWorkspace,watchSharedStandards} from './events.js'
import {openStorage} from './storage.js'
import {createService} from './service.js'
import {createCatalog} from './catalog.js'
import {createMcpEndpoint} from './mcp-http.js'

export async function startServer(workspace = process.cwd(), {port = 7331, identity, expectedBoardId, catalog = createCatalog(), boardPool} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer between 0 and 65535.')
  const storage = workspace === null ? null : await openStorage(workspace)
  if (storage) {
    await storage.assertBoardId(expectedBoardId)
    await storage.acquire()
  }
  const pool = boardPool ?? createBoardPool(catalog,board => startServer(board.workspace,{
    port:0,catalog,expectedBoardId:board.board_id,boardPool:pool
  }))
  let events, service, mcp, stopSharedWatch
  let server
  let closing
  async function shutdown() {
    // Begin refusing new requests before draining the SSE streams. Hold
    // ownership until every in-flight mutation has returned.
    const drained = server?.listening ? new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())) : Promise.resolve()
    if (!boardPool) await pool.close()
    await mcp?.close()
    await stopSharedWatch?.()
    await events?.close()
    server?.closeIdleConnections()
    await drained
    await service?.drain()
    await storage?.release()
  }
  const close = () => closing ??= shutdown()
  try {
    if (storage) {
      await storage.init(identity,{expectedBoardId})
      const board = await catalog.remember(storage)
      service = createService(storage, {catalog,online:true,onActivity(dataChanged) {
        events?.invalidate('history.updated')
        if (dataChanged) events?.invalidate('workspace.updated')
      }})
      await service.state()
      events = await watchWorkspace(storage.root, files => service.observe(files))
      stopSharedWatch=await watchSharedStandards(catalog,board.board_id,events.invalidate)
      await service.observe()
      mcp = createMcpEndpoint({workspace:storage.root, expectedBoardId:board.board_id, local:{storage, service}, catalog})
    }
    const app = createApp({storage, service, events, mcp, catalog, pool})
    server = http.createServer(app)
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const boundPort = server.address().port
    await storage?.publishRuntime(boundPort)
    return {port: boundPort, storage, service, app, close}
  } catch (error) {
    await close()
    if (error.code === 'EADDRINUSE') {
      throw Object.assign(new Error('Port ' + port + ' is already in use. Choose another port with --port.'), {code: error.code})
    }
    throw error
  }
}
