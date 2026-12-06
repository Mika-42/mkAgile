import { test, expect } from 'vitest'
import { readFile, readdir, access, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { testWorkspace } from './workspace.js'
import { connectAgent } from '../helpers/mcp.js'
import { openStorage } from '../../server/storage.js'

const plan = {
  plan_id: 'release',
  tasks: [
    {
      key: 'verify',
      title: 'Verify package',
      body: '## Acceptance Criteria\n- [ ] Install the archive',
      depends_on: ['pack']
    },
    { key: 'pack', title: 'Pack application', body: 'Build the distribution.' }
  ]
}

test('first tool creates a real board and complete linked plan without HTTP; retries preserve local edits', async (context) => {
  const { workspace, start, stop } = await testWorkspace(context)
  const mcp = await connectAgent(workspace)
  try {
    expect(
      (await mcp.client.getPrompt({ name: 'plan_project', arguments: { brief: 'Ship a package' } }))
        .messages[0].content.text
    ).toContain('Ship a package')
    const result = await mcp.ok('plan_apply', { ...plan, as_actor: 'release-planner' })
    expect(result.created).toBe(2)
    const pack = result.tasks.find((t) => t.key === 'pack'),
      verify = result.tasks.find((t) => t.key === 'verify')
    const task = await mcp.ok('task_get', { id: verify.id })
    expect(task).toMatchObject({
      status: 'todo',
      dependencies: [pack.id],
      plan: { id: 'release', key: 'verify' }
    })
    expect(await readFile(path.join(workspace, '.kanban/tasks', verify.id + '.md'), 'utf8')).toContain(
      'Install the archive'
    )
    expect(await readdir(path.join(workspace, '.kanban/tasks'))).toHaveLength(2)
    await expect(access(path.join(workspace, '.kanban/runtime/owner.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    await mcp.ok('task_update', { id: task.id, revision: task.revision, title: 'Locally revised' })
    const server = await start()
    const status = await mcp.ok('workspace_status')
    expect(status.mode).toBe('server')
    expect((await mcp.ok('plan_apply', plan)).tasks.every((t) => t.result === 'existing')).toBe(true)
    const updated = await mcp.ok('task_get', { id: task.id })
    expect(updated.title).toBe('Locally revised')
    await stop(server)
    await mcp.ok('task_move', { id: task.id, status: 'backlog', revision: updated.revision })
    const feed = await mcp.ok('history_list', { type: 'task', entity_id: task.id })
    expect(feed.entries.map((e) => e.operation)).toEqual(['task_move', 'task_update', 'plan_apply'])
    expect(feed.entries.at(-1)).toMatchObject({
      actor: 'release-planner',
      source: 'mcp',
      session: expect.any(String)
    })
    const move = feed.entries[0].changes[0]
    expect(move.fields).toContainEqual({ field: 'status', before: 'todo', after: 'backlog' })
    const calls = await mcp.ok('history_list', { calls: true, actor: 'Planning agent' })
    expect(calls.entries).toContainEqual(expect.objectContaining({ operation: 'task_get', outcome: 'ok' }))
  } finally {
    await mcp.close()
  }
})

test('plan validation rejects cycles, missing keys and WIP overflow before creating any tasks', async (context) => {
  const { workspace } = await testWorkspace(context)
  const agent = await connectAgent(workspace)
  try {
    const bad = structuredClone(plan)
    bad.tasks[1].depends_on = ['verify']
    expect((await agent.call('plan_apply', bad)).structuredContent.error.code).toBe('DEPENDENCY_CYCLE')
    bad.tasks[1].depends_on = ['missing']
    expect((await agent.call('plan_apply', bad)).structuredContent.error.code).toBe('MISSING_PLAN_KEY')
    await agent.ok('column_update', { id: 'todo', wip_limit: 1 })
    expect((await agent.call('plan_apply', plan)).structuredContent.error.code).toBe('WIP_LIMIT')
    expect((await agent.ok('task_list')).total).toBe(0)
    const trace = await agent.ok('history_list', { calls: true, source: 'mcp' })
    expect(trace.entries.filter((e) => e.operation === 'plan_apply').map((e) => e.error_code)).toEqual([
      'WIP_LIMIT',
      'MISSING_PLAN_KEY',
      'DEPENDENCY_CYCLE'
    ])
    const invalid = await agent.call('task_update', { id: 'demo', revision: 'invalid', as_actor: 23 })
    expect(invalid.structuredContent.error.code).toBe('INVALID_TOOL_INPUT')
    const failures = await agent.ok('history_list', { calls: true, entity_id: 'demo' })
    expect(failures.entries[0]).toMatchObject({
      operation: 'task_update',
      outcome: 'failed',
      actor: 'Planning agent',
      error_code: 'INVALID_TOOL_INPUT'
    })
  } finally {
    await agent.close()
  }
})

test('one shared MCP connection targets two cold projects without initializing the launcher directory', async (context) => {
  const launcher = await testWorkspace(context)
  const first = await testWorkspace(context),
    second = await testWorkspace(context)
  const agent = await connectAgent(launcher.workspace, 'Shared host', {global:true})
  try {
    await agent.client.listResources()
    await agent.client.readResource({ uri: 'mkanban://workspace/guide' })
    const created = await agent.ok('plan_apply', { ...plan, project_dir: first.workspace })
    expect(created.created).toBe(2)
    expect((await agent.ok('task_list', { project_dir: second.workspace })).total).toBe(0)
    expect((await agent.ok('task_list', { project_dir: first.workspace })).total).toBe(2)
    await expect(access(path.join(launcher.workspace, '.kanban'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await agent.close()
  }
})

test('competing embedded MCP processes initialize one board, reuse a plan and grant one reservation', async (context) => {
  const { workspace } = await testWorkspace(context)
  const clients = await Promise.all([
    connectAgent(workspace, 'worker-a'),
    connectAgent(workspace, 'worker-b')
  ])
  try {
    const batches = await Promise.all(clients.map((c) => c.ok('plan_apply', plan)))
    expect(batches.map((p) => p.created).sort()).toEqual([0, 2])
    const task = batches[0].tasks.find((t) => t.key === 'pack')
    await clients[0].ok('agent_create', { id: 'worker', name: 'Worker' })
    const claims = await Promise.all(
      clients.map((c) => c.call('task_claim', { id: task.id, agent: 'worker' }))
    )
    const successes = claims.filter((c) => !c.isError)
    expect(successes).toHaveLength(1)
    expect(claims.find((c) => c.isError).structuredContent.error.status).toBe(409)
    const token = successes[0].structuredContent.token
    await clients[0].ok('task_release', { id: task.id, token })
    const dir = path.join(workspace, '.kanban/history')
    for (const file of await readdir(dir))
      expect(await readFile(path.join(dir, file), 'utf8')).not.toContain(token)
  } finally {
    await Promise.all(clients.map((c) => c.close()))
  }
})

test('starting the UI during an embedded ownership interval waits and adopts the completed workspace', async (context) => {
  const { workspace, start } = await testWorkspace(context)
  const store = await openStorage(workspace)
  await store.acquire('mcp')
  let server
  try {
    server = start()
    await store.init()
    expect((await store.getOwner()).kind).toBe('mcp')
  } finally {
    await store.release()
  }
  expect((await server).port).toBeGreaterThan(0)
})

test.skipIf(process.platform !== 'linux')(
  'an MCP call recovers a dead local UI owner and preserves its history',
  async (context) => {
    const { workspace } = await testWorkspace(context)
    const bin = fileURLToPath(new URL('../../bin/mkanban.js', import.meta.url))
    const owner = spawn(process.execPath, [bin, 'serve', '--port', '0', '--no-open', '--json'], {
      cwd: workspace,
      stdio: ['ignore', 'pipe', 'inherit']
    })
    const exited = once(owner, 'exit')
    let agent
    try {
      await once(owner.stdout, 'data')
      agent = await connectAgent(workspace)
      const task = await agent.ok('task_create', { title: 'Original' })
      owner.kill('SIGKILL')
      await exited
      expect((await (await openStorage(workspace)).getOwner()).pid).toBe(owner.pid)
      await agent.ok('task_update', { id: task.id, revision: task.revision, title: 'Recovered' })
      const history = await agent.ok('history_list', { type: 'task', entity_id: task.id })
      expect(history.entries.map((e) => e.operation)).toEqual(['task_update', 'task_create'])
      expect((await agent.ok('workspace_status')).mode).toBe('embedded')
    } finally {
      if (owner.exitCode === null && owner.signalCode === null) owner.kill()
      await exited
      await agent?.close()
    }
  }
)

test('offline file changes are recorded with unknown author on next contact and never reattributed to the next tool', async (context) => {
  const { workspace } = await testWorkspace(context)
  const agent = await connectAgent(workspace)
  try {
    const { id } = await agent.ok('task_create', { title: 'Original title' })
    const file = path.join(workspace, '.kanban/tasks', id + '.md')
    await writeFile(file, (await readFile(file, 'utf8')).replace('Original title', 'Edited outside'))
    const entries = (await agent.ok('history_list', { type: 'task', entity_id: id })).entries
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      source: 'external',
      actor: 'Unknown file editor',
      operation: 'file.observed'
    })
    expect(entries[0].changes[0].fields).toContainEqual({
      field: 'title',
      before: 'Original title',
      after: 'Edited outside'
    })
  } finally {
    await agent.close()
  }
})

test('the installed ALM planning instructions have an executable example with traceable, retryable tasks',async context=>{
  const {workspace}=await testWorkspace(context)
  const agent=await connectAgent(workspace)
  try {
    const {board_id}=await agent.ok('workspace_status')
    const req=await agent.ok('record_create',{board_id,section:'REQ',title:'Export offline'})
    const prompt=await agent.client.getPrompt({name:'plan_project',arguments:{brief:'Export a board offline'}})
    const example=prompt.messages[0].content.text.match(/\x60{3}json\n([\s\S]*?)\n\x60{3}/)[1]
    const plan=JSON.parse(example.replaceAll('record:REQ-0001','record:'+req.id))
    const result=await agent.ok('plan_apply',{board_id,...plan})
    expect(result.created).toBe(2)
    expect((await agent.ok('plan_apply',{board_id,...plan})).created).toBe(0)
    const row=(await agent.ok('traceability_get',{board_id})).requirements[0]
    expect(row.tasks).toContain('task:'+result.tasks.find(t=>t.key==='write-export').id)
  } finally {await agent.close()}
})
