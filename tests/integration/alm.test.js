import { test, expect } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { connectAgent } from '../helpers/mcp.js'
import { liveBoard, testWorkspace } from './workspace.js'

test('one offline project graph feeds traceability, risk, release, context and live reporting', async (ctx) => {
  const { workspace, start } = await testWorkspace(ctx)
  const agent = await connectAgent(workspace, 'Planner')
  const call = agent.ok,
    record = (section, title, fields = {}) => call('record_create', { section, title, ...fields })
  const ref = (r) => 'record:' + r.id
  try {
    expect((await call('alm_catalog')).categories).toHaveLength(5)
    const req = await record('REQ', 'Export without a network', {
      attributes: { acceptance: 'Export with Wi-Fi off' }
    })
    const design = await record('SDD', 'Streaming export', {
      relations: [{ type: 'implements', target: ref(req) }]
    })
    const tc = await record('TC', 'Offline acceptance', {
      attributes: { expected: 'A Markdown archive' },
      relations: [{ type: 'verifies', target: ref(req) }]
    })
    const result = await record('TR', 'Release acceptance', {
      attributes: { outcome: 'passed', executed_on: '2026-09-11' },
      relations: [{ type: 'verifies', target: ref(tc) }]
    })
    const risk = await record('RISK', 'Incomplete archive', {
      attributes: { likelihood: 4, severity: 5, response: 'Check the archive manifest' }
    })
    const rel = await record('REL', 'Autumn release', {
      attributes: { version: '2.0', target_date: '2026-09-20' },
      body: 'Export support'
    })
    const feat = await record('FEAT', 'Offline export'),
      epic = await record('EPIC', 'Portability')
    const mile = await record('MILE', 'Go live', {
      attributes: { target_date: '2026-09-20' },
      references: [ref(rel)]
    })
    const del = await record('DEL', 'Signed archive', { references: [ref(rel)] })
    await call('agent_create', {
      id: 'writer',
      name: 'Writer',
      kind: 'human',
      weekly_capacity: 20,
      roles: ['developer'],
      skills: ['Markdown']
    })
    const parent = await call('task_create', { title: 'Release scope' })
    const task = await call('task_create', {
      title: 'Build archive',
      assignee: 'writer',
      effort_hours: 10,
      parent_id: parent.id,
      epic_id: epic.id,
      feature_id: feat.id,
      release_id: rel.id,
      sprint: 'September',
      lifecycle_status: 'validated',
      relations: [
        { type: 'implements', target: ref(design) },
        { type: 'mitigates', target: ref(risk) }
      ]
    })
    await call('task_move', { id: task.id, status: 'todo', revision: task.revision })
    expect(
      (
        await call('task_list', { sprint: 'September', release_id: rel.id, lifecycle_status: 'validated' })
      ).tasks.map((t) => t.id)
    ).toEqual([task.id])
    const trace = (await call('traceability_get')).requirements[0]
    expect(trace).toMatchObject({
      key: ref(req),
      architecture: [ref(design)],
      tasks: ['task:' + task.id],
      tests: [ref(tc)],
      evidence: [ref(result)],
      verified: true
    })
    await record('TR', 'Regression', {
      attributes: { outcome: 'failed', executed_on: '2026-09-12' },
      relations: [{ type: 'verifies', target: ref(tc) }]
    })
    expect(await call('dashboard_get')).toMatchObject({
      requirements: 1,
      test_covered: 1,
      verified: 0,
      critical_risks: 1,
      releases: 1
    })
    expect((await call('impact_analyze', { key: ref(req) })).affected).toContainEqual(
      expect.objectContaining({ key: 'task:' + task.id, depth: 2 })
    )
    expect((await call('context_build', { key: 'task:' + task.id })).linked).toContainEqual(
      expect.objectContaining({ key: ref(req) })
    )
    const register = await call('risk_register')
    expect(register.matrix[3][4]).toBe(1)
    expect(register.risks[0]).toMatchObject({ score: 20, mitigations: ['task:' + task.id] })
    expect((await call('release_list')).releases[0]).toMatchObject({
      version: '2.0',
      milestones: [mile.id],
      deliverables: [del.id],
      tasks: [task.id],
      notes: 'Export support'
    })
    expect((await call('resource_workload')).resources[0]).toMatchObject({ kind: 'human', load_percent: 50 })
    expect((await call('project_graph')).orphans).not.toContain('task:' + task.id)
    const running = await start()
    expect(await (await fetch('http://127.0.0.1:' + running.port + '/api/alm/traceability')).json()).toEqual(
      await call('traceability_get')
    )
  } finally {
    await agent.close()
  }
}, 30000)

test('board credentials, reservations, document separation, history and immutable baselines', async (ctx) => {
  const { api, workspace } = await liveBoard(ctx)
  const agent = await connectAgent(workspace)
  const auth = {}
  const code = async (name, args) => (await agent.call(name, args)).structuredContent.error?.code
  try {
    for (const [id, roles, permissions] of [
      ['author', ['author', 'developer'], ['read', 'write']],
      ['dev', ['developer'], ['read', 'write']],
      ['reviewer', ['reviewer', 'approver'], ['read', 'write', 'review', 'approve']],
      ['boss', ['approver', 'manager'], ['read', 'write', 'manage', 'approve']],
      ['reader', [], ['read']]
    ]) {
      await api.post('/api/agents').send({ id, name: id, roles, permissions }).expect(201)
      auth[id] = (
        await api
          .post('/api/alm/agents/' + id + '/credential')
          .send({})
          .expect(200)
      ).body.credential
    }
    await api
      .post('/api/records')
      .send({
        section: 'RULE',
        title: 'Label incoming work',
        status: 'published',
        attributes: { event: 'task.create', action: 'add_tag', value: 'triage', enabled: true }
      })
      .expect(201)
    await api
      .patch('/api/alm/configure')
      .send({ require_credentials: true, separate_approval: true })
      .expect(200)
    const call = (name, args = {}, who = 'author') => agent.ok(name, { ...args, credential: auth[who] })
    expect(await code('record_list', {})).toBe('AGENT_CREDENTIAL_REQUIRED')
    expect(await code('task_create', { title: 'Unauthorized', credential: auth.reader })).toBe(
      'PERMISSION_DENIED'
    )
    const task = await call('task_create', { title: 'Worker lease', status: 'todo' })
    expect(task.tags).toEqual(['triage'])
    expect(await code('task_claim', { id: task.id, agent: 'author', credential: auth.author })).toBe(
      'SEPARATION_REQUIRED'
    )
    expect(await code('claim_next', { agent: 'author', credential: auth.author })).toBe('NO_AVAILABLE_TASK')
    expect(await code('task_claim', { id: task.id, agent: 'reviewer', credential: auth.reviewer })).toBe(
      'ROLE_REQUIRED'
    )
    const claim = await call('task_claim', { id: task.id, agent: 'dev' }, 'dev')
    expect(
      await code('task_update', {
        credential: auth.reviewer,
        id: task.id,
        revision: claim.revision,
        title: 'Busy'
      })
    ).toBe('RESERVATION_REQUIRED')
    await call('task_submit', { id: task.id, token: claim.token }, 'dev')
    expect(await code('task_approve', { id: task.id, credential: auth.boss })).toBe('REVIEW_REQUIRED')
    await call('task_review', { id: task.id, reason: 'Validated the implementation and tests.' }, 'reviewer')
    expect(await code('task_approve', { id: task.id, credential: auth.reviewer })).toBe('SEPARATION_REQUIRED')
    expect(await call('task_approve', { id: task.id }, 'boss')).toMatchObject({
      creator: 'author',
      developer: 'dev',
      reviewed_by: 'reviewer',
      approved_by: 'boss'
    })
    const doc = await call('record_create', {
      section: 'SDD',
      title: 'Export',
      body: 'Version one',
      as_actor: 'boss'
    })
    expect(doc.control.creator).toBe('author')
    const updated = await call('record_update', {
      id: doc.id,
      revision: doc.revision,
      body: 'Version two',
      change_reason: 'Review feedback'
    })
    expect(
      (await call('document_compare', { key: 'record:' + doc.id, from: doc.revision })).fields
    ).toContainEqual({ field: 'body', before: 'Version one', after: 'Version two' })
    const submitted = await call('document_submit', {
      id: doc.id,
      revision: updated.revision,
      reason: 'Ready for review'
    })
    expect(
      await code('record_update', {
        id: doc.id,
        revision: submitted.revision,
        body: 'locked',
        credential: auth.author
      })
    ).toBe('DOCUMENT_LOCKED')
    expect(
      await code('document_review', {
        id: doc.id,
        revision: submitted.revision,
        reason: 'Self review',
        credential: auth.author
      })
    ).toBe('PERMISSION_DENIED')
    const reviewed = await call(
      'document_review',
      { id: doc.id, revision: submitted.revision, reason: 'Verified design' },
      'reviewer'
    )
    const approved = await call(
      'document_approve',
      { id: doc.id, revision: reviewed.revision, reason: 'Independent signoff' },
      'boss'
    )
    expect(approved).toMatchObject({
      status: 'published',
      control: { creator: 'author', reviewer: 'reviewer', approver: 'boss' }
    })
    const baseline = await call('baseline_create', { title: 'Signoff', keys: ['record:' + doc.id] }, 'boss')
    expect(baseline.pins).toEqual([{ key: 'record:' + doc.id, revision: approved.revision }])
    expect(
      await code('record_delete', { id: baseline.id, revision: baseline.revision, credential: auth.boss })
    ).toBe('IMMUTABLE_BASELINE')
    expect(
      (await call('history_list', { actor: 'author', type: 'record', entity_id: doc.id })).entries.some(
        (e) => e.reason === 'Review feedback'
      )
    ).toBe(true)
    const newer = (await api.post('/api/alm/agents/reader/credential').send({}).expect(200)).body.credential
    expect(await code('record_list', { credential: auth.reader })).toBe('AGENT_CREDENTIAL_REQUIRED')
    expect((await agent.ok('record_list', { credential: newer })).total).toBeGreaterThan(0)
    expect(JSON.stringify((await api.get('/api/state')).body)).not.toContain('credential_hash')
  } finally {
    await agent.close()
  }
}, 30000)

test('controlled publication validates a workflow rule before it can affect other writes', async (ctx) => {
  const { api } = await liveBoard(ctx)
  await api.patch('/api/alm/configure').send({ separate_approval: true }).expect(200)
  const rule = (
    await api
      .post('/api/records')
      .set('X-MKanban-Actor', 'planner')
      .send({
        section: 'RULE',
        title: 'Link new tasks',
        attributes: { event: 'task.create', action: 'add_reference', value: 'record:REQ-9999', enabled: true }
      })
      .expect(201)
  ).body
  const step = (name, actor, revision) =>
    api
      .post('/api/records/' + rule.id + '/' + name)
      .set('X-MKanban-Actor', actor)
      .send({ revision, reason: 'Check the referenced requirement' })
  const submitted = (await step('submit', 'planner', rule.revision).expect(200)).body
  const reviewed = (await step('review', 'reviewer', submitted.revision).expect(200)).body
  const response = await step('approve', 'approver', reviewed.revision).expect(422)
  expect(response.body.error.code).toBe('INVALID_REFERENCE')
  expect((await api.get('/api/records/' + rule.id)).body.status).toBe('draft')
  await api.post('/api/tasks').send({ title: 'New work' }).expect(201)
})

test('projects share a live standard and configure independent modules, compliance and portfolio dependencies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alm-portfolio-')),
    client = await connectAgent(root, 'Planner', { global: true, home: join(root, 'catalog') })
  const call = client.ok
  try {
    const p = await call('project_create', { name: 'Platform' }),
      q = await call('project_create', { name: 'Delivery' })
    const a = await call('board_create', { name: 'Standards', project_id: p.project_id }),
      b = await call('board_create', { name: 'Product', project_id: q.project_id })
    const src = (name, args = {}) => call(name, { board_id: a.board_id, ...args }),
      dest = (name, args = {}) => call(name, { board_id: b.board_id, ...args })
    const standard = await src('record_create', {
      section: 'ISO',
      title: 'Applicable guidance',
      body: 'Original'
    })
    const pointer = await src('standard_share', { id: standard.id })
    expect((await dest('standard_list')).standards[0]).toMatchObject({
      id: pointer.id,
      revision: standard.revision,
      body: 'Original'
    })
    const evidence = await dest('record_create', { section: 'EVID', title: 'Verification log' })
    const clause = await dest('record_create', {
      section: 'COMPL',
      title: 'Evidence retained',
      attributes: { applicability: 'applicable', assessment: 'compliant' },
      relations: [
        { type: 'derives_from', target: 'standard:' + pointer.id },
        { type: 'references', target: 'record:' + evidence.id }
      ]
    })
    expect((await dest('compliance_get')).requirements[0]).toMatchObject({
      id: clause.id,
      standards: ['standard:' + pointer.id],
      evidence: ['record:' + evidence.id]
    })
    await src('record_update', { id: standard.id, revision: standard.revision, body: 'Revised' })
    expect((await dest('standard_list')).standards[0].body).toBe('Revised')
    await call('project_configure', {
      project_id: q.project_id,
      modules: { risks: false },
      dependencies: [p.project_id]
    })
    expect((await client.call('risk_register', { board_id: b.board_id })).structuredContent.error.code).toBe(
      'MODULE_DISABLED'
    )
    expect((await src('risk_register')).risks).toEqual([])
    expect(
      (await call('portfolio_get')).projects.find((proj) => proj.project_id === q.project_id).dependencies
    ).toEqual([p.project_id])
    expect(
      (await client.call('project_configure', { project_id: p.project_id, dependencies: [q.project_id] }))
        .structuredContent.error.code
    ).toBe('DEPENDENCY_CYCLE')
  } finally {
    await client.close()
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
