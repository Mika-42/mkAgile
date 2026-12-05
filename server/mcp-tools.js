import { z } from 'zod'
import { entityTarget } from './activity.js'
import { recordIdPattern, recordStatuses } from '../shared/records.js'

export const id = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
  .describe('Exact immutable workspace identifier')
const text = z.string().min(1)
const revision = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .describe('SHA-256 revision from the version you read')
const token = text.describe('Reservation token returned by the successful claim')
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const kind = z.enum(['pending', 'active', 'blocked', 'review', 'completed', 'cancelled'])
const priority = z.enum(['none', 'low', 'medium', 'high', 'critical'])
const taskType = z.enum(['feature', 'bug', 'refactoring', 'documentation', 'test', 'research', 'chore'])
const date = z.iso.date().nullable().optional()
const taskFields = {
  title: text.optional(),
  type: taskType.optional(),
  priority: priority.optional(),
  status: id.optional(),
  assignee: id.nullable().optional(),
  story_points: z.number().nonnegative().nullable().optional(),
  start_date: date,
  due_date: date,
  dependencies: z.array(id).optional().describe('Complete list of prerequisite task IDs'),
  tags: z.array(text).optional(),
  sprint: text.nullable().optional(),
  body: z.string().optional().describe('Markdown body without front matter')
}
const agentFields = {
  name: text.optional(),
  description: z.string().optional(),
  color: color.optional(),
  skills: z.array(text).optional(),
  max_concurrent_tasks: z.number().int().positive().optional()
}
const columnFields = {
  name: text.optional(),
  color: color.optional(),
  kind: kind.optional(),
  claimable: z.boolean().optional(),
  wip_limit: z.number().int().positive().nullable().optional()
}
const templateFields = { metadata: z.record(z.string(), z.unknown()).optional(), body: z.string().optional() }

export const workspaceTools = new Map()
const identityField = z
  .string()
  .trim()
  .min(1)
  .max(150)
  .regex(/^[^\u0000-\u001f\u007f]+$/u)
  .optional()
  .describe('Your agent or operator name for the activity history. Defaults to the MCP client identity.')
const projectDirectory = z
  .string()
  .min(1)
  .optional()
  .describe(
    'Explicit local project directory for project-based workflows. Prefer a registered board_id.'
  )
function tool(name, description, shape, execute, { readOnly = false, target } = {}) {
  workspaceTools.set(name, {
    description,
    schema: z.strictObject({ ...shape, as_actor: identityField, board_id:id.optional().describe('Stable board ID returned by board_list, board_resolve or board_create.'), project_dir: projectDirectory }),
    execute,
    readOnly,
    target
  })
}
function mutation(name, description, resource, action, shape) {
  tool(
    name,
    description,
    shape,
    (project, args) => {
      const data = { ...args }
      const targetId = action === 'create' || action === 'claim-next' || resource === 'board' ? null : args.id
      if (targetId !== null) delete data.id
      return project.mutate(resource, action, targetId, data)
    },
    { target: (args) => entityTarget(resource, args?.id) }
  )
}

export function find(items, key) {
  const item = items.find((item) => item.id === key)
  if (!item) throw Object.assign(new Error('Unknown resource: ' + key), { code: 'NOT_FOUND', status: 404 })
  return item
}
tool(
  'workspace_status',
  'Confirm the selected board ID and name, counts, diagnostics and UI availability. The board supports planning and writes in both embedded and server modes.',
  {},
  async (project) => {
    const s = await project.state()
    return {
      workspace: project.root,
      online: project.online,
      mode: project.online ? 'server' : 'embedded',
      board: s.board,
      tasks: s.tasks.length,
      agents: s.agents.length,
      records: s.records.length,
      diagnostics: s.diagnostics
    }
  },
  { readOnly: true }
)
for (const [collection, singular] of [
  ['agents', 'agent'],
  ['templates', 'template']
]) {
  tool(
    singular + '_list',
    'List all workspace ' + collection + '.',
    {},
    async (p) => ({ [collection]: (await p.state())[collection] }),
    { readOnly: true }
  )
  tool(
    singular + '_get',
    'Read a single workspace ' + singular + ' by immutable ID.',
    { id },
    async (p, args) => find((await p.state())[collection], args.id),
    { readOnly: true, target: (args) => entityTarget(collection, args?.id) }
  )
}
const recordId = z.string().regex(recordIdPattern).describe('Board-local decision ID such as ADR-0001')
const recordFields = {
  title: text,
  status: z.enum(recordStatuses).optional().describe('Defaults to pending on creation'),
  rationale: text.describe('Reason for the current status. Supply a reason whenever the status changes.'),
  dependencies: z.array(recordId).optional().describe('Complete list of prerequisite decisions on this board'),
  body: z.string().optional().describe('Markdown decision notes, such as context, alternatives and consequences')
}
tool('record_list', 'Search the decision journal by ID, title, rationale or notes. Returns summaries in descending ADR number order.', {
  query: text.optional(), status: z.enum(recordStatuses).optional(),
  offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(200).default(50)
}, async (p, {query, status, offset, limit}) => {
  const term = query?.toLowerCase()
  const records = (await p.state()).records.filter(adr => (!status || adr.status === status) &&
    (!term || [adr.id, adr.title, adr.rationale, adr.body].some(value => value.toLowerCase().includes(term))))
  return {total: records.length, records: records.slice(offset, offset + limit).map(
    ({id, title, status, rationale, dependencies, dependents, revision}) =>
      ({id, title, status, rationale, dependencies, dependents, revision}))}
}, {readOnly:true})
tool('record_get', 'Read an ADR, its Markdown notes, status rationale, prerequisites, dependents and revision.', {
  id:recordId
}, async (p,args) => find((await p.state()).records, args.id), {
  readOnly:true, target:args => entityTarget('records',args?.id)
})
mutation('record_create', 'Create an ADR and allocate its permanent number. Supply the decision title and status rationale.',
  'records', 'create', recordFields)
mutation('record_update', 'Update an ADR using its last-read revision. Include rationale when changing status.',
  'records', 'update', {...recordFields, title:text.optional(), rationale:recordFields.rationale.optional(), id:recordId, revision})
mutation('record_delete', 'Delete an unreferenced ADR using its revision. Its history and number are retained.',
  'records', 'delete', {id:recordId, revision})
tool(
  'dependencies_get',
  'Inspect prerequisites, dependents and warnings for a task, or the entire graph.',
  { id: id.optional() },
  async (p, args) => {
    const tasks = (await p.state()).tasks
    const selected = args.id ? [find(tasks, args.id)] : tasks
    return {
      nodes: selected.map(({ id, dependencies, dependents, available, blocked, warnings }) => ({
        id,
        dependencies,
        dependents,
        available,
        blocked,
        warnings
      }))
    }
  },
  { readOnly: true, target: (args) => entityTarget('tasks', args?.id) }
)
tool(
  'task_list',
  'Search IDs, titles and body text. Set available to find claim candidates for an agent; filter assigned work with assignee.',
  {
    agent: id.optional(),
    assignee: id.nullable().optional(),
    status: id.optional(),
    available: z.boolean().optional(),
    query: text.optional(),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(200).default(50)
  },
  async (p, { agent, assignee, status, available, query, offset, limit }) => {
    const tasks = (await p.state(agent)).tasks.filter(
      (t) =>
        (assignee === undefined || (t.assignee ?? null) === assignee) &&
        (!status || t.status === status) &&
        (available === undefined || t.available === available) &&
        (!query || [t.id, t.title, t.body].some((s) => s.toLowerCase().includes(query.toLowerCase())))
    )
    return {
      total: tasks.length,
      tasks: tasks
        .slice(offset, offset + limit)
        .map(({ id, title, status, priority, assignee, available, revision }) => ({
          id,
          title,
          status,
          priority,
          assignee,
          available,
          revision
        }))
    }
  },
  { readOnly: true }
)
tool(
  'task_get',
  'Read full task metadata, Markdown, revision, progress, dependents and warnings.',
  { id },
  async (p, args) => find((await p.state()).tasks, args.id),
  { readOnly: true, target: (args) => entityTarget('tasks', args?.id) }
)
mutation(
  'task_create',
  'Create a task from fields or a workspace template. Provide a title unless the template supplies one.',
  'tasks',
  'create',
  { ...taskFields, template: id.optional() }
)
mutation(
  'task_update',
  'Patch selected fields using the revision originally read. Set assignee to null to unassign; edit dates to schedule.',
  'tasks',
  'update',
  { id, revision, ...taskFields, agent: id.optional(), token: token.optional() }
)
mutation('task_move', 'Move or reorder a task in a column. Omit before_id to append.', 'tasks', 'move', {
  id,
  revision,
  status: id,
  before_id: id.optional()
})
mutation(
  'task_delete',
  'Delete an unclaimed, unreferenced task at the supplied revision.',
  'tasks',
  'delete',
  { id, revision }
)
mutation(
  'claim_next',
  'Atomically select and reserve the highest-ranked available task. Save the returned id, token and expires_at.',
  'tasks',
  'claim-next',
  { agent: id }
)
const operations = [
  ['claim', 'Reserve this task for a registered agent.', { agent: id }],
  ['renew', 'Extend an active lease before expiry.', { agent: id, token }],
  ['release', 'Relinquish a live reservation and return the task to pending.', { token }],
  [
    'submit',
    'Release the reservation and submit work for supervisor review.',
    { token, notes: text.optional(), test_results: text.optional() }
  ],
  ['block', 'Record an impediment and release the reservation.', { token, reason: text }],
  ['approve', 'Supervisor: approve reviewed work and unlock completed prerequisites.', {}],
  ['reject', 'Supervisor: record feedback and return reviewed work to pending.', { reason: text }],
  ['resolve', 'Supervisor: clear the blocker and return the task to pending.', {}],
  ['recover', 'Supervisor: explicitly invalidate an expired reservation.', {}]
]
for (const [action, description, fields] of operations)
  mutation('task_' + action, description, 'tasks', action, { id, ...fields })
mutation(
  'board_update',
  'Configure project metadata and lease duration. Supply all column IDs to reorder columns.',
  'board',
  'update',
  {
    name: text.optional(),
    description: z.string().optional(),
    default_claim_minutes: z.number().int().positive().optional(),
    columns: z.array(id).optional()
  }
)
for (const [name, resource, fields, required, deleteFields] of [
  ['agent', 'agents', agentFields, { id, name: text }, {}],
  [
    'column',
    'columns',
    columnFields,
    { id, name: text },
    { move_to: id.optional().describe('Explicit destination for tasks in the removed column') }
  ],
  ['template', 'templates', templateFields, { id }, {}]
]) {
  mutation(name + '_create', 'Create a workspace ' + name + ' with a unique ID.', resource, 'create', {
    ...fields,
    ...required
  })
  mutation(name + '_update', 'Update the specified fields of an existing ' + name + '.', resource, 'update', {
    id,
    ...fields
  })
  mutation(
    name + '_delete',
    'Remove a workspace ' + name + '. Resolve existing references first.',
    resource,
    'delete',
    { id, ...deleteFields }
  )
}

tool(
  'plan_apply',
  'Build the real board from a project plan, including dependencies. Reuse the same plan_id and task keys on retry; existing planned tasks keep their edits.',
  {
    plan_id: id.describe('Stable identifier for this project plan'),
    status: id.optional().describe('Initial column for new tasks; defaults to a claimable pending column'),
    tasks: z
      .array(
        z.strictObject({
          key: id,
          title: text.max(1000),
          body: z.string().max(100000),
          type: taskType.optional(),
          priority: priority.optional(),
          depends_on: z.array(id).optional().describe('Prerequisite keys in this plan'),
          dependencies: z.array(id).optional().describe('Existing workspace task IDs')
        })
      )
      .min(1)
      .max(200)
  },
  (p, args) => p.mutate('plans', 'apply', null, args)
)
tool(
  'history_list',
  'Inspect chronological workspace activity. Returns newest entries first, field-level before/after changes and a pagination cursor. Set calls to include reads, failures and no-ops.',
  {
    type: z.enum(['task', 'board', 'column', 'agent', 'template', 'record', 'file']).optional(),
    entity_id: id.optional(),
    source: z.enum(['mcp', 'cli', 'web', 'api', 'external', 'system', 'import']).optional(),
    actor: text.optional().describe('Filter by actor name'),
    before: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    calls: z.boolean().optional()
  },
  (p, args) => p.history(args),
  { readOnly: true }
)
