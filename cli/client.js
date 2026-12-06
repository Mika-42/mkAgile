import {openStorage} from '../server/storage.js'
import {createService} from '../server/service.js'

const unavailable = () => Object.assign(
  new Error('No MKanban server is available for this workspace. Start mkanban serve in this workspace first.'),
  {code: 'SERVER_UNAVAILABLE', status: 503, beforeDispatch:true}
)

export async function workspaceClient(workspace, identity = {source:'cli'}, expectedBoardId) {
  const storage = await openStorage(workspace)
  await storage.assertBoardId(expectedBoardId)
  const runtime = await storage.readRuntime()
  const port = runtime?.port
  const base = Number.isInteger(port) && port > 0 && port <= 65535 ? 'http://127.0.0.1:' + port + '/api/' : null
  async function request(route, method = 'GET', body) {
    if (!base) throw unavailable()
    let response
    try {
      response = await fetch(base + route, {
        method, headers: {'Content-Type': 'application/json', 'X-MKanban-Workspace': encodeURIComponent(storage.root),
          'X-MKanban-Source':identity.source,
          ...(expectedBoardId ? {'X-MKanban-Board':expectedBoardId} : {}),
          ...(identity.actor ? {'X-MKanban-Actor':encodeURIComponent(identity.actor)} : {}),
          ...(identity.session ? {'X-MKanban-Session':identity.session} : {})},
        redirect: 'error', signal: AbortSignal.timeout(30000),
        ...(body === undefined ? {} : {body: JSON.stringify(body)})
      })
    } catch (error) {
      if (method === 'GET') throw unavailable()
      throw Object.assign(new Error('The server connection failed. Inspect the current state before retrying this mutation.'), {code: 'CONNECTION_FAILED'})
    }
    if (response.status === 204) return {deleted: true}
    const payload = await response.json()
    if (!response.ok) throw Object.assign(new Error(payload.error?.message || response.statusText), {
      code: payload.error?.code || 'HTTP_ERROR', status: response.status, details: payload.error?.details
    })
    return payload
  }
  async function online() {
    if (!base) return false
    try {
      const data = await request('workspace')
      return data.workspace === storage.root
    } catch (error) {
      if (error.code === 'SERVER_UNAVAILABLE' || error.code === 'WORKSPACE_MISMATCH') return false
      throw error
    }
  }
  return {
    storage,
    port,
    online,
    connectionInfo: () => request('workspace'),
    async state(agent) {
      if (await online()) return request('state' + (agent ? '?agent=' + encodeURIComponent(agent) : ''))
      return createService(storage).state(agent)
    },
    async write(route, method, body) {
      if (!await online()) throw unavailable()
      return request(route, method, body)
    },
    async history(query) {
      if (await online()) return request('history?' + new URLSearchParams(query))
      return storage.history.readOnly(query)
    },
    async currentTask(id) {
      if (!await online()) throw unavailable()
      return request('tasks/' + encodeURIComponent(id))
    }
  }
}
