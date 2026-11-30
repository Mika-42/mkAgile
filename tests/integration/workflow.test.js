import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import request from 'supertest'
import { expect, test } from 'vitest'
import { liveBoard } from './workspace.js'

test('a restart preserves task revisions, board configuration, and agent instructions', async context => {
  const { api, workspace, server, start, stop, addTask, readTask } = await liveBoard(context)
  const task = await addTask('Keep me')
  await api.patch('/api/board').send({ name: 'Local planning' }).expect(200)
  const guide = join(workspace, '.kanban', 'AGENTS.md')
  await writeFile(guide, 'Custom instructions\n')
  const file = await readTask(task.id)
  await stop(server)
  const next = await start()
  const restarted = request('http://127.0.0.1:' + next.port)
  expect((await restarted.get('/api/board').expect(200)).body.name).toBe('Local planning')
  expect((await restarted.get('/api/tasks/' + task.id).expect(200)).body.revision).toBe(task.revision)
  expect(await readTask(task.id)).toBe(file)
  expect(await readFile(guide, 'utf8')).toBe('Custom instructions\n')
})

test('columns, assignments, and deletion preserve all task references', async context => {
  const { api, addAgent, addTask, task, action, taskFile } = await liveBoard(context)
  await addAgent('writer')
  await api.post('/api/board/columns').send({ id: 'triage', name: 'Triage', color: '#22aa77',
    kind: 'pending', claimable: true, wip_limit: 2 }).expect(201)
  await api.patch('/api/board/columns/triage').send({ name: 'Needs triage' }).expect(200)
  const item = await addTask('Triage this', { status: 'triage' })
  await api.patch('/api/tasks/' + item.id).send({ assignee: 'writer', revision: item.revision }).expect(200)
  expect((await task(item.id)).assignee).toBe('writer')
  await api.delete('/api/agents/writer').expect(409)
  await api.delete('/api/board/columns/triage').expect(409)
  await action(item.id, 'move', { status: 'todo', revision: (await task(item.id)).revision }).expect(200)
  await api.delete('/api/board/columns/triage').expect(204)
  await api.delete('/api/tasks/' + item.id).send({ revision: (await task(item.id)).revision }).expect(204)
  await expect(access(taskFile(item.id))).rejects.toMatchObject({ code: 'ENOENT' })
  await api.delete('/api/agents/writer').expect(204)
})

test('the review cycle checks claim credentials, records feedback, and unlocks dependents', async context => {
  const { api, addAgent, addTask, task, action } = await liveBoard(context)
  await addAgent('engineer')
  await addAgent('other')
  const build = await addTask('Implement', { assignee: 'engineer' })
  const verify = await addTask('Verify', { dependencies: [build.id] })
  await action(build.id, 'claim', { agent: 'other' }).expect(409)
  expect((await task(verify.id)).available).toBe(false)
  const first = (await action(build.id, 'claim', { agent: 'engineer' }).expect(200)).body
  const credentials = { agent: 'engineer', token: first.token }
  await action(build.id, 'renew', { ...credentials, agent: 'other' }).expect(409)
  await action(build.id, 'renew', credentials).expect(200)
  await action(build.id, 'submit', { ...credentials, notes: 'Added error handling', test_results: 'Suite passed' }).expect(200)
  const review = await task(build.id)
  expect(review.status).toBe('review')
  expect(review.claim).toBeNull()
  expect(review.body).toContain('Added error handling')
  expect(review.body).toContain('Suite passed')
  await action(build.id, 'reject', { reason: 'Cover cancellation' }).expect(200)
  expect((await task(build.id)).body).toContain('Cover cancellation')
  const second = (await action(build.id, 'claim', { agent: 'engineer' }).expect(200)).body
  await action(build.id, 'submit', { agent: 'engineer', token: second.token }).expect(200)
  await action(build.id, 'approve').expect(200)
  expect((await task(build.id)).status).toBe('done')
  expect((await task(verify.id)).available).toBe(true)
  expect((await api.get('/api/tasks/available').expect(200)).body.tasks.map(t => t.id)).toContain(verify.id)
  await api.delete('/api/tasks/' + build.id).send({ revision: (await task(build.id)).revision }).expect(409)
})

test('blocking records a reason, releases the claim, and supports explicit resolution', async context => {
  const { addAgent, addTask, action, task } = await liveBoard(context)
  await addAgent('tester')
  const { id } = await addTask('Test hardware')
  const { token } = (await action(id, 'claim', { agent: 'tester' }).expect(200)).body
  const result = await action(id, 'block', { token, agent: 'tester', reason: 'Waiting for board' }).expect(200)
  expect(result.body.blocked_reason).toBe('Waiting for board')
  expect((await task(id)).claim).toBeNull()
  await action(id, 'resolve').expect(200)
  expect((await task(id)).available).toBe(true)
})

test('cycles, missing dependencies, self dependencies and invalid dates preserve the original task', async context => {
  const { api, addTask, readTask } = await liveBoard(context)
  const a = await addTask('Foundation')
  const b = await addTask('Consumer', { dependencies: [a.id] })
  const before = await readTask(a.id)
  for (const fields of [
    { dependencies: [b.id] }, { dependencies: [a.id] }, { dependencies: ['TASK-missing'] },
    { due_date: '2026-02-30' }, { start_date: '2026-11-20', due_date: '2026-11-10' }
  ]) {
    const response = await api.patch('/api/tasks/' + a.id).send({ revision: a.revision, ...fields }).expect(422)
    expect(response.body.error.code).toBeTruthy()
    expect(await readTask(a.id)).toBe(before)
  }
})

test('WIP limits hold for claim requests affecting different tasks and agents', async context => {
  const { api, addAgent, addTask, action } = await liveBoard(context)
  await api.patch('/api/board/columns/in_progress').send({ wip_limit: 1 }).expect(200)
  await addAgent('alice')
  await addAgent('bob')
  const a = await addTask('First')
  const b = await addTask('Second')
  const results = await Promise.all([
    action(a.id, 'claim', { agent: 'alice' }),
    action(b.id, 'claim', { agent: 'bob' })
  ])
  expect(results.map(result => result.status).sort()).toEqual([200, 409])
})

test('custom templates populate new files and retain their Markdown sections', async context => {
  const { api, addTask } = await liveBoard(context)
  const body = '## Acceptance Criteria\n\n- [x] Planned\n- [ ] Reviewed\n'
  await api.post('/api/templates').send({ id: 'estimate', metadata: { type: 'research', tags: ['planning'] }, body }).expect(201)
  expect((await api.get('/api/templates/estimate').expect(200)).body.body.trim()).toBe(body.trim())
  const item = await addTask('Assess', { template: 'estimate' })
  expect(item.type).toBe('research')
  expect(item.tags).toEqual(['planning'])
  expect(item.body.trim()).toBe(body.trim())
  await api.delete('/api/templates/estimate').expect(204)
})

test('malformed external task files remain intact and appear in diagnostics alongside valid work', async context => {
  const { api, addTask, taskFile } = await liveBoard(context)
  const valid = await addTask('Healthy task')
  const path = taskFile('TASK-invalid')
  const content = '---\ntitle: [broken\n---\n'
  await writeFile(path, content)
  expect((await api.get('/api/tasks').expect(200)).body.tasks.map(t => t.id)).toContain(valid.id)
  const { diagnostics } = (await api.get('/api/workspace/diagnostics').expect(200)).body
  expect(diagnostics.some(item => item.file.includes('TASK-invalid'))).toBe(true)
  expect(await readFile(path, 'utf8')).toBe(content)
})

test('external changes to workflow metadata are diagnosed and never silently repaired', async context => {
  const { api, addTask, readTask, taskFile } = await liveBoard(context)
  const item = await addTask('Keep invalid status visible')
  const file = (await readTask(item.id)).replace(/^status:.*$/m, 'status: unknown_column')
  await writeFile(taskFile(item.id), file)
  const snapshot = (await api.get('/api/state').expect(200)).body
  expect(snapshot.diagnostics.some(d => d.file.includes(item.id))).toBe(true)
  expect(await readTask(item.id)).toBe(file)
})

test('moving between neighbors updates only the moved file when positions have room', async context => {
  const { addTask, action, readTask, task } = await liveBoard(context)
  const left = await addTask('First')
  const right = await addTask('Last')
  const moved = await addTask('Middle', { status: 'backlog' })
  const originals = await Promise.all([readTask(left.id), readTask(right.id)])
  await action(moved.id, 'move', { status: 'todo', before_id: right.id, revision: moved.revision }).expect(200)
  const current = await task(moved.id)
  expect(current.position).toBeGreaterThan(left.position)
  expect(current.position).toBeLessThan(right.position)
  expect(current.status).toBe('todo')
  expect(await Promise.all([readTask(left.id), readTask(right.id)])).toEqual(originals)
})

test('generic updates cannot overwrite the id or manufacture a claim', async context => {
  const { api, addTask, readTask } = await liveBoard(context)
  const item = await addTask('Managed fields')
  const before = await readTask(item.id)
  for (const fields of [{ id: 'TASK-changed' }, { claim: { agent_id: 'missing', token: 'invalid' } }]) {
    const { status } = await api.patch('/api/tasks/' + item.id).send({ ...fields, revision: item.revision })
    expect([400, 409, 422]).toContain(status)
    expect(await readTask(item.id)).toBe(before)
  }
})

test('HTTP mutations require a local origin and the discovered workspace identity when supplied', async context => {
  const { api, addTask, readTask } = await liveBoard(context)
  const item = await addTask('Do not overwrite')
  const before = await readTask(item.id)
  const path = '/api/tasks/' + item.id
  const change = { revision: item.revision, title: 'Changed' }
  await api.patch(path).set('Origin', 'https://example.com').send(change).expect(403)
  await api.patch(path).set('Host', 'example.com').send(change).expect(403)
  await api.patch(path).set('X-MKanban-Workspace', 'other-workspace').send(change).expect(409)
  expect(await readTask(item.id)).toBe(before)
})

test('reopening a prerequisite surfaces the violation while preserving ongoing dependent work', async context => {
  const { api, task, addTask, addAgent, action, readTask } = await liveBoard(context)
  const requirement = await addTask('Publish interface', { status: 'done' })
  const dependent = await addTask('Integrate consumer', { dependencies: [requirement.id] })
  await addAgent('integrator')
  await action(dependent.id, 'claim', { agent: 'integrator' }).expect(200)
  const claimedFile = await readTask(dependent.id)
  expect((await api.get('/api/tasks/' + requirement.id + '/dependents').expect(200)).body.dependents).toContain(dependent.id)
  expect((await api.get('/api/tasks/' + dependent.id + '/dependencies').expect(200)).body.dependencies).toEqual([requirement.id])
  await action(requirement.id, 'move', { status: 'todo', revision: requirement.revision }).expect(200)
  const affected = await task(dependent.id)
  expect(affected.warnings.length).toBeGreaterThan(0)
  expect(affected.status).toBe('in_progress')
  expect(await readTask(dependent.id)).toBe(claimedFile)
})

test('claim-next applies priority, deadline and position before claiming a task', async context => {
  const { api, addAgent, addTask } = await liveBoard(context)
  await addAgent('worker')
  await addTask('Lower priority', { priority: 'low', due_date: '2026-12-01' })
  await addTask('Later deadline', { priority: 'high', due_date: '2026-12-04' })
  const expected = await addTask('First of tied dates', { priority: 'high', due_date: '2026-12-03' })
  await addTask('Last of tied dates', { priority: 'high', due_date: '2026-12-03' })
  const { body } = await api.post('/api/tasks/claim-next').send({ agent: 'worker' }).expect(200)
  expect(body.id).toBe(expected.id)
})
