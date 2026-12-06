import { test, expect } from 'vitest'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { testWorkspace } from './workspace.js'
import { connectAgent } from '../helpers/mcp.js'

test('named boards share sections, typed links, column moves, schedules and JSON over offline and live MCP', async (context) => {
  const { workspace, start, stop } = await testWorkspace(context)
  const agent = await connectAgent(workspace, 'Mia')
  try {
    const { board_id } = await agent.ok('workspace_status')
    const call = (name, args = {}) => agent.ok(name, { ...args, board_id })
    const code = async (name, args) =>
      (await agent.call(name, { ...args, board_id })).structuredContent.error?.code
    expect((await call('record_section_list')).sections.map((s) => s.id)).toEqual(expect.arrayContaining(['ADR','SAD','SDD','SRS','REQ','TC','RISK','ISO','KB']))
    await call('record_section_create', { id: 'RFC', name: 'Proposals' })
    await call('record_section_update', { id: 'RFC', name: 'Requests for comments' })
    const adr = await call('record_create', {
      title: 'Embedded storage',
      rationale: 'Can run offline.',
      status: 'rejected'
    })
    const sad = await call('record_create', {
      section: 'SAD',
      title: 'System context',
      dependencies: [adr.id]
    })
    const rfc = await call('record_create', { section: 'RFC', title: 'Explore indexing' })
    expect([adr.id, sad.id, rfc.id]).toEqual(['ADR-0001', 'SAD-0001', 'RFC-0001'])
    expect(sad.status).toBe('draft')
    expect(await code('record_update', { id: sad.id, revision: sad.revision, status: 'adopted' })).toBe(
      'INVALID_METADATA'
    )
    expect(await code('record_section_delete', { id: 'RFC' })).toBe('SECTION_NOT_EMPTY')
    await call('record_delete', { id: rfc.id, revision: rfc.revision })
    await call('record_section_delete', { id: 'RFC' })
    await call('record_section_create', { id: 'RFC', name: 'Proposals' })
    expect((await call('record_create', { section: 'RFC', title: 'Second proposal' })).id).toBe('RFC-0002')
    const prereq = await call('task_create', { title: 'Prepare', story_points: 3 })
    const task = await call('task_create', {
      title: 'Build',
      story_points: 5,
      dependencies: [prereq.id],
      references: ['record:' + sad.id],
      body: '[[ADR-0001]] and [context][sad].\n\n[sad]: ../records/SAD-0001.md\n\n`[[template:bug]]`\n\n~~~\n[[template:feature]]\n~~~\n\n[missing](../records/SAD-4040.md)'
    })
    await call('record_update', {
      id: sad.id,
      revision: sad.revision,
      status: 'published',
      references: ['task:' + prereq.id, 'guide:AGENTS']
    })
    expect(
      await code('task_update', { id: task.id, revision: task.revision, references: ['task:' + task.id] })
    ).toBe('INVALID_REFERENCE')
    expect(
      await code('record_delete', {
        id: sad.id,
        revision: (await call('record_get', { id: sad.id })).revision
      })
    ).toBe('REFERENCED_DOCUMENT')
    const scheduled = await call('task_schedule', {
      id: task.id,
      revision: task.revision,
      start_date: '2026-10-01',
      due_date: '2026-10-03'
    })
    expect((await call('gantt_get')).scheduled).toMatchObject([
      { id: task.id, revision: scheduled.revision, dependencies: [prereq.id] }
    ])
    expect((await call('record_list', { section: 'SAD', query: 'context' })).total).toBe(1)
    const col = await call('column_create', { name: 'Integration' })
    await call('column_update', { id: col.id, name: 'Integration review' })
    await call('column_move', { id: col.id, before_id: 'backlog' })
    expect((await call('column_list')).columns[0].id).toBe(col.id)
    expect((await call('column_get', { id: col.id })).name).toBe('Integration review')
    await call('column_delete', { id: col.id })
    const graph = await call('project_graph')
    expect(graph).toMatchObject({ schema_version: 1, board_id })
    expect(graph.nodes).toContainEqual(expect.objectContaining({ key: 'task:' + task.id, blocked: true }))
    expect(graph.nodes).toContainEqual(
      expect.objectContaining({ key: 'record:ADR-0001', status: 'rejected' })
    )
    expect(graph.edges.filter((e) => e.source === 'task:' + task.id)).toEqual(
      expect.arrayContaining([
        {
          source: 'task:' + task.id,
          target: 'task:' + prereq.id,
          relation: 'depends_on',
          origins: ['metadata']
        },
        {
          source: 'task:' + task.id,
          target: 'record:SAD-0001',
          relation: 'references',
          origins: ['metadata', 'markdown']
        },
        {
          source: 'task:' + task.id,
          target: 'record:ADR-0001',
          relation: 'references',
          origins: ['markdown']
        }
      ])
    )
    expect(graph.edges.filter((e) => e.source === 'task:' + task.id)).toHaveLength(3)
    expect(graph.unresolved.map((e) => e.target)).toEqual(['record:SAD-4040'])
    expect((await call('progress_get', { unit: 'points' })).series.at(-1)).toMatchObject({
      scope: 8,
      completed: 0,
      remaining: 8
    })
    expect(
      (await call('history_list', { type: 'section', entity_id: 'RFC' })).entries.some(
        (e) => e.actor === 'Mia'
      )
    ).toBe(true)
    const server = await start()
    const base = 'http://127.0.0.1:' + server.port + '/api/'
    expect(await (await fetch(base + 'graph')).json()).toEqual(graph)
    expect(
      JSON.parse((await agent.client.readResource({ uri: 'mkanban://workspace/graph' })).contents[0].text)
    ).toEqual(graph)
    expect((await call('project_graph')).edges).toEqual(graph.edges)
    const guide = join(workspace, '.kanban', 'AGENTS.md')
    await writeFile(guide, (await readFile(guide, 'utf8')) + '\nUse [[SAD-0001]].\n')
    await expect
      .poll(
        async () => (await call('history_list', { type: 'guide', entity_id: 'AGENTS' })).entries[0].source
      )
      .toBe('external')
    expect((await call('project_graph')).edges).toContainEqual({
      source: 'guide:AGENTS',
      target: 'record:SAD-0001',
      relation: 'references',
      origins: ['markdown']
    })
    await call('task_move', { id: prereq.id, revision: prereq.revision, status: 'done' })
    expect((await (await fetch(base + 'progress?unit=points')).json()).series.at(-1)).toMatchObject({
      scope: 8,
      completed: 3,
      remaining: 5
    })
    expect((await call('project_graph')).nodes.find((n) => n.id === task.id).blocked).toBe(false)
    expect((await (await fetch(base + 'gantt')).json()).scheduled[0].id).toBe(task.id)
    await stop(server)
    expect((await call('progress_get', { unit: 'points' })).series.at(-1).completed).toBe(3)
  } finally {
    await agent.close()
  }
})

test('old ADR files without a section or references keep their ID, status and revision on discovery', async (context) => {
  const { workspace, start, stop } = await testWorkspace(context)
  const server = await start()
  const original = await server.service.mutate('records', 'create', null, {
    title: 'Original decision',
    rationale: 'Existing project.'
  })
  await stop(server)
  const file = join(workspace, '.kanban', 'records', original.id + '.md')
  const contents = (await readFile(file, 'utf8')).replace(/^section:.*\n/m, '')
  await writeFile(file, contents)
  const agent = await connectAgent(workspace)
  try {
    const old = await agent.ok('record_get', { id: original.id })
    expect(old).toMatchObject({ section: 'ADR', status: 'pending', title: original.title })
    expect(await readFile(file, 'utf8')).toBe(contents)
    const updated = await agent.ok('record_update', { id: old.id, revision: old.revision, title: 'Edited' })
    expect(updated).toMatchObject({ id: old.id, section: 'ADR' })
    expect((await agent.ok('record_create', { section: 'SAD', title: 'Architecture' })).id).toBe('SAD-0001')
  } finally {
    await agent.close()
  }
})

test('an older board inherits SRS and keeps its custom SDD metadata, documents and history', async (context) => {
  const { workspace, start, stop } = await testWorkspace(context)
  const server = await start()
  const board = (await server.storage.snapshot()).board
  const customDesign = { id: 'SDD', name: 'Team designs', description: 'Design review notes.' }
  const savedSections = [
    { id: 'ADR', name: 'Team decisions', description: '' },
    { id: 'SAD', name: 'Architecture', description: '' },
    { id: 'RFC', name: 'Proposals', description: '' },
    customDesign
  ]
  await server.storage.writeBoard({ ...board, record_sections: savedSections })
  const oldDesign = await server.service.mutate('records', 'create', null, {
    section: 'SDD',
    title: 'Search index',
    body: '## Inverted index'
  })
  await stop(server)
  const base = join(workspace, '.kanban')
  const boardFile = join(base, 'board.json')
  const originalBoard = await readFile(boardFile, 'utf8')
  // Reproduce journal snapshots written when SDD was a custom section and SRS was absent.
  const history = join(base, 'history')
  for (const file of (await readdir(history)).filter(name => name.endsWith('.board.json'))) {
    const path = join(history, file)
    const entry = JSON.parse(await readFile(path, 'utf8'))
    delete entry.version.builtin_sections
    entry.version.items = entry.version.items.filter(item =>
      item.type !== 'section' || (item.id !== 'SRS' && (item.id !== 'SDD' || item.fields.name === customDesign.name))
    )
    await writeFile(path, JSON.stringify(entry))
  }

  const agent = await connectAgent(workspace, 'Mia')
  try {
    const { sections } = await agent.ok('record_section_list')
    const restored = sections.filter(s => ['ADR','SAD','RFC','SDD','SRS'].includes(s.id))
    expect(restored.map(s => s.id)).toEqual(['ADR', 'SAD', 'RFC', 'SDD', 'SRS'])
    expect(restored).toMatchObject([
      ...savedSections, { id: 'SRS', count: 0, statuses: ['draft', 'published', 'archived'] }
    ])
    expect(await agent.ok('record_get', { id: oldDesign.id })).toMatchObject({
      revision: oldDesign.revision, body: oldDesign.body
    })
    expect(await readFile(boardFile, 'utf8')).toBe(originalBoard)
    const { entries } = await agent.ok('history_list', { type: 'section', entity_id: 'SDD' })
    expect(entries.flatMap(e => e.changes).find(c => c.id === 'SDD')).toMatchObject({
      action: 'created', label: 'Team designs'
    })
    expect((await agent.call('record_section_delete', { id: 'SRS' })).structuredContent.error.code).toBe('BUILTIN_SECTION')

    await agent.ok('record_section_update', { id: 'SRS', name: 'Product requirements' })
    const edit = (await agent.ok('history_list', { type: 'section', entity_id: 'SRS', actor: 'Mia' })).entries[0]
    expect(edit.changes).toEqual([expect.objectContaining({
      id: 'SRS',
      action: 'updated',
      fields: [{ field: 'name', before: 'Software requirements specifications', after: 'Product requirements' }]
    })])
    const spec = await agent.ok('record_create', { section: 'SRS', title: 'Find by title' })
    const next = await agent.ok('record_create', { section: 'SDD', title: 'Title matching', dependencies: [spec.id] })
    expect([spec.id, next.id]).toEqual(['SRS-0001', 'SDD-0002'])
    expect((await agent.ok('record_get', { id: spec.id })).dependents).toEqual([next.id])
    expect(await readFile(join(base, 'records', 'SRS-0001.md'), 'utf8')).toContain('Find by title')
    expect(JSON.parse(await readFile(boardFile, 'utf8')).record_sections.filter(s => restored.some(r => r.id === s.id))).toMatchObject([
      ...savedSections, { id: 'SRS', name: 'Product requirements' }
    ])
  } finally {
    await agent.close()
  }
})
