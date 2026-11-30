import { writeFile } from 'node:fs/promises'
import matter from 'gray-matter'
import { expect, test } from 'vitest'
import { liveBoard, testWorkspace } from './workspace.js'

test('A: exactly one of 100 simultaneous claim requests reserves the task', async context => {
  const { addAgent, addTask, action, readTask, api } = await liveBoard(context)
  await addAgent('worker')
  const { id } = await addTask('Implement the parser')
  const results = await Promise.all(Array.from({ length: 100 }, () => action(id, 'claim', { agent: 'worker' })))
  const winners = results.filter(r => r.status === 200)
  expect(winners).toHaveLength(1)
  expect(results.filter(r => r.status === 409)).toHaveLength(99)
  const persisted = matter(await readTask(id)).data
  expect(persisted.claim.agent_id).toBe('worker')
  expect(persisted.claim.token).toBe(winners[0].body.token)
  expect(persisted.status).toBe('in_progress')
  const listing = await api.get('/api/tasks').expect(200)
  expect(listing.text).not.toContain(persisted.claim.token)
}, 30000)

test('B: two independent tasks can be claimed concurrently by different agents', async context => {
  const { addAgent, addTask, action, readTask } = await liveBoard(context)
  for (const id of ['designer', 'tester']) await addAgent(id)
  const one = await addTask('Design')
  const two = await addTask('Test')
  await Promise.all([
    action(one.id, 'claim', { agent: 'designer' }).expect(200),
    action(two.id, 'claim', { agent: 'tester' }).expect(200)
  ])
  expect(matter(await readTask(one.id)).data.claim.agent_id).toBe('designer')
  expect(matter(await readTask(two.id)).data.claim.agent_id).toBe('tester')
})

test('C: incomplete dependencies prevent claims and preserve the exact file', async context => {
  const { addAgent, addTask, action, readTask } = await liveBoard(context)
  await addAgent('tester')
  const build = await addTask('Build')
  const check = await addTask('Check', { dependencies: [build.id] })
  const original = await readTask(check.id)
  await action(check.id, 'claim', { agent: 'tester' }).expect(409)
  expect(await readTask(check.id)).toBe(original)
})

test('D: the agent limit holds across concurrent requests for different tasks', async context => {
  const { addAgent, addTask, action, readTask } = await liveBoard(context)
  await addAgent('tester', 1)
  const ids = [(await addTask('Linux')).id, (await addTask('Windows')).id]
  const results = await Promise.all(ids.map(id => action(id, 'claim', { agent: 'tester' })))
  expect(results.map(r => r.status).sort()).toEqual([200, 409])
  const data = await Promise.all(ids.map(async id => matter(await readTask(id)).data))
  expect(data.filter(task => task.claim)).toHaveLength(1)
})

test('E: two edits of one revision produce one persisted winner and one conflict', async context => {
  const { api, addTask, readTask } = await liveBoard(context)
  const { id, revision } = await addTask('Shared draft')
  const results = await Promise.all(['First edit', 'Second edit'].map(title =>
    api.patch('/api/tasks/' + id).send({ title, revision })))
  expect(results.map(r => r.status).sort()).toEqual([200, 409])
  const winner = results.find(r => r.status === 200).body
  expect(winner.revision).not.toBe(revision)
  expect(matter(await readTask(id)).data.title).toBe(winner.title)
})

test('F: recovery of an expired lease invalidates its token across a second claim', async context => {
  const { addAgent, addTask, action, readTask, taskFile, task } = await liveBoard(context)
  await addAgent('tester')
  const { id } = await addTask('Verify recovery')
  const first = (await action(id, 'claim', { agent: 'tester' }).expect(200)).body
  // Inject an already expired lease through the canonical task file.
  const file = matter(await readTask(id))
  file.data.claim.claimed_at = '2020-01-01T08:00:00Z'
  file.data.claim.expires_at = '2020-01-01T09:00:00Z'
  await writeFile(taskFile(id), matter.stringify(file.content, file.data))
  expect((await task(id)).expired).toBe(true)
  await action(id, 'claim', { agent: 'tester' }).expect(409)
  await action(id, 'recover', {}).expect(200)
  const next = (await action(id, 'claim', { agent: 'tester' }).expect(200)).body
  expect(next.token).not.toBe(first.token)
  const reserved = await readTask(id)
  await action(id, 'submit', { agent: 'tester', token: first.token }).expect(409)
  expect(await readTask(id)).toBe(reserved)
})

test('G: simultaneous server startups grant ownership to exactly one instance', async context => {
  const { start, stop } = await testWorkspace(context)
  const attempts = await Promise.allSettled([start(), start()])
  const owners = attempts.filter(attempt => attempt.status === 'fulfilled')
  expect(owners).toHaveLength(1)
  expect(attempts.filter(attempt => attempt.status === 'rejected')).toHaveLength(1)
  await stop(owners[0].value)
  expect((await start()).port).toBeGreaterThan(0)
})
