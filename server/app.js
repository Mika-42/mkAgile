import { scheduleFor } from '../shared/schedule.js'
import { registerLibrary } from './library-web.js'
import express from 'express'
import {attribution} from './activity.js'
import {fileURLToPath} from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
function fail(status, code, message) {
  return Object.assign(new Error(message), {status, code})
}
function find(items, id) {
  const item = items.find(item => item.id === id)
  if (!item) throw fail(404, 'NOT_FOUND', 'The requested resource does not exist.')
  return item
}
function requestIdentity(req, mcp = false) {
  let actor
  try { actor = decodeURIComponent(req.get('X-MKanban-Actor') || '') }
  catch { throw fail(400,'INVALID_ACTOR','Invalid encoded actor name.') }
  return attribution(mcp ? 'mcp' : req.get('X-MKanban-Source') || 'api', actor, req.get('X-MKanban-Session'))
}
export function safeLocalRequest(req, res, next) {
  const host = req.headers.host
  const port = req.socket.localPort
  const allowed = ['127.0.0.1', 'localhost', '[::1]'].flatMap(name =>
    port === 80 ? [name, name + ':80'] : [name + ':' + port])
  if (!allowed.includes(host) || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
    return next(fail(403, 'LOCAL_ORIGIN_REQUIRED', 'Use the loopback address and port of this server.'))
  }
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
  })
  next()
}
const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next)

export function createApp({storage, service, events, mcp, catalog, pool}) {
  const app = express()
  app.disable('x-powered-by')
  app.use(safeLocalRequest)
  if (mcp) app.use('/mcp', mcp.router)
  if (pool) app.use('/api/b/:boardId', asyncHandler(pool.forward))
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    // Discovery metadata may outlive a process. Fence CLI writes even if a
    // different workspace later binds its port.
    const expected = req.get('X-MKanban-Workspace')
    if (expected && expected !== encodeURIComponent(storage?.root ?? '')) {
      return next(fail(409, 'WORKSPACE_MISMATCH', 'This server manages another workspace.'))
    }
    if (['POST', 'PATCH', 'DELETE'].includes(req.method) &&
        (Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding']) && !req.is('application/json')) {
      return next(fail(415, 'JSON_REQUIRED', 'Use application/json for request bodies.'))
    }
    next()
  }, async (req, _res, next) => {
    if (req.get('X-MKanban-Board')) {
      if (!storage) throw fail(409,'BOARD_MISMATCH','Select a board in Projects.')
      await storage.assertBoardId(req.get('X-MKanban-Board'))
    }
    next()
  }, express.json({limit: '1mb', strict: true}))
  if (catalog) registerLibrary(app,catalog,requestIdentity)
  if (storage) registerWorkspace(app,{storage, service, events})
  else {
    app.get('/api/state', (_req,res) => res.json({catalog_only:true,board:null,tasks:[],agents:[],templates:[],records:[],diagnostics:[]}))
  }
  app.use('/api', (_req, _res, next) => next(fail(404, 'NOT_FOUND', 'Unknown API endpoint.')))
  app.use(express.static(dist, {index: 'index.html', dotfiles: 'deny'}))
  app.get(/^\/(?:projects|overview|kanban|board|gantt|progress|network|lifecycle|agents|tasks|records(?:\/[A-Z][A-Z0-9]*)?|history|settings)?\/?$/, (_req, res) =>
    res.sendFile('index.html', {root: dist}))
  app.use(handleError)
  return app
}

function registerWorkspace(app,{storage,service,events}) {
  app.get('/api/events', events.connect)
  app.get('/api/guide', asyncHandler(async (_req,res) => res.json({body:await storage.readGuide()})))
  app.get('/api/alm/:report', asyncHandler(async (req,res) => res.json(await service.report(req.params.report,req.query))))
  app.get('/api/graph', asyncHandler(async (_req,res) => res.json(await service.graph())))
  app.get('/api/progress', asyncHandler(async (req,res) => res.json(await service.progress(req.query))))
  app.get('/api/history', asyncHandler(async (req,res) => res.json(await service.history(req.query))))
  app.post('/api/mcp/:tool', asyncHandler(async (req,res) => {
    const result = await service.callTool(req.params.tool, req.body ?? {}, requestIdentity(req,true))
    res.json(result)
  }))
  app.get('/api/workspace', async (req, res) => res.json({workspace:storage.root, board_id:await storage.readBoardId(), mcp_url:'http://127.0.0.1:'+req.socket.localPort+'/mcp'}))
  function read(route, select) {
    app.get('/api/' + route, asyncHandler(async (req, res) => {
      const state = await service.state(typeof req.query.agent === 'string' ? req.query.agent : undefined)
      res.json(select(state, req))
    }))
  }
  read('state', s => s)
  read('workspace/diagnostics', s => ({diagnostics: s.diagnostics}))
  read('board', s => s.board)
  read('sections', s => ({sections:s.board.record_sections}))
  read('gantt', s => scheduleFor(s.tasks,s.records))
  read('board/columns', s => ({columns:s.board.columns}))
  read('board/columns/:id', (s, req) => find(s.board.columns,req.params.id))
  read('records', (s,req) => ({records:s.records.filter(r => !req.query.section || r.section === req.query.section)}))
  read('tasks/available', s => ({tasks: s.tasks.filter(t => t.available)}))
  read('tasks', (s, req) => ({tasks: s.tasks.filter(t =>
    (!req.query.status || t.status === req.query.status) &&
    (!req.query.agent || t.assignee === req.query.agent))}))
  read('tasks/:id/dependencies', (s, req) => ({dependencies: find(s.tasks, req.params.id).dependencies}))
  read('tasks/:id/dependents', (s, req) => ({dependents: find(s.tasks, req.params.id).dependents}))
  read('dependencies', s => ({
    dependencies: Object.fromEntries(s.tasks.map(t => [t.id, t.dependencies])),
    available: s.tasks.filter(t => t.available).map(t => t.id)
  }))
  read('agents/:id/tasks', (s, req) => {
    find(s.agents, req.params.id)
    return {tasks: s.tasks.filter(t => t.assignee === req.params.id)}
  })
  for (const resource of ['tasks', 'agents', 'templates', 'records']) {
    if (!['tasks','records'].includes(resource)) read(resource, s => ({[resource]: s[resource]}))
    read(resource + '/:id', (s, req) => find(s[resource], req.params.id))
  }
  function mutation(method, route, resource, action) {
    app[method]('/api/' + route, asyncHandler(async (req, res) => {
      const input = req.body ?? {}
      if (typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'INVALID_BODY', 'Expected a JSON object.')
      const value = await service.mutate(resource, action, req.params.id ?? null, input, requestIdentity(req))
      if (action === 'delete') return res.status(204).end()
      res.status(action === 'create' ? 201 : 200).json(value)
    }))
  }
  mutation('patch','alm/configure','alm','configure')
  mutation('post','alm/agents/:id/credential','alm','credential')
  mutation('post','alm/standards/:id/share','alm','share')
  mutation('post','alm/baselines','alm','baseline')
  for (const action of ['submit','review','approve','obsolete','reopen']) mutation('post','records/:id/' + action,'records',action)
  mutation('post', 'board/columns/:id/move', 'columns', 'move')
  mutation('patch', 'board', 'board', 'update')
  mutation('post', 'tasks/claim-next', 'tasks', 'claim-next')
  for (const resource of ['tasks', 'agents', 'templates', 'columns', 'records','sections']) {
    const route = resource === 'columns' ? 'board/columns' : resource
    mutation('post', route, resource, 'create')
    mutation('patch', route + '/:id', resource, 'update')
    mutation('delete', route + '/:id', resource, 'delete')
  }
  for (const action of ['move', 'claim', 'renew', 'release', 'submit', 'block', 'review', 'approve', 'reject', 'recover', 'resolve']) {
    mutation('post', 'tasks/:id/' + action, 'tasks', action)
  }
}

function handleError(error, _req, res, next) {
  if (res.headersSent) return next(error)
  const status = error.status ?? 500
  const malformed = error.type === 'entity.parse.failed'
  const message = malformed ? 'Invalid JSON request.' : status >= 500 && !error.status
    ? 'An unexpected server error occurred.' : error.message
  const code = malformed ? 'INVALID_JSON' : error.type === 'entity.too.large' ? 'REQUEST_TOO_LARGE' : error.code || 'REQUEST_FAILED'
  res.status(status).json({error: {code, message, details: error.details || {}}})
}
