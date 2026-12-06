import http from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { workspaceClient } from '../cli/client.js'
import { createProjectBoard, renameBoard } from '../cli/boards.js'
import { error } from './filesystem/metadata.js'

export function registerLibrary(app, catalog, identity) {
  app.get('/api/library', async (_req, res) => res.json(await catalog.library()))
  app.post('/api/library/credential', async (req,res) => res.json(await catalog.rotateCatalogCredential(identity(req))))
  app.get('/api/library/portfolio', async (_req,res) => res.json(await catalog.portfolio()))
  app.patch('/api/library/projects/:id/configuration', async (req,res) => res.json(await catalog.configureProject(req.params.id,req.body,identity(req))))
  app.get('/api/library/history', async (req, res) => res.json(await catalog.history(req.query)))
  app.post('/api/library/projects', async (req, res) =>
    res.status(201).json(await catalog.editProject('create', null, req.body?.name, identity(req)))
  )
  app.patch('/api/library/projects/:id', async (req, res) =>
    res.json(await catalog.editProject('update', req.params.id, req.body?.name, identity(req)))
  )
  app.delete('/api/library/projects/:id', async (req, res) => {
    await catalog.editProject('delete', req.params.id, null, identity(req))
    res.status(204).end()
  })
  app.post('/api/library/boards', async (req, res) =>
    res
      .status(201)
      .json(await createProjectBoard(catalog, req.body?.name, req.body?.project_id ?? null, identity(req)))
  )
  app.patch('/api/library/boards/:id', async (req, res) => {
    if (Object.hasOwn(req.body ?? {}, 'name')) {
      if (Object.keys(req.body).length !== 1)
        throw error(422, 'INVALID_BOARD_FIELDS', 'Rename and organize a board in separate operations.')
      return res.json(await renameBoard(catalog, req.params.id, req.body.name, identity(req)))
    }
    res.json(await catalog.arrangeBoard(req.params.id, req.body, identity(req)))
  })
}

// Keep the browser on one origin. Each target still has its ordinary fenced board server,
// including SSE, revisions, board-scoped MCP and the same writer lock used by the CLI.
export function createBoardPool(catalog, start) {
  const opening = new Map(),
    owned = new Set(),
    responses = new Set()
  let closing = false

  async function endpoint(board) {
    const until = Date.now() + 15000
    while (!closing) {
      const client = await workspaceClient(board.workspace, undefined, board.board_id)
      if (client.port && (await client.online())) return client.port
      try {
        const server = await start(board)
        owned.add(server)
        return server.port
      } catch (issue) {
        if (issue.code !== 'WORKSPACE_OWNED' || Date.now() >= until) throw issue
        await delay(50)
      }
    }
    throw error(503, 'SERVER_CLOSING', 'Projects is closing.')
  }

  async function forward(req, res) {
    const id = req.params.boardId
    const target = await catalog.lookup(id, true)
    if (
      (req.get('X-MKanban-Board') && req.get('X-MKanban-Board') !== id) ||
      (req.get('X-MKanban-Workspace') &&
        req.get('X-MKanban-Workspace') !== encodeURIComponent(target.workspace))
    )
      throw error(409, 'BOARD_MISMATCH', 'The selected board does not match the request.')
    const path = req.url
    if (
      !/^\/(?:state|workspace|board|tasks|agents|templates|records|sections|history|events|guide|graph|progress|gantt|alm|dependencies)(?:[/?]|$)/.test(
        path
      )
    )
      throw error(404, 'NOT_FOUND', 'Unknown board endpoint.')
    if (closing) throw error(503, 'SERVER_CLOSING', 'Projects is closing.')
    const key = target.workspace
    if (!opening.has(key))
      opening.set(
        key,
        endpoint(target).finally(() => opening.delete(key))
      )
    const port = await opening.get(key)
    if (res.destroyed) return
    if (closing) throw error(503, 'SERVER_CLOSING', 'Projects is closing.')
    const headers = { 'X-MKanban-Board': id, 'X-MKanban-Workspace': encodeURIComponent(target.workspace) }
    for (const header of [
      'content-type',
      'content-length',
      'accept',
      'x-mkanban-source',
      'x-mkanban-actor',
      'x-mkanban-session'
    ]) {
      if (req.headers[header] !== undefined) headers[header] = req.headers[header]
    }
    await new Promise((resolve, reject) => {
      const upstream = http.request(
        { hostname: '127.0.0.1', port, path: '/api' + path, method: req.method, headers },
        (response) => {
          res.status(response.statusCode)
          for (const header of ['content-type', 'cache-control', 'x-accel-buffering']) {
            if (response.headers[header]) res.set(header, response.headers[header])
          }
          res.flushHeaders()
          response.on('error', () => res.destroy())
          response.pipe(res)
        }
      )
      upstream.on('error', () => {
        if (res.headersSent) res.destroy()
        else
          reject(error(502, 'BOARD_DISCONNECTED', 'The board disconnected. Reopen it before retrying edits.'))
      })
      responses.add(res)
      res.once('close', () => {
        responses.delete(res)
        upstream.destroy()
        resolve()
      })
      req.pipe(upstream)
    })
  }
  async function close() {
    closing = true
    for (const res of responses) res.destroy()
    await Promise.allSettled([...opening.values()])
    await Promise.all([...owned].map((server) => server.close()))
  }
  return { forward, close }
}
