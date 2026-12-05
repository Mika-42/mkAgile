import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { liveBoard, testWorkspace } from './workspace.js'
import { connectAgent } from '../helpers/mcp.js'
import { parseMarkdown } from '../../server/filesystem/metadata.js'

test('ADR revisions, status explanations and dependency links are enforced by the API', async (context) => {
  const { api, workspace } = await liveBoard(context)
  const create = (fields) => api.post('/api/records').send(fields)
  const update = (adr, fields) =>
    api.patch('/api/records/' + adr.id).send({ revision: adr.revision, ...fields })
  const remove = (adr) => api.delete('/api/records/' + adr.id).send({ revision: adr.revision })
  const get = async (id) => (await api.get('/api/records/' + id).expect(200)).body
  expect((await api.get('/api/records').expect(200)).body.records).toEqual([])
  await expect(access(join(workspace, '.kanban/records'))).rejects.toMatchObject({ code: 'ENOENT' })
  await create({ title: 'No rationale' }).expect(422)
  await create({ title: 'Invalid', status: 'maybe', rationale: 'Testing' }).expect(422)
  const a = (
    await create({
      title: 'Store documents locally',
      rationale: 'Awaiting volume estimates.',
      body: '## Context\nMultiple worktrees.'
    }).expect(201)
  ).body
  const b = (
    await create({
      title: 'Index by name',
      status: 'adopted',
      rationale: 'Names are discoverable.',
      dependencies: [a.id]
    }).expect(201)
  ).body
  expect(a).toMatchObject({ id: 'ADR-0001', status: 'pending' })
  expect(b.id).toBe('ADR-0002')
  expect((await get(a.id)).dependents).toEqual([b.id])
  expect((await update(a, { status: 'rejected' }).expect(422)).body.error.code).toBe('RATIONALE_REQUIRED')
  await update(a, { status: 'adopted', rationale: '  ' }).expect(422)
  await update(a, { status: 'decided', rationale: 'Test' }).expect(422)
  await update(a, { id: 'ADR-9999' }).expect(400)
  for (const [dependencies, code] of [
    [[a.id], 'DEPENDENCY_CYCLE'],
    [[b.id], 'DEPENDENCY_CYCLE'],
    [['ADR-0140'], 'MISSING_DEPENDENCY']
  ]) {
    expect((await update(a, { dependencies }).expect(422)).body.error.code).toBe(code)
  }
  await update(b, { dependencies: [a.id, a.id] }).expect(422)
  expect((await remove(a).expect(409)).body.error.code).toBe('REFERENCED_RECORD')
  const updated = (await update(a, { status: 'adopted', rationale: 'The expected volume fits.' }).expect(200))
    .body
  expect((await update(a, { body: 'stale write' }).expect(409)).body.error.code).toBe('REVISION_CONFLICT')
  await remove(a).expect(409)
  const contents = parseMarkdown(await readFile(join(workspace, '.kanban/records/ADR-0001.md'), 'utf8'))
  expect(contents.metadata).toMatchObject({
    id: a.id,
    status: 'adopted',
    rationale: 'The expected volume fits.'
  })
  expect(contents.metadata).not.toHaveProperty('dependents')
  expect(contents.body).toBe(a.body)
  await remove(b).expect(204)
  await remove(updated).expect(204)
  const changes = (await api.get('/api/history').query({ type: 'record', entity_id: a.id }).expect(200)).body
    .entries
  expect(changes.map((e) => e.changes[0].action)).toEqual(['deleted', 'updated', 'created'])
  expect(changes[1].changes[0].fields).toEqual(
    expect.arrayContaining([
      { field: 'status', before: 'pending', after: 'adopted' },
      { field: 'rationale', before: 'Awaiting volume estimates.', after: 'The expected volume fits.' }
    ])
  )
})

test('offline MCP agents share durable board-local ADR numbers and attributed history', async (context) => {
  const { workspace } = await testWorkspace(context)
  const options = { global: true, home: join(workspace, 'catalog') }
  const agents = await Promise.all(
    ['Design lead', 'Reviewer'].map((name) => connectAgent(workspace, name, options))
  )
  try {
    const [first, second] = agents
    const board = await first.ok('board_create', { name: 'Platform' })
    const args = { board_id: board.board_id }
    const both = await Promise.all(
      agents.map((agent, i) =>
        agent.ok('record_create', {
          ...args,
          title: 'Option ' + i,
          rationale: 'Awaiting a benchmark.'
        })
      )
    )
    expect(both.map((adr) => adr.id).sort()).toEqual(['ADR-0001', 'ADR-0002'])
    const chosen = both.find((adr) => adr.id === 'ADR-0001')
    const rejected = await second.ok('record_update', {
      ...args,
      id: chosen.id,
      revision: chosen.revision,
      status: 'rejected',
      rationale: 'Latency exceeded the budget.'
    })
    const results = await first.ok('record_list', { ...args, query: 'latency', status: 'rejected' })
    expect(results).toMatchObject({ total: 1, records: [{ id: chosen.id }] })
    const unrelated = await first.ok('board_create', { name: 'Mobile' })
    expect((await second.ok('record_list', { board_id: unrelated.board_id })).total).toBe(0)
    expect(
      (
        await second.ok('record_create', {
          board_id: unrelated.board_id,
          title: 'Mobile storage',
          rationale: 'Under evaluation.'
        })
      ).id
    ).toBe('ADR-0001')
    const log = await first.ok('history_list', { ...args, type: 'record', entity_id: chosen.id })
    expect(log.entries[0]).toMatchObject({ source: 'mcp', actor: 'Reviewer', operation: 'record_update' })
    const last = both.find((adr) => adr.id === 'ADR-0002')
    await first.ok('record_delete', { ...args, id: last.id, revision: last.revision })
    const next = await second.ok('record_create', {
      ...args,
      title: 'New alternative',
      dependencies: [chosen.id],
      rationale: 'Still evaluating.'
    })
    expect(next.id).toBe('ADR-0003')
    expect(await first.ok('record_get', { ...args, id: chosen.id })).toMatchObject({
      revision: rejected.revision,
      dependents: [next.id]
    })
    await expect(access(join(workspace, '.kanban'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await Promise.all(agents.map((agent) => agent.close()))
  }
})

test('external ADR edits are visible after restart and malformed decision files leave Kanban tasks usable', async (context) => {
  const { workspace, start, stop } = await testWorkspace(context)
  const agent = await connectAgent(workspace, 'Architect')
  try {
    const adr = await agent.ok('record_create', {
      title: 'Durability',
      rationale: 'Pending review.',
      body: 'Initial notes.'
    })
    const path = join(workspace, '.kanban/records', adr.id + '.md')
    const source = await readFile(path, 'utf8')
    await writeFile(path, source.replace('Initial notes.', 'Edited on disk.'))
    const server = await start()
    const uri = 'mkanban://workspace/records/' + adr.id
    const resource = await agent.client.readResource({ uri })
    expect(JSON.parse(resource.contents[0].text)).toMatchObject({ id: adr.id, body: 'Edited on disk.' })
    expect((await agent.ok('history_list', { type: 'record', entity_id: adr.id })).entries[0]).toMatchObject({
      source: 'external'
    })
    const malformed = join(workspace, '.kanban/records/ADR-0002.md')
    await writeFile(malformed, 'No front matter')
    const status = await agent.ok('workspace_status')
    expect(status.diagnostics).toContainEqual(expect.objectContaining({ file: 'records/ADR-0002.md' }))
    expect((await agent.ok('task_create', { title: 'Independent task' })).title).toBe('Independent task')
    await stop(server)
    expect((await agent.ok('record_get', { id: adr.id })).body).toBe('Edited on disk.')
  } finally {
    await agent.close()
  }
})
