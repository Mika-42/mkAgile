import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { startServer } from '../../server/index.js'

export async function testWorkspace(context) {
  const workspace = await mkdtemp(join(tmpdir(), 'mkanban-api-'))
  const running = new Set()
  context.onTestFinished(async () => {
    try {
      for (const server of running) await server.close()
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
  async function start() {
    const server = await startServer(workspace, { port: 0 })
    running.add(server)
    return server
  }
  async function stop(server) {
    await server.close()
    running.delete(server)
  }
  return { workspace, start, stop }
}

export async function liveBoard(context) {
  const fixture = await testWorkspace(context)
  const server = await fixture.start()
  const base = 'http://127.0.0.1:' + server.port
  const api = request(base)
  const taskFile = id => join(fixture.workspace, '.kanban', 'tasks', id + '.md')
  async function addAgent(id, limit = 1) {
    return (await api.post('/api/agents')
      .send({ id, name: id, max_concurrent_tasks: limit }).expect(201)).body
  }
  async function addTask(title, extra = {}) {
    return (await api.post('/api/tasks').send({ title, status: 'todo', ...extra }).expect(201)).body
  }
  function action(id, name, fields = {}) {
    return api.post('/api/tasks/' + id + '/' + name).send(fields)
  }
  async function task(id) {
    return (await api.get('/api/tasks/' + id).expect(200)).body
  }
  return { ...fixture, server, api, base, addAgent, addTask, action, task, taskFile,
    readTask: id => readFile(taskFile(id), 'utf8') }
}
