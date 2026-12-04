import { test, expect } from 'vitest'
import { access, copyFile, link, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { liveBoard, testWorkspace } from './workspace.js'
import { openStorage } from '../../server/storage.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
const bin = fileURLToPath(new URL('../../bin/mkanban.js', import.meta.url))

test('upgrading an existing board records a baseline and keeps customized instructions', async (context) => {
  const original = await liveBoard(context)
  const task = await original.addTask('Predates activity history')
  const upgraded = await testWorkspace(context)
  const dest = join(upgraded.workspace, '.kanban')
  await mkdir(join(dest, 'tasks'), { recursive: true })
  await copyFile(join(original.workspace, '.kanban', 'board.json'), join(dest, 'board.json'))
  await copyFile(original.taskFile(task.id), join(dest, 'tasks', task.id + '.md'))
  await writeFile(join(dest, 'AGENTS.md'), 'Custom project policy')
  const server = await upgraded.start()
  const history = await server.service.history({ type: 'task', entity_id: task.id })
  expect(history.entries).toHaveLength(1)
  expect(history.entries[0]).toMatchObject({
    source: 'import',
    actor: 'Existing workspace',
    operation: 'workspace.import'
  })
  expect(await server.storage.readGuide()).toBe('Custom project policy')
})

test('column migration records each moved task and the deleted column, sharing one operation ID', async (context) => {
  const { api, addTask } = await liveBoard(context)
  await api.post('/api/board/columns').send({ id: 'staging', name: 'Staging' }).expect(201)
  const task = await addTask('Publish', { status: 'staging' })
  await api
    .delete('/api/board/columns/staging')
    .set('X-MKanban-Source', 'web')
    .set('X-MKanban-Actor', encodeURIComponent('Léa'))
    .send({ move_to: 'todo' })
    .expect(204)
  const { body } = await api.get('/api/history').query({ actor: 'léa' }).expect(200)
  expect(body.entries).toHaveLength(2)
  expect(new Set(body.entries.map((e) => e.call_id)).size).toBe(1)
  expect(body.entries[0]).toMatchObject({ source: 'web', actor: 'Léa', operation: 'columns.delete' })
  expect(body.entries[0].changes).toContainEqual(
    expect.objectContaining({ type: 'column', id: 'staging', action: 'deleted' })
  )
  expect(body.entries[1].changes[0]).toMatchObject({
    type: 'task',
    id: task.id,
    fields: expect.arrayContaining([{ field: 'status', before: 'staging', after: 'todo' }])
  })
})

test('deleted task versions, template content, agent skills and board fields remain queryable after restart', async (context) => {
  const { api, addTask, addAgent, stop, start, server } = await liveBoard(context)
  await addAgent('worker')
  await api
    .patch('/api/agents/worker')
    .send({ skills: ['docs'] })
    .expect(200)
  await api.patch('/api/board').send({ description: 'New description' }).expect(200)
  await api.post('/api/templates').send({ id: 'legacy', body: 'First draft' }).expect(201)
  await api.patch('/api/templates/legacy').send({ body: 'Second draft' }).expect(200)
  await api.delete('/api/templates/legacy').expect(204)
  const t = await addTask('Original', { body: 'Requirements v1' })
  const edited = (
    await api
      .patch('/api/tasks/' + t.id)
      .send({ body: 'Requirements v2', revision: t.revision })
      .expect(200)
  ).body
  await api
    .delete('/api/tasks/' + t.id)
    .send({ revision: edited.revision })
    .expect(204)
  await stop(server)
  const owner = await start()
  const history = async (query) =>
    (await fetch('http://127.0.0.1:' + owner.port + '/api/history?' + new URLSearchParams(query))).json()
  const query = { entity_id: t.id, type: 'task', limit: 1 }
  const first = await history(query)
  expect(first.entries[0].changes[0].action).toBe('deleted')
  const second = await history({ ...query, before: first.next_before })
  expect(second.entries[0].changes[0].fields).toContainEqual({
    field: 'body',
    before: 'Requirements v1',
    after: 'Requirements v2'
  })
  const third = await history({ ...query, before: second.next_before })
  expect(third.next_before).toBeNull()
  expect(
    (await history({ type: 'template', entity_id: 'legacy' })).entries.map((e) => e.changes[0].action)
  ).toEqual(['deleted', 'updated', 'created'])
  expect((await history({ type: 'agent', entity_id: 'worker' })).entries[0].changes[0].fields).toContainEqual(
    { field: 'skills', before: [], after: ['docs'] }
  )
  expect((await history({ type: 'board' })).entries[0].changes[0].fields).toContainEqual({
    field: 'description',
    before: '',
    after: 'New description'
  })
})

test('CLI changes carry the declared author and history is readable offline', async (context) => {
  const { workspace, server, stop } = await liveBoard(context)
  const run = async (args) =>
    JSON.parse(
      (await promisify(execFile)(process.execPath, [bin, ...args, '--json'], { cwd: workspace })).stdout
    )
  const task = await run(['task', 'create', '--title', 'CLI task', '--actor', 'Mika'])
  await stop(server)
  const feed = await run(['history', '--type', 'task', '--entity-id', task.id])
  expect(feed.entries[0]).toMatchObject({ actor: 'Mika', source: 'cli', operation: 'tasks.create' })
})

test.for(['before write', 'after write', 'after publish'])(
  'recovers a prepared file version exactly once: %s',
  async (phase, context) => {
    const { workspace, server, stop, start, readTask, taskFile, api, addTask } = await liveBoard(context)
    const t = await addTask('Prepared')
    const old = await readTask(t.id)
    await api
      .patch('/api/tasks/' + t.id)
      .send({ title: 'Applied', revision: t.revision })
      .expect(200)
    await stop(server)
    const dir = join(workspace, '.kanban', 'history')
    const name = (await readdir(dir)).sort().at(-1)
    const entry = join(dir, name),
      pending = join(dir, '.pending.tmp')
    if (phase === 'after publish') await link(entry, pending)
    else {
      await copyFile(entry, pending)
      await unlink(entry)
    }
    if (phase === 'before write') await writeFile(taskFile(t.id), old)
    const restarted = await start()
    const page = await restarted.service.history({ type: 'task', entity_id: t.id })
    expect(page.entries.map((e) => e.operation)).toEqual(
      phase === 'before write' ? ['tasks.create'] : ['tasks.update', 'tasks.create']
    )
    await expect(access(pending)).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

test('a symlink in place of the audit directory prevents writes outside the workspace', async (context) => {
  const { workspace } = await testWorkspace(context)
  const { mkdtemp, rm, symlink } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const outside = await mkdtemp(join(tmpdir(), 'mkanban-audit-outside-'))
  const storage = await openStorage(workspace)
  try {
    await storage.acquire()
    await symlink(outside, join(workspace, '.kanban/history'), 'junction')
    await expect(storage.init()).rejects.toMatchObject({ code: 'UNSAFE_PATH' })
    expect(await readdir(outside)).toEqual([])
  } finally {
    await storage.release()
    await rm(outside, { recursive: true, force: true })
  }
})
