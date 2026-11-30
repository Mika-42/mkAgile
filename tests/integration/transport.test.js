import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import http from 'node:http'
import {once} from 'node:events'
import request from 'supertest'
import {createApp} from '../../server/app.js'

describe('HTTP transport', () => {
  let server, client, port, mutations
  beforeEach(async () => {
    mutations = []
    const state = {
      board: {}, agents: [{id: 'writer'}], templates: [], diagnostics: [],
      tasks: [
        {id: 'TASK-a', available: true, assignee: 'writer', dependencies: [], dependents: ['TASK-b']},
        {id: 'TASK-b', available: false, dependencies: ['TASK-a'], dependents: []}
      ]
    }
    const app = createApp({
      storage: {root: '/workspace/example'}, events: {connect() {}},
      service: {
        state: async () => state,
        async mutate(resource, action, id, input) {
          mutations.push({resource, action, id, input})
          return input
        }
      }
    })
    server = http.createServer(app).listen(0, '127.0.0.1')
    await once(server, 'listening')
    port = server.address().port
    client = request('http://127.0.0.1:' + port)
  })
  afterEach(async () => { await new Promise(resolve => server.close(resolve)) })
  it('serves task and dependency projections', async () => {
    expect((await client.get('/api/tasks/available').expect(200)).body.tasks.map(t => t.id)).toEqual(['TASK-a'])
    expect((await client.get('/api/tasks/TASK-b/dependencies').expect(200)).body.dependencies).toEqual(['TASK-a'])
    expect((await client.get('/api/agents/writer/tasks').expect(200)).body.tasks).toHaveLength(1)
    expect((await client.get('/api/tasks/missing').expect(404)).body.error.code).toBe('NOT_FOUND')
  })
  it('passes typed requests to the service and returns 204 for deletion', async () => {
    await client.post('/api/tasks/claim-next').send({agent: 'writer'}).expect(200)
    await client.delete('/api/tasks/TASK-a').send({revision: 'r'}).expect(204)
    expect(mutations).toEqual([
      {resource: 'tasks', action: 'claim-next', id: null, input: {agent: 'writer'}},
      {resource: 'tasks', action: 'delete', id: 'TASK-a', input: {revision: 'r'}}
    ])
  })
  it('checks workspace, local authority and origin before delegating', async () => {
    await client.get('/api/state').set('Host', 'example.org:' + port).expect(403)
    await client.patch('/api/board').set('Origin', 'http://localhost:12345').send({name: 'Other'}).expect(403)
    await client.post('/api/tasks').set('X-MKanban-Workspace', '/other').send({title: 'Example'}).expect(409)
    expect(mutations).toEqual([])
  })
  it('returns structured input errors without invoking mutations', async () => {
    await client.post('/api/tasks').type('form').send({title: 'Example'}).expect(415)
    expect((await client.post('/api/tasks').type('json').send('{').expect(400)).body.error.code).toBe('INVALID_JSON')
    await client.post('/api/tasks').send([]).expect(400)
    await client.post('/api/tasks').send({body: 'a'.repeat(1024 * 1024)}).expect(413)
    expect(mutations).toEqual([])
  })
})
