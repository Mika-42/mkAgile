import http from 'node:http'
import { randomUUID } from 'node:crypto'
import express from 'express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { createBoardMcp } from '../cli/mcp.js'
import { safeLocalRequest } from './app.js'

function rpcError(res, status, message, code = status === 404 ? -32001 : -32000) {
  res.status(status).json({ jsonrpc: '2.0', id: null, error: { code, message } })
}

function handleHttpError(issue, _req, res, next) {
  if (res.headersSent) return next(issue)
  if (issue.type === 'entity.parse.failed') return rpcError(res, 400, 'Invalid JSON.', -32700)
  const status = issue.status ?? 500
  rpcError(res, status, status < 500 ? issue.message : 'MCP request failed.')
}

export function createMcpEndpoint(options) {
  const router = express.Router()
  const sessions = new Map()
  let closing = false
  const expiry = setInterval(() => {
    for (const session of sessions.values()) {
      if (!session.active && Date.now() - session.lastSeen > 30 * 60_000) void session.server.close()
    }
  }, 60_000)
  expiry.unref()

  router.use(express.json({ limit: '1mb' }))
  router.all('/', async (req, res) => {
    if (closing) return rpcError(res, 503, 'MCP is shutting down.')
    if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
      res.set('Allow', 'GET, POST, DELETE')
      return rpcError(res, 405, 'Use a Streamable HTTP MCP client.')
    }
    if (req.method === 'POST' && !req.is('application/json'))
      return rpcError(res, 415, 'Use application/json.')
    const id = req.get('Mcp-Session-Id')
    let session = sessions.get(id)
    if (!session) {
      if (id) return rpcError(res, 404, 'Session expired. Initialize a new MCP session.')
      if (req.method !== 'POST' || !isInitializeRequest(req.body))
        return rpcError(res, 400, 'Initialize the MCP session first.')
      if (sessions.size >= 128) return rpcError(res, 503, 'Too many active MCP sessions.')
      const server = await createBoardMcp(options)
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        enableJsonResponse: true,
        onsessioninitialized: (key) => sessions.set(key, session)
      })
      session = { server, transport, active: 0, lastSeen: Date.now() }
      transport.onclose = () => sessions.delete(transport.sessionId)
      await server.connect(transport)
    }
    session.active++
    res.once('close', () => {
      session.active--
      session.lastSeen = Date.now()
    })
    try {
      await session.transport.handleRequest(req, res, req.body)
    } finally {
      if (!session.transport.sessionId) await session.server.close()
    }
  })
  router.use(handleHttpError)
  return {
    router,
    async close() {
      closing = true
      clearInterval(expiry)
      await Promise.all([...sessions.values()].map((s) => s.server.close()))
    }
  }
}

export async function startMcpHttp(options, port) {
  const app = express()
  app.disable('x-powered-by')
  app.use(safeLocalRequest)
  const endpoint = createMcpEndpoint({ ...options, catalogOnly: true })
  app.use('/mcp', endpoint.router)
  app.get('/', (_req, res) => res.json({ transport: 'streamable-http', endpoint: '/mcp' }))
  app.use(handleHttpError)
  const listener = http.createServer(app)
  try {
    await new Promise((resolve, reject) => {
      listener.once('error', reject)
      listener.listen(port, '127.0.0.1', () => {
        listener.off('error', reject)
        resolve()
      })
    })
  } catch (issue) {
    await endpoint.close()
    throw issue
  }
  return {
    port: listener.address().port,
    async close() {
      const drained = new Promise((resolve, reject) =>
        listener.close((issue) => (issue ? reject(issue) : resolve()))
      )
      await endpoint.close()
      listener.closeIdleConnections()
      await drained
    }
  }
}
