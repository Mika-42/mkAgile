import { test, expect } from 'vitest'
import { mkdtemp, mkdir, readFile, access, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import request from 'supertest'
import { startServer } from '../../server/index.js'
import { createCatalog } from '../../server/catalog.js'
import { connectAgent } from '../helpers/mcp.js'

test('the project library groups existing and new boards, keeps their files and opens the correct live workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mkanban-library-'))
  const home = join(root, 'catalog'),
    existing = join(root, 'checkout')
  await mkdir(existing)
  const catalog = createCatalog(home)
  const owner = await startServer(existing, { port: 0, catalog })
  let portal = await startServer(null, { port: 0, catalog })
  const agent = await connectAgent(root, 'Planner', { global: true, home })
  const api = () => request('http://127.0.0.1:' + portal.port)
  const createProject = async (name) =>
    (await api().post('/api/library/projects').send({ name }).expect(201)).body
  const createBoard = async (group, name) =>
    (await api().post('/api/library/boards').send({ project_id: group, name }).expect(201)).body
  const library = async () => (await api().get('/api/library').expect(200)).body
  try {
    expect((await library()).boards).toMatchObject([{ name: 'checkout', project_id: null }])
    const [one, two] = await Promise.all([createProject('Delivery'), createProject('Research')])
    await api()
      .patch('/api/library/projects/' + one.project_id)
      .send({ name: 'Research' })
      .expect(409)
    await api().post('/api/library/projects').send({ name: '  ' }).expect(422)
    const [a, retry, b] = await Promise.all([
      createBoard(one.project_id, 'Planning'),
      createBoard(one.project_id, 'Planning'),
      createBoard(two.project_id, 'Planning')
    ])
    expect(a.board_id).toBe(retry.board_id)
    expect(a.board_id).not.toBe(b.board_id)
    const scoped = '/api/b/' + a.board_id
    const independent = '/api/b/' + b.board_id
    await expect(access(join(a.workspace, '.kanban/runtime/owner.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    const card = (
      await api()
        .post(scoped + '/tasks')
        .set('X-MKanban-Source', 'web')
        .send({ title: 'One project only' })
        .expect(201)
    ).body
    expect(
      (
        await api()
          .get(independent + '/tasks')
          .expect(200)
      ).body.tasks
    ).toEqual([])
    await api()
      .post(scoped + '/tasks')
      .set('X-MKanban-Board', b.board_id)
      .send({ title: 'Wrong board' })
      .expect(409)
    const current = (await library()).boards.find((entry) => entry.workspace === existing)
    const ownerInfo = (
      await api()
        .get('/api/b/' + current.board_id + '/workspace')
        .expect(200)
    ).body
    expect(ownerInfo.mcp_url).toBe('http://127.0.0.1:' + owner.port + '/mcp')
    expect((await agent.ok('task_get', { board_id: a.board_id, id: card.id })).title).toBe(card.title)
    await api()
      .patch('/api/library/boards/' + a.board_id)
      .set('X-MKanban-Source', 'web')
      .set('X-MKanban-Actor', 'Mika')
      .send({ name: 'Milestones' })
      .expect(200)
    expect(
      (await agent.ok('board_resolve', { reference: 'Milestones', project_id: one.project_id })).board_id
    ).toBe(a.board_id)
    expect(
      (await agent.ok('history_list', { board_id: a.board_id, type: 'board', actor: 'Mika' })).entries[0]
        .source
    ).toBe('web')
    await agent.ok('board_set_project', { board_id: current.board_id, project_id: two.project_id })
    await agent.ok('project_update', { project_id: one.project_id, name: 'Release' })
    expect((await library()).projects.find((p) => p.project_id === one.project_id).name).toBe('Release')
    const projectHistory = await agent.ok('project_history', { limit: 1 })
    expect(projectHistory.entries[0]).toMatchObject({
      operation: 'project.update',
      actor: 'Planner',
      label: 'Release',
      changes: { name: { before: 'Delivery', after: 'Release' } }
    })
    expect(
      (
        await api()
          .get('/api/library/history?before=' + projectHistory.next_before)
          .expect(200)
      ).body.entries[0].revision
    ).toBeLessThan(projectHistory.entries[0].revision)
    await api()
      .delete('/api/library/projects/' + one.project_id)
      .expect(204)
    expect((await library()).boards.find((x) => x.board_id === a.board_id).project_id).toBeNull()
    await agent.ok('board_archive', { board_id: a.board_id })
    expect((await agent.ok('board_list')).boards.some((x) => x.board_id === a.board_id)).toBe(false)
    expect(
      (
        await api()
          .get(scoped + '/state')
          .expect(409)
      ).body.error.code
    ).toBe('BOARD_ARCHIVED')
    await agent.ok('board_restore', { board_id: a.board_id })
    expect(
      (
        await api()
          .get(scoped + '/tasks/' + card.id)
          .expect(200)
      ).body.title
    ).toBe(card.title)
    await portal.close()
    await expect(access(join(a.workspace, '.kanban/runtime/owner.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    expect((await fetch('http://127.0.0.1:' + owner.port + '/api/workspace')).status).toBe(200)
    portal = await startServer(null, { port: 0, catalog: createCatalog(home) })
    expect((await library()).projects).toMatchObject([{ project_id: two.project_id }])
    expect((await library()).boards).toHaveLength(3)
    expect(await readFile(join(a.workspace, '.kanban/tasks', card.id + '.md'), 'utf8')).toContain(card.title)
  } finally {
    await agent.close()
    await portal.close()
    await owner.close()
    await rm(root, { recursive: true, force: true })
  }
}, 30000)

test('mkanban projects opens an empty library without creating a board in the working directory', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'mkanban-library-cli-'))
  const bin = fileURLToPath(new URL('../../bin/mkanban.js', import.meta.url))
  const child = spawn(process.execPath, [bin, 'projects', '--port', '0', '--no-open', '--json'], {
    cwd,
    env: { ...process.env, MKANBAN_HOME: join(cwd, 'catalog') },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  const exit = once(child, 'exit')
  try {
    const [line] = await once(child.stdout, 'data')
    const { url } = JSON.parse(line)
    expect(new URL(url).hash).toBe('#/projects')
    const response = await fetch(new URL('/api/library', url))
    expect(await response.json()).toMatchObject({ projects: [], boards: [] })
    await expect(access(join(cwd, '.kanban'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    child.kill()
    await exit
    await rm(cwd, { recursive: true, force: true })
  }
})
