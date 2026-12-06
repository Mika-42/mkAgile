import { createCatalog } from './catalog.js'
import { validateModules } from './alm-catalog.js'
import { validateAttributes, validateRelations, requireAlm } from './alm-validation.js'
import { enabledModules, fieldDefaults, sectionModule, taskDimensions } from '../shared/alm.js'
import { authorizeTool, issueCredential, ensureModule, applyRules, validateRule, documentAction, validateTaskDimensions } from './alm-control.js'
import { readAlmReport } from './alm-reports.js'
import { randomUUID } from 'node:crypto'
import { applyPlan } from './plan.js'
import { workspaceTools } from './mcp-tools.js'
import { attribution, entityTarget, operation } from './activity.js'
import { compareAvailable, comparePosition, dependencyGraph, describeState, publicTask } from './graph.js'
import { validateRecord } from './filesystem/metadata.js'
import { projectNetwork, checkReferences, requireNoReferences } from './project-network.js'
import { recordIdPattern, sectionsFor, sectionOf, defaultSections } from '../shared/records.js'

function fail(status, code, message, details) {
  throw Object.assign(new Error(message), { status, code, details })
}

function entity(list, id, type) {
  const found = list.find(item => item.id === id)
  if (!found) fail(404, 'NOT_FOUND', `${type} '${id}' does not exist.`)
  return found
}

function allowFields(input, fields) {
  for (const key of Object.keys(input)) {
    if (!fields.includes(key)) fail(400, 'UNKNOWN_FIELD', `Cannot set '${key}' in this operation.`)
  }
}

const editable = ['title', 'type', 'priority', 'status', 'assignee', 'story_points', 'start_date', 'due_date',
  'dependencies', 'references', 'relations', 'tags', ...taskDimensions, 'actual_start', 'actual_finish', 'effort_hours', 'body', 'blocked_reason']
const managed = ['id', 'claim', 'position', 'created_at', 'updated_at', 'revision', 'available', 'blocked',
  'expired', 'criteria', 'progress', 'warnings', 'dependents','creator','developer','submitted_by','reviewed_by','review_reason','approved_by','applied_rules','blocking_sources','schedule_dependencies']

function requireRevision(document, revision, kind = 'task') {
  if (typeof revision !== 'string' || !revision) fail(400, 'REVISION_REQUIRED', 'Supply the current ' + kind + ' revision.')
  if (document.revision !== revision) fail(409, 'REVISION_CONFLICT', 'The ' + kind + ' has changed. Read it again before updating.')
}

function columnHasRoom(raw, column, taskId) {
  return column.wip_limit == null || raw.tasks.filter(t => t.status === column.id && t.id !== taskId).length < column.wip_limit
}

function requireRoom(raw, column, taskId) {
  if (!columnHasRoom(raw, column, taskId)) fail(409, 'WIP_LIMIT', `Column '${column.name}' is at its WIP limit.`)
}

function requireUnclaimed(task) {
  if (task.claim) fail(409, 'TASK_ALREADY_CLAIMED', 'Release or recover the reservation first.')
}

function normalizeLinks(raw, type, candidate) {
  validateRelations(candidate.relations)
  const stored = []
  for (const link of candidate.relations ?? []) {
    checkReferences(raw,type + ':' + candidate.id,[link.target])
    if (link.type === 'references') candidate.references = [...new Set([...(candidate.references ?? []),link.target])]
    else if (link.type === 'depends_on' && link.target.startsWith(type + ':')) candidate.dependencies = [...new Set([...candidate.dependencies,link.target.split(':')[1]])]
    else stored.push(link)
  }
  if (candidate.relations) candidate.relations = stored
}
function checkRelations(raw, candidate) {
  normalizeLinks(raw,'task',candidate)
  validateTaskDimensions(raw,candidate)
  checkReferences(raw, 'task:' + candidate.id, candidate.references)
  if (!raw.board.columns.some(c => c.id === candidate.status)) fail(422, 'INVALID_STATUS', 'Select an existing column.')
  if (candidate.assignee != null && !raw.agents.some(a => a.id === candidate.assignee)) fail(422, 'UNKNOWN_ASSIGNEE', 'Select a registered agent.')
  if (!Array.isArray(candidate.dependencies) || candidate.dependencies.some(d => typeof d !== 'string')) {
    fail(422, 'INVALID_DEPENDENCIES', 'Dependencies must be an array of task identifiers.')
  }
  if (new Set(candidate.dependencies).size !== candidate.dependencies.length) fail(422, 'DUPLICATE_DEPENDENCY', 'Each dependency must be unique.')
  const graph = dependencyGraph([...raw.tasks.filter(t => t.id !== candidate.id), candidate])
  for (const id of candidate.dependencies) {
    if (!graph.byId.has(id)) fail(422, 'MISSING_DEPENDENCY', `Unknown dependency '${id}'.`)
  }
  if (graph.cycles.has(candidate.id)) fail(422, 'DEPENDENCY_CYCLE', 'The dependencies would form a cycle.')
}

function selectColumn(raw, kind, task) {
  let candidates = raw.board.columns.filter(c => c.kind === kind)
  if (kind === 'pending') candidates = candidates.filter(c => c.claimable)
  if (!candidates.length) fail(409, 'MISSING_WORKFLOW_COLUMN', `Configure a ${kind === 'pending' ? 'claimable pending' : kind} column first.`)
  const selected = candidates.find(c => columnHasRoom(raw, c, task.id))
  if (!selected) fail(409, 'WIP_LIMIT', `All ${kind} columns are at their WIP limits.`)
  return selected
}

function insertionPosition(columnTasks, beforeId) {
  const index = beforeId == null ? columnTasks.length : columnTasks.findIndex(t => t.id === beforeId)
  if (index < 0) fail(422, 'INVALID_NEIGHBOR', 'The insertion target must belong to the destination column.')
  const before = columnTasks[index - 1]?.position
  const after = columnTasks[index]?.position
  if (before == null && after == null) return 1000
  const position = before == null ? after - 1000 : after == null ? before + 1000 : before / 2 + after / 2
  return Number.isFinite(position) && (before == null || before < position) && (after == null || position < after) ? position : null
}

// Normalize only exhausted gaps. Change positions toward the left in ascending order,
// then toward the right in descending order. Any persisted prefix preserves sort order.
async function place(storage, raw, task, status, beforeId) {
  const columnTasks = raw.tasks.filter(t => t.status === status).sort(comparePosition)
  const otherTasks = () => columnTasks.filter(t => t.id !== task.id)
  let position = insertionPosition(otherTasks(), beforeId)
  if (position == null) {
    const plans = columnTasks.map((t, i) => ({ t, target: (i + 1) * 1000 }))
    const ordered = [...plans.filter(p => p.target < p.t.position), ...plans.filter(p => p.target > p.t.position).reverse()]
    let count = 0
    try {
      for (const { t, target } of ordered) {
        const saved = await storage.writeTask({ ...t, position: target, updated_at: new Date().toISOString() }, t.revision)
        Object.assign(t, saved)
        if (task.id === t.id) task.revision = saved.revision
        count++
      }
    } catch (error) {
      if (!count) throw error
      fail(409, 'PARTIAL_REBALANCE', 'Some positions were normalized. Refresh and retry the move.', { files_updated: count })
    }
    position = insertionPosition(otherTasks(), beforeId)
  }
  task.position = position
  task.status = status
}

function cleanTemplate(template) {
  const data = { ...(template?.metadata || {}) }
  for (const field of [...managed, 'body', 'plan']) delete data[field]
  return data
}

function nonempty(value, field) {
  if (typeof value !== 'string' || !value.trim()) fail(422, 'REQUIRED_FIELD', `Provide a non-empty ${field}.`)
  return value.trim()
}

async function createTask(storage, raw, input, plan) {
  allowFields(input, [...editable, 'template'])
  const template = input.template ? entity(raw.templates, input.template, 'Template') : null
  const { template: templateId, ...user } = input
  let id
  do { id = `TASK-${randomUUID()}` } while (raw.tasks.some(t => t.id === id))
  const now = new Date().toISOString()
  const task = { type: 'feature', priority: 'none', status: raw.board.columns[0].id, assignee: null, story_points: null,
    dependencies: [], tags: [], start_date: null, due_date: null, sprint: null, blocked_reason: null,
    ...cleanTemplate(template), body: template?.body || '', ...user,
    ...(plan ? {plan} : {}), id, claim: null, created_at: now, updated_at: now, position: 1000 }
  task.creator = storage.history.context?.actor
  if (raw.board.alm?.separate_approval && raw.board.columns.find(c => c.id === task.status)?.kind === 'completed')
    fail(403,'REVIEW_REQUIRED','Create the task before submitting it for independent approval.')
  applyRules(raw,'task.create',task)
  checkRelations(raw, task)
  requireRoom(raw, entity(raw.board.columns, task.status, 'Column'))
  await place(storage, raw, task, task.status)
  return publicTask(await storage.writeTask(task, null))
}

function verifyLease(task, input, now, requireAgent) {
  if (!task.claim || task.claim.token !== input.token || ((input.agent != null || requireAgent) && task.claim.agent_id !== input.agent)) {
    fail(409, 'INVALID_CLAIM', 'The token and agent must match the current reservation.')
  }
  if (Date.parse(task.claim.expires_at) <= now) fail(409, 'CLAIM_EXPIRED', 'This reservation expired and requires explicit recovery.')
}

function appendNote(task, label, value) {
  if (value == null || value === '') return
  const note = nonempty(value, label)
  task.body = `${task.body.trimEnd()}\n\n### ${label}\n\n${note}\n`
}

async function coordinate(storage, raw, action, id, input) {
  const now = Date.now()
  const expiresAt = () => new Date(now + (raw.board.default_claim_minutes ?? 60) * 60_000).toISOString()
  if (action === 'claim' || action === 'claim-next') {
    const agent = entity(raw.agents, input.agent, 'Agent')
    const views = describeState(raw, storage.root, agent.id, now).tasks
    if (action === 'claim-next') {
      id = views.filter(t => t.available).sort(compareAvailable)[0]?.id
      if (!id) fail(409, 'NO_AVAILABLE_TASK', 'No task is available for this agent.')
    }
    const task = { ...entity(raw.tasks, id, 'Task') }
    requireUnclaimed(task)
    if (raw.board.alm?.separate_approval && [agent.id, storage.history.context?.actor].includes(task.creator))
      fail(403, 'SEPARATION_REQUIRED', 'Assign development to someone other than the task author.')
    if (agent.available === false) fail(409,'AGENT_UNAVAILABLE','This resource is unavailable.')
    if (task.assignee && task.assignee !== agent.id) fail(409, 'ASSIGNMENT_CONFLICT', 'This task is assigned to another agent.')
    const concurrent = raw.tasks.filter(t => t.claim?.agent_id === agent.id && Date.parse(t.claim.expires_at) > now).length
    if (concurrent >= agent.max_concurrent_tasks) fail(409, 'AGENT_LIMIT', 'The agent has reached its concurrent reservation limit.')
    const column = selectColumn(raw, 'active', task)
    if (!entity(views, id, 'Task').available) fail(409, 'TASK_UNAVAILABLE', 'The task state or its prerequisites prevent claiming.')
    const token = randomUUID()
    task.claim = { agent_id: agent.id, token, claimed_at: new Date(now).toISOString(), expires_at: expiresAt() }
    task.updated_at = task.claim.claimed_at
    task.assignee = agent.id
    task.developer = agent.id
    task.actual_start ??= new Date(now).toISOString().slice(0,10)
    await place(storage, raw, task, column.id)
    const saved = await storage.writeTask(task, task.revision)
    return { ...publicTask(saved), token, expires_at: saved.claim.expires_at }
  }

  const task = { ...entity(raw.tasks, id, 'Task') }
  if (input.revision !== undefined) requireRevision(task, input.revision)
  const column = entity(raw.board.columns, task.status, 'Column')
  if (['renew', 'release', 'submit', 'block'].includes(action)) {
    verifyLease(task, input, now, action === 'renew')
  }
  let destination
  switch (action) {
    case 'renew':
      task.claim = { ...task.claim, expires_at: expiresAt() }
      break
    case 'submit':
      delete task.reviewed_by
      delete task.review_reason
      task.submitted_by = storage.history.context?.actor
      destination = 'review'
      appendNote(task, 'Implementation notes', input.notes)
      appendNote(task, 'Test results', input.test_results)
      break
    case 'block':
      task.blocked_reason = nonempty(input.reason, 'blocking reason')
      destination = 'blocked'
      break
    case 'release':
      destination = 'pending'
      break
    case 'recover':
      if (!task.claim || Date.parse(task.claim.expires_at) > now) fail(409, 'RECOVERY_REFUSED', 'Only an expired reservation can be recovered.')
      destination = 'pending'
      break
    case 'review':
    case 'approve':
    case 'reject': {
      requireUnclaimed(task)
      const actor = storage.history.context?.actor
      const independent = raw.board.alm?.separate_approval
      if (independent && [task.creator, task.developer, task.submitted_by].includes(actor))
        fail(403, 'SEPARATION_REQUIRED', 'A different reviewer must decide this task.')
      if (column.kind !== 'review') fail(409, 'NOT_UNDER_REVIEW', 'Only work under review can receive this decision.')
      if (action === 'review') {
        ensureModule(raw, 'approvals')
        if (independent && (!task.developer || !task.submitted_by))
          fail(409, 'REVIEW_REQUIRED', 'Work must be reserved and submitted before independent review.')
        task.review_reason = nonempty(input.reason, 'review rationale')
        task.reviewed_by = actor
        break
      }
      if (action === 'approve') {
        if (independent && !task.reviewed_by)
          fail(409, 'REVIEW_REQUIRED', 'An independent review is required before approval.')
        if (independent && task.reviewed_by === actor)
          fail(403, 'SEPARATION_REQUIRED', 'Approval requires a different person from the reviewer.')
        task.approved_by = actor
        task.actual_finish ??= new Date(now).toISOString().slice(0, 10)
      } else {
        delete task.reviewed_by
        delete task.review_reason
        delete task.submitted_by
        appendNote(task, 'Review feedback', nonempty(input.reason, 'rejection reason'))
      }
      destination = action === 'approve' ? 'completed' : 'pending'
      break
    }
    case 'resolve':
      requireUnclaimed(task)
      if (!task.blocked_reason && column.kind !== 'blocked') fail(409, 'NOT_BLOCKED', 'This task has no reported blocker.')
      destination = 'pending'
      task.blocked_reason = null
      break
    default:
      fail(404, 'UNKNOWN_ACTION', 'Unknown coordination action.')
  }
  if (destination) {
    await place(storage, raw, task, selectColumn(raw, destination, task).id)
    task.claim = null
  }
  task.updated_at = new Date(now).toISOString()
  const saved = await storage.writeTask(task, task.revision)
  if (action === 'renew') return { ...publicTask(saved), token: saved.claim.token, expires_at: saved.claim.expires_at }
  return publicTask(saved)
}

async function mutateTask(storage, raw, action, id, input) {
  if (action === 'create') return createTask(storage, raw, input)
  if (!['update', 'delete', 'move'].includes(action)) return coordinate(storage, raw, action, id, input)
  const original = entity(raw.tasks, id, 'Task')
  requireRevision(original, input.revision)
  if (action === 'delete') {
    requireUnclaimed(original)
    const dependent = raw.tasks.find(t => t.dependencies.includes(id))
    if (dependent) fail(409, 'REFERENCED_TASK', `Remove the dependency from ${dependent.id} before deleting this task.`)
    requireNoReferences(raw, 'task:' + id)
    await storage.deleteTask(id, input.revision)
    return
  }
  allowFields(input, action === 'move' ? ['revision', 'status', 'before_id'] : [...editable, 'revision', 'agent', 'token'])
  if (action === 'move' && !input.status) fail(400, 'STATUS_REQUIRED', 'Specify a destination column.')
  if (input.token != null || input.agent != null) verifyLease(original, input, Date.now(), false)
  const { revision, token, agent, before_id: beforeId, ...fields } = input
  const task = { ...original, ...fields }
  if (raw.board.alm?.separate_approval && (action === 'update' || task.status !== original.status) && Object.keys(fields).length) {
    const previousKind = raw.board.columns.find(c => c.id === original.status)?.kind
    if (previousKind === 'completed' && task.status === original.status)
      fail(409, 'SIGNED_TASK', 'Reopen the completed task before revising it.')
    if (previousKind === 'completed') task.actual_finish = null
    if (task.status !== original.status) delete task.submitted_by
    delete task.reviewed_by
    delete task.review_reason
    delete task.approved_by
  }
  if (raw.board.alm?.separate_approval && task.status !== original.status && raw.board.columns.find(c => c.id === task.status)?.kind === 'completed')
    fail(403,'REVIEW_REQUIRED','Use the independent task approval operation.')
  applyRules(raw, action === 'move' ? 'task.move' : 'task.update',task)
  const changedDependency = JSON.stringify(task.dependencies) !== JSON.stringify(original.dependencies)
  if (task.claim && (task.status !== original.status || task.assignee !== original.assignee || changedDependency
    || task.blocked_reason !== original.blocked_reason)) requireUnclaimed(task)
  checkRelations(raw, task)
  if (action === 'move' || task.status !== original.status) {
    if (task.status !== original.status) requireRoom(raw, entity(raw.board.columns, task.status, 'Column'), id)
    await place(storage, raw, task, task.status, beforeId)
  }
  task.updated_at = new Date().toISOString()
  return publicTask(await storage.writeTask(task, task.revision))
}

async function updateBoard(storage, raw, input) {
  allowFields(input, ['name', 'description', 'columns', 'default_claim_minutes'])
  const board = { ...raw.board, ...input }
  if (Object.hasOwn(input, 'columns')) {
    if (!Array.isArray(input.columns)) fail(422, 'INVALID_COLUMNS', 'Expected an ordered array of columns.')
    board.columns = input.columns.map(c => {
      const id = typeof c === 'string' ? c : c?.id
      const original = entity(raw.board.columns, id, 'Column')
      return typeof c === 'string' ? original : { ...original, ...c }
    })
    if (new Set(board.columns.map(c => c.id)).size !== raw.board.columns.length || board.columns.length !== raw.board.columns.length) {
      fail(422, 'INVALID_COLUMNS', 'Include every existing column exactly once.')
    }
    for (const c of board.columns) {
      if (raw.board.alm?.separate_approval && c.kind === 'completed' &&
          raw.board.columns.find(previous => previous.id === c.id)?.kind !== 'completed' &&
          raw.tasks.some(t => t.status === c.id))
        fail(409, 'REVIEW_REQUIRED', 'Independently approve the tasks before making this a completed column.')
      if (c.kind !== 'active' && raw.tasks.some(t => t.status === c.id && t.claim)) {
        fail(409, 'ACTIVE_CLAIMS', 'Resolve reservations before changing the column kind.')
      }
    }
  }
  await storage.writeBoard(board)
  return board
}

async function mutateColumn(storage, raw, action, id, input) {
  let columns = [...raw.board.columns]
  let result
  if (action === 'create') {
    allowFields(input, ['id', 'name', 'color', 'wip_limit', 'kind', 'claimable'])
    result = { color: '#64748b', kind: 'pending', claimable: false, wip_limit: null, ...input, id: input.id ?? `col-${randomUUID()}` }
    if (columns.some(c => c.id === result.id)) fail(409, 'DUPLICATE_COLUMN', 'This column identifier is in use.')
    columns.push(result)
  } else {
    const column = entity(columns, id, 'Column')
    if (action === 'update') {
      allowFields(input, ['name', 'color', 'wip_limit', 'kind', 'claimable'])
      result = { ...column, ...input }
      columns = columns.map(c => c.id === id ? result : c)
      await updateBoard(storage, raw, { columns })
      return result
    }
    if (action === 'move') {
      allowFields(input, ['before_id'])
      if (input.before_id === id) return column
      columns = columns.filter(c => c.id !== id)
      const before = input.before_id == null ? columns.length : columns.indexOf(entity(columns, input.before_id, 'Column'))
      columns.splice(before, 0, column)
      await storage.writeBoard({ ...raw.board, columns })
      return column
    }
    if (action !== 'delete') fail(404, 'UNKNOWN_ACTION', 'Unknown column operation.')
    columns = columns.filter(c => c.id !== id)
    if (['pending', 'active', 'completed'].includes(column.kind) && !columns.some(c => c.kind === column.kind)) {
      fail(422, 'REQUIRED_COLUMN_KIND', `Keep at least one ${column.kind} column.`)
    }
    const members = raw.tasks.filter(t => t.status === id).sort(comparePosition)
    if (members.length) {
      if (!input.move_to) fail(409, 'COLUMN_NOT_EMPTY', 'Move the tasks out first or provide move_to.')
      const destination = entity(columns, input.move_to, 'Destination column')
      if (raw.board.alm?.separate_approval && column.kind !== 'completed' && destination.kind === 'completed')
        fail(409, 'REVIEW_REQUIRED', 'Independently approve these tasks before moving them to a completed column.')
      if (members.some(t => t.claim)) fail(409, 'ACTIVE_CLAIMS', 'Resolve reservations in this column first.')
      if (destination.wip_limit != null && members.length + raw.tasks.filter(t => t.status === destination.id).length > destination.wip_limit) {
        fail(409, 'WIP_LIMIT', 'The destination cannot hold all of these tasks.')
      }
      let count = 0
      try {
        for (const original of members) {
          const task = { ...original, updated_at: new Date().toISOString() }
          await place(storage, raw, task, destination.id)
          Object.assign(original, await storage.writeTask(task, task.revision))
          count++
        }
        await storage.writeBoard({ ...raw.board, columns })
        return
      } catch (error) {
        if (!count) throw error
        fail(409, 'PARTIAL_COLUMN_MOVE', 'The source column was retained. Refresh and retry to move any remaining tasks.', { moved: count })
      }
    }
  }
  await storage.writeBoard({ ...raw.board, columns })
  return result
}

async function mutateAgent(storage, raw, action, id, input) {
  const agents = [...raw.agents]
  const profile = ['kind','roles','model','permissions','responsibilities','weekly_capacity','available']
  let result
  if (action === 'create') {
    allowFields(input, ['id', 'name', 'color', 'description', 'skills', 'max_concurrent_tasks', ...profile])
    result = { color: '#3b82f6', description: '', skills: [], max_concurrent_tasks: 1, ...input }
    if (agents.some(a => a.id === result.id)) fail(409, 'DUPLICATE_AGENT', 'This agent identifier is in use.')
    agents.push(result)
  } else {
    const agent = entity(agents, id, 'Agent')
    const index = agents.indexOf(agent)
    if (action === 'update') {
      allowFields(input, ['name', 'color', 'description', 'skills', 'max_concurrent_tasks', ...profile])
      result = { ...agent, ...input }
      agents[index] = result
    } else if (action === 'delete') {
      if (raw.tasks.some(t => t.assignee === id || t.claim?.agent_id === id)) {
        fail(409, 'AGENT_IN_USE', 'Resolve assignments and reservations before deleting the agent.')
      }
      agents.splice(index, 1)
    } else fail(404, 'UNKNOWN_ACTION', 'Unknown agent operation.')
  }
  await storage.writeAgents(agents)
  if (!result) return
  const {credential_hash,...profileResult} = result
  return profileResult
}

async function mutateTemplate(storage, raw, action, id, input) {
  if (action === 'create') {
    id = nonempty(input.id, 'template identifier')
    if (raw.diagnostics.some(issue => issue.file === 'templates/' + id + '.md')) {
      fail(409, 'INVALID_TEMPLATE_EXISTS', 'Repair the existing template file before editing it.')
    }
    if (raw.templates.some(t => t.id === id)) fail(409, 'DUPLICATE_TEMPLATE', 'This template identifier is in use.')
  } else {
    entity(raw.templates, id, 'Template')
    if (action === 'delete') {
      requireNoReferences(raw, 'template:' + id)
      return storage.deleteTemplate(id)
    }
    if (action !== 'update') fail(404, 'UNKNOWN_ACTION', 'Unknown template operation.')
  }
  allowFields(input, action === 'create' ? ['id', 'metadata', 'body'] : ['metadata', 'body'])
  const template = { metadata: {}, body: '', ...raw.templates.find(t => t.id === id), ...input, id }
  checkReferences(raw, 'template:' + id, template.metadata?.references)
  await storage.writeTemplate(id, { metadata: template.metadata, body: template.body })
  return template
}

function nextRecordId(storage, records, section) {
  // The journal retains paths after deletion. Both sources are read under the writer's lock.
  const ids = records.map(adr => adr.id)
  for (const file of storage.history.trackedFiles()) {
    if (file.startsWith('records/')) ids.push(file.slice('records/'.length, -3))
  }
  let highest = 0n
  for (const id of ids) {
    if (!id.startsWith(section + '-') || !recordIdPattern.test(id)) continue
    const number = BigInt(id.slice(section.length + 1))
    if (number > highest) highest = number
  }
  return section + '-' + String(highest + 1n).padStart(4, '0')
}

async function mutateSection(storage, raw, action, id, input) {
  let sections = [...sectionsFor(raw.board)]
  let result
  if (action === 'create') {
    allowFields(input, ['id', 'name', 'description', 'category'])
    if (sections.some(s => s.id === input.id)) fail(409, 'DUPLICATE_SECTION', 'This section ID is already in use.')
    result = {description:'', ...input}
    sections.push(result)
  } else {
    const current = entity(sections, id, 'Record section')
    if (action === 'delete') {
      if (defaultSections.some(s => s.id === id)) fail(409, 'BUILTIN_SECTION', 'Built-in sections can be renamed.')
      if (raw.records.some(r => sectionOf(r) === id)) fail(409, 'SECTION_NOT_EMPTY', 'Remove the documents in this section first.')
      sections = sections.filter(s => s.id !== id)
    } else {
      allowFields(input, ['name','description','category'])
      result = {...current, ...input}
      sections[sections.indexOf(current)] = result
    }
  }
  await storage.writeBoard({...raw.board, record_sections:sections})
  return result
}

function checkWorkflowRule(raw, doc) {
  validateRule(doc)
  if (doc.section === 'RULE' && doc.status === 'published' && doc.attributes?.action === 'add_reference')
    checkReferences(raw, 'record:' + doc.id, [doc.attributes.value])
}

async function mutateRecord(storage, raw, action, id, input, baselinePins) {
  const {records} = raw
  let original = action === 'create' ? null : entity(records, id, 'Record')
  if (original && !original.control) {
    const versions = (await storage.history.versions('records/'+id+'.md')).filter(v => v.fields)
    original={...original,control:{stage:'draft',creator:versions.at(-1)?.actor ?? 'Unknown file editor',authors:[...new Set(versions.map(v=>v.actor))]}}
  }
  if (original) requireRevision(original, input.revision, 'record')
  const section = original ? sectionOf(original) : input.section ?? 'ADR'
  ensureModule(raw,sectionModule(section))
  if (section === 'BASE' && !baselinePins) fail(409,'IMMUTABLE_BASELINE','Capture a baseline using baseline_create. Captured baselines are immutable.')
  const actor = storage.history.context?.actor ?? 'Local operator'
  if (['submit','review','approve','obsolete','reopen'].includes(action)) {
    ensureModule(raw,'approvals')
    allowFields(input,['revision','reason'])
    const changed = documentAction(original,action,actor,input.reason)
    if (action === 'approve') checkWorkflowRule(raw, changed)
    return storage.writeRecord({...changed,updated_at:new Date().toISOString()},original.revision)
  }
  if (original?.control?.stage && original.control.stage !== 'draft') fail(409,'DOCUMENT_LOCKED','Reopen the document before editing or deleting it.')
  if (raw.board.alm?.separate_approval && section !== 'ADR' && !baselinePins && ['published','archived'].includes(input.status) && input.status !== original?.status)
    fail(409,'REVIEW_REQUIRED','Submit, review and approve this document before publishing it.')
  if (action === 'delete') {
    allowFields(input, ['revision'])
    if (raw.shared_standards?.some(s => s.board_id === raw.board_id && s.record_id === id)) fail(409,'SHARED_STANDARD','Retire a shared standard through document control.')
    const dependent = records.find(adr => adr.dependencies.includes(id))
    if (dependent) fail(409, 'REFERENCED_RECORD', 'Remove the dependency from ' + dependent.id + ' before deleting this record.')
    requireNoReferences(raw, 'record:' + id)
    return storage.deleteRecord(id, input.revision)
  }
  const editable = ['title', 'status', 'rationale', 'body', 'dependencies', 'references','attributes','relations']
  allowFields(input, original ? [...editable, 'revision'] : [...editable, 'section'])
  entity(sectionsFor(raw.board), section, 'Record section')
  const now = new Date().toISOString()
  const adr = {
    ...(original ?? {id:nextRecordId(storage, records, section), section, status:section === 'ADR' ? 'pending' : 'draft', dependencies:[], body:'', created_at:now}),
    ...input, updated_at:now
  }
  if (baselinePins) { adr.pins = baselinePins; adr.status = 'published' }
  adr.control = {...original?.control,creator:original?.control?.creator ?? actor,authors:[...new Set([...(original?.control?.authors ?? []),actor])],stage:baselinePins ? 'captured' : 'draft'}
  if (input.attributes !== undefined) validateAttributes(section,input.attributes,true,original?.attributes)
  if (adr.attributes || Object.keys(fieldDefaults(section)).length) {
    const defaults=fieldDefaults(section)
    adr.attributes={...defaults,...original?.attributes,...input.attributes}
    for (const [key,value] of Object.entries(adr.attributes)) if (value == null || value === '') {
      if (key in defaults) adr.attributes[key]=defaults[key]
      else delete adr.attributes[key]
    }
  }
  applyRules(raw,original ? 'record.update' : 'record.create',adr)
  checkWorkflowRule(raw, adr)
  normalizeLinks(raw,'record',adr)
  adr.title = nonempty(adr.title, 'record title')
  if (section === 'ADR' && (!original || adr.status !== original.status)) {
    if (typeof input.rationale !== 'string' || !input.rationale.trim())
      fail(422, 'RATIONALE_REQUIRED', 'Explain why the decision has this status.')
  }
  if (section === 'ADR') adr.rationale = nonempty(adr.rationale, 'status rationale')
  checkReferences(raw, 'record:' + adr.id, adr.references)
  validateRecord(adr)
  if (typeof adr.body !== 'string') fail(422, 'INVALID_BODY', 'Provide the document body as Markdown text.')
  const graph = dependencyGraph([...records.filter(item => item.id !== adr.id), adr])
  for (const prerequisite of adr.dependencies) {
    if (!graph.byId.has(prerequisite)) fail(422, 'MISSING_DEPENDENCY', 'Unknown record ' + prerequisite + '.')
  }
  if (graph.cycles.has(adr.id)) fail(422, 'DEPENDENCY_CYCLE', 'Record dependencies must be acyclic.')
  const saved = await storage.writeRecord(adr, original?.revision ?? null)
  return {...saved, section, dependents:graph.dependents.get(saved.id)}
}

export function createService(storage, {online = false, onActivity = () => {}, catalog = createCatalog()} = {}) {
  // One queue per workspace owner. Each operation reads files *after* the preceding
  // mutation settles. A rejected operation must never poison subsequent requests.
  let tail = Promise.resolve()
  async function snapshot() {
    const [raw, boardId] = await Promise.all([storage.snapshot(),storage.readBoardId()])
    const binding = await catalog.almSettings(boardId)
    const modules=enabledModules({...raw.board?.alm?.modules,...binding.modules})
    if(raw.board?.alm?.separate_approval) modules.approvals=true
    return {...raw,board_id:boardId,project_id:binding.project_id,modules,shared_standards:await catalog.sharedStandards(binding.pointers)}
  }
  async function run(resource, action, id, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'INVALID_INPUT', 'Expected a JSON object.')
    const raw = await snapshot()
    const invalid = raw.diagnostics.some(({file}) => {
      const recordFile = file === 'records' || file?.startsWith('records/')
      if (action === 'delete' && ['tasks','records','templates'].includes(resource)) return true
      if (resource === 'sections') return file === 'board.json' || action === 'delete' && recordFile
      return resource === 'records' ? recordFile : !recordFile && !file?.startsWith('templates/')
    })
    if (!raw.board || invalid) {
      fail(503, 'WORKSPACE_INVALID', 'Repair invalid workspace files before changing coordinated data.', { diagnostics: raw.diagnostics })
    }
    switch (resource) {
      case 'alm': {
        if (action === 'configure') {
          allowFields(input,['modules','require_credentials','separate_approval'])
          if (input.modules) validateModules(input.modules)
          for (const key of ['require_credentials','separate_approval']) if (key in input) requireAlm(typeof input[key] === 'boolean','Expected a boolean setting.')
          const alm = {...raw.board.alm,...input,modules:{...raw.board.alm?.modules,...input.modules}}
          await storage.writeBoard({...raw.board,alm})
          return alm
        }
        if (action === 'credential') return issueCredential(storage,raw,id)
        if (action === 'share') {
          ensureModule(raw,'compliance')
          const doc = entity(raw.records,id,'Standard')
          return catalog.shareStandard(raw.board_id,doc,storage.history.context,sectionsFor(raw.board).find(section=>section.id===doc.section))
        }
        if (action === 'baseline') {
          ensureModule(raw,'control')
          await storage.history.observe(await storage.auditPaths())
          const graph = projectNetwork(describeState(raw,storage.root),raw.board_id,await storage.readGuide())
          const keys = input.keys ?? graph.nodes.filter(n => n.revision && ['task','record'].includes(n.type) && n.section !== 'BASE').map(n => n.key)
          requireAlm(Array.isArray(keys) && keys.length > 0 && keys.length <= 2000 && new Set(keys).size === keys.length,'Select distinct documents or tasks for the baseline.')
          const pins = keys.map(key => {
            const node=graph.nodes.find(n => n.key === key && ['task','record'].includes(n.type))
            requireAlm(node?.revision,'Unknown baseline document: '+key)
            return {key,revision:node.revision}
          })
          for (const pin of pins) {
            const [type,id] = pin.key.split(':')
            if (await storage.history.latestRevision(type+'s/'+id+'.md') !== pin.revision) fail(409,'REVISION_CONFLICT','A selected file changed during baseline capture. Refresh and retry.')
          }
          return mutateRecord(storage,raw,'create',null,{section:'BASE',title:input.title,body:input.description ?? ''},pins)
        }
        break
      }
      case 'records': return mutateRecord(storage, raw, action, id, input)
      case 'sections': return mutateSection(storage, raw, action, id, input)
      case 'plans':
        if (action === 'apply') return applyPlan(storage, raw, input, createTask)
        break
      case 'tasks': return mutateTask(storage, raw, action, id, input)
      case 'board':
        if (action === 'update') return updateBoard(storage, raw, input)
        break
      case 'columns': return mutateColumn(storage, raw, action, id, input)
      case 'agents': return mutateAgent(storage, raw, action, id, input)
      case 'templates': return mutateTemplate(storage, raw, action, id, input)
    }
    fail(404, 'UNKNOWN_OPERATION', 'Unknown workspace operation.')
  }
  function enqueue(fn) {
    const result = tail.then(async () => {
      const cursor = storage.history.head
      const previousChange = storage.history.lastChange
      try { return await fn() }
      finally { if (storage.history.head !== cursor) onActivity(storage.history.lastChange !== previousChange) }
    })
    tail = result.catch(() => {})
    return result
  }

  const readState = async agent => describeState(await snapshot(), storage.root, agent)
  const graph = async () => {
    const [state, boardId, guide] = await Promise.all([readState(), storage.readBoardId(), storage.readGuide()])
    return projectNetwork(state, boardId, guide)
  }
  const report = async (name,input) => readAlmReport(storage,await readState(),name,input)
  const project = {report,root:storage.root, online, state:readState, mutate:run, history:storage.history.list,
    graph, progress:storage.history.progress, guide:storage.readGuide}
  return {
    async state(agentId) {
      await tail
      return readState(agentId)
    },
    graph() { return enqueue(graph) },
    report(name,input) { return enqueue(() => report(name,input)) },
    progress(query) { return enqueue(() => storage.history.progress(query)) },
    history(query) { return enqueue(() => storage.history.list(query)) },
    observe(files) {
      return enqueue(async () => storage.history.observe(files ?? await storage.auditPaths()))
    },
    drain: () => tail,
    mutate(resource, action, id, input = {}, identity = attribution()) {
      const {change_reason,...fields} = input
      input = fields
      if (change_reason !== undefined) requireAlm(typeof change_reason === 'string' && change_reason.trim() && change_reason.length <= 2000,'Use a short change justification.')
      const context=operation(identity,resource+'.'+action,entityTarget(resource,id ?? input?.id))
      if (change_reason || input.reason) context.reason = change_reason || input.reason
      return enqueue(() => storage.history.run(context,()=>run(resource,action,id,input)))
    },
    callTool(name, input, identity = attribution('mcp')) {
      const tool=workspaceTools.get(name)
      if (!tool) fail(404,'UNKNOWN_TOOL','Unknown MKanban tool.')
      return enqueue(async () => {
        const raw = await storage.snapshot()
        let principal
        try {
          principal = authorizeTool(raw,name,input,tool,identity)
        } catch (issue) {
          return storage.history.run(operation(identity,name),() => { throw issue })
        }
        const context=operation(principal,name,tool.target?.(input))
        return storage.history.run(context,async ()=>{
          const parsed=tool.schema.safeParse(input)
          if (!parsed.success) fail(422,'INVALID_TOOL_INPUT',parsed.error.issues.map(i=>i.path.join('.')+' '+i.message).join(', '))
          const {as_actor,project_dir,board_id,credential,change_reason,...args}=parsed.data
          if (change_reason || args.reason) context.reason = change_reason || args.reason
          await storage.assertBoardId(board_id)
          const result=await tool.execute(project,args)
          if (name === 'workspace_status') result.board_id = await storage.readBoardId()
          return result ?? {deleted:true}
        })
      })
    }
  }
}
