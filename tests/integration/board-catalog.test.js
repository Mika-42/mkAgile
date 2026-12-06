import { test, expect } from 'vitest'
import { access, cp, mkdir, rename } from 'node:fs/promises'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { connectAgent } from '../helpers/mcp.js'
import { testWorkspace } from './workspace.js'
import { createCatalog } from '../../server/catalog.js'
import { startServer } from '../../server/index.js'

const bin = fileURLToPath(new URL('../../bin/mkanban.js', import.meta.url))
const exec = promisify(execFile)

async function setup(context) {
  const { workspace } = await testWorkspace(context)
  const home = join(workspace, 'catalog')
  const launcher = join(workspace, 'harness')
  await mkdir(launcher)
  const env = { ...process.env, MKANBAN_HOME: home }
  const cli = async (...args) =>
    JSON.parse((await exec(process.execPath, [bin, ...args, '--json'], { cwd: launcher, env })).stdout)
  return { workspace, launcher, home, env, cli, catalog: createCatalog(home) }
}

async function connectHttp(url, name) {
  const client = new Client({ name, version: '1' })
  const transport = new StreamableHTTPClientTransport(new URL(url))
  await client.connect(transport)
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  const ok = async (name, args) => {
    const result = await call(name, args)
    if (result.isError) throw new Error(JSON.stringify(result.structuredContent))
    return result.structuredContent
  }
  return {
    client,
    transport,
    call,
    ok,
    async close() {
      try {
        await transport.terminateSession()
      } finally {
        await client.close()
      }
    }
  }
}

test('independent stdio and CLI processes use stable board handles without touching their working directories', async (context) => {
  const { launcher, home, cli, workspace } = await setup(context)
  const other = join(workspace, 'editor')
  await mkdir(other)
  const agents = await Promise.all(
    [launcher, other].map((root) => connectAgent(root, 'Planner', { global: true, home }))
  )
  try {
    const [a, b] = agents
    expect(await a.ok('board_list')).toEqual({ boards: [] })
    await b.client.listResources()
    expect((await a.call('task_create', { title: 'Wrong directory' })).structuredContent.error.code).toBe(
      'BOARD_REQUIRED'
    )
    const boards = await Promise.all(agents.map((agent) => agent.ok('board_create', { name: 'Site public' })))
    expect(boards[1]).toEqual(boards[0])
    const { board_id } = boards[0]
    const second = await cli('board', 'create', 'Documentation')
    const { tasks } = await b.ok('plan_apply', {
      board_id,
      plan_id: 'release',
      tasks: [{ key: 'publish', title: 'Publish pages', body: 'Review the pages.' }]
    })
    expect((await a.ok('task_get', { board_id, id: tasks[0].id })).title).toBe('Publish pages')
    expect((await a.ok('task_list', { board_id: second.board_id })).total).toBe(0)
    expect(await a.ok('workspace_status', { board_id })).toMatchObject({
      board_id,
      selection: 'board_id',
      mode: 'embedded'
    })
    await b.ok('board_update', { board_id, name: 'Portail public' })
    expect((await a.ok('board_resolve', { reference: 'PORTAIL PUBLIC' })).board_id).toBe(board_id)
    expect((await cli('board', 'list', 'portail')).boards[0].board_id).toBe(board_id)
    expect((await cli('--board', 'Portail public', 'status')).tasks).toBe(1)
    expect((await b.ok('board_create', { name: 'site public' })).name).toBe('Portail public')
    for (const dir of [launcher, other])
      await expect(access(join(dir, '.kanban'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await Promise.all(agents.map((agent) => agent.close()))
  }
})

test('global HTTP and the board-specific UI URL negotiate MCP and enforce their respective scopes', async (context) => {
  const { catalog, cli, env, launcher } = await setup(context)
  const a = await cli('board', 'create', 'First')
  const b = await cli('board', 'create', 'Second')
  const ui = await startServer(a.workspace, { port: 0, catalog })
  const child = spawn(process.execPath, [bin, 'mcp', '--http', '--port', '0', '--json'], {
    cwd: launcher,
    env,
    stdio: ['ignore', 'pipe', 'inherit']
  })
  const exited = once(child, 'exit')
  let global, pinned
  try {
    const [line] = await once(child.stdout, 'data')
    const { mcp_url } = JSON.parse(line)
    const api = 'http://127.0.0.1:' + ui.port + '/api'
    const info = await (await fetch(api + '/workspace')).json()
    expect(info).toMatchObject({ board_id: a.board_id, mcp_url: 'http://127.0.0.1:' + ui.port + '/mcp' })
    global = await connectHttp(mcp_url, 'HTTP planner')
    pinned = await connectHttp(info.mcp_url, 'Board reader')
    expect(global.transport.sessionId).toBeTruthy()
    expect((await global.client.listTools()).tools.some((tool) => tool.name === 'board_create')).toBe(true)
    expect((await global.ok('board_list')).boards.map((board) => board.name)).toEqual(['First', 'Second'])
    expect((await pinned.ok('board_list')).boards.map((board) => board.board_id)).toEqual([a.board_id])
    expect((await pinned.client.listTools()).tools.some(tool => tool.name === 'project_list')).toBe(false)
    const group = await global.ok('project_create',{name:'HTTP group'})
    await global.ok('board_set_project',{board_id:b.board_id,project_id:group.project_id})
    expect((await global.ok('board_list',{project_id:group.project_id})).boards.map(x => x.board_id)).toEqual([b.board_id])
    expect(
      (await pinned.call('task_create', { board_id: b.board_id, title: 'Must refuse' })).structuredContent
        .error.code
    ).toBe('BOARD_MISMATCH')
    expect((await global.call('task_create', { title: 'Must select' })).structuredContent.error.code).toBe(
      'BOARD_REQUIRED'
    )
    const created = await global.ok('task_create', { board_id: a.board_id, title: 'Checked via HTTP' })
    expect((await pinned.ok('task_get', { id: created.id })).title).toBe('Checked via HTTP')
    const architecture = await global.ok('record_create', {board_id:a.board_id, section:'SAD', title:'HTTP interface', references:['task:' + created.id]})
    expect((await pinned.ok('project_graph')).edges).toContainEqual({
      source:'record:' + architecture.id, target:'task:' + created.id, relation:'references', origins:['metadata']
    })
    expect((await global.ok('progress_get',{board_id:b.board_id})).series.at(-1).scope).toBe(0)
    const history = await pinned.ok('history_list', { type: 'task', entity_id: created.id })
    expect(history.entries[0]).toMatchObject({ source: 'mcp', actor: 'HTTP planner' })
    await global.ok('task_create', { board_id: b.board_id, title: 'Separate offline board' })
    expect((await global.ok('workspace_status', { board_id: b.board_id })).mode).toBe('embedded')
    expect(
      (
        await fetch(mcp_url, {
          method: 'POST',
          headers: { Origin: 'https://example.org', 'Content-Type': 'application/json' },
          body: '{}'
        })
      ).status
    ).toBe(403)
    expect((await fetch(mcp_url, { headers: { 'Mcp-Session-Id': 'expired' } })).status).toBe(404)
    const initialized = global.transport.sessionId
    await global.close()
    global = null
    expect((await fetch(mcp_url, { headers: { 'Mcp-Session-Id': initialized } })).status).toBe(404)
  } finally {
    await pinned?.close()
    await global?.close()
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exited
    await ui.close()
  }
})

test('a registered board can move, stale paths cannot redirect writes and ambiguous names require an ID', async (context) => {
  const { workspace, launcher, home, catalog, cli } = await setup(context)
  const original = join(workspace, 'original'),
    moved = join(workspace, 'moved')
  await mkdir(original)
  await cli('--workspace', original, 'init')
  const a = await cli('board', 'register', original)
  const agent = await connectAgent(launcher, 'Mover', { global: true, home })
  try {
    const task = await agent.ok('task_create', { board_id: a.board_id, title: 'Keep my history' })
    await rename(original, moved)
    await mkdir(original)
    const stale = await agent.call('task_create', { board_id: a.board_id, title: 'Do not recreate' })
    expect(stale.structuredContent.error.code).toBe('BOARD_UNAVAILABLE')
    await expect(access(join(original, '.kanban'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await cli('board', 'register', moved)).board_id).toBe(a.board_id)
    expect((await agent.ok('task_get', { board_id: a.board_id, id: task.id })).title).toBe('Keep my history')
    expect((await cli('board', 'create', 'original')).board_id).toBe(a.board_id)
    const second = await cli('board', 'create', 'Other project')
    await agent.ok('board_update', { board_id: second.board_id, name: 'original' })
    const ambiguous = await agent.call('board_resolve', { reference: 'original' })
    expect(ambiguous.structuredContent.error).toMatchObject({
      code: 'BOARD_AMBIGUOUS',
      details: { boards: expect.any(Array) }
    })
    expect((await agent.ok('task_list', { board_id: second.board_id })).total).toBe(0)
    await cp(moved, original, { recursive: true })
    await cli('board', 'register', original)
    await expect(catalog.lookup(a.board_id, true)).rejects.toMatchObject({ code: 'BOARD_AMBIGUOUS' })
  } finally {
    await agent.close()
  }
})
