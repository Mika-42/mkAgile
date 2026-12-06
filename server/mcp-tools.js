import { categories, categoryOf, permissions, recordType, relationTypes, roleOptions, taskDimensions } from '../shared/alm.js'
import { z } from 'zod'
import { entityTarget } from './activity.js'
import { defaultSections, recordIdPattern, recordStatuses, sectionIdPattern, referencePattern, statusesFor } from '../shared/records.js'
import { scheduleFor } from '../shared/schedule.js'
import { summarize } from '../shared/reporting.js'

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
const references = z.array(z.string().regex(referencePattern)).optional()
  .describe('Complete list of typed links from this document, e.g. record:ADR-0001, task:TASK-…, template:feature, guide:AGENTS')
const relations = z.array(z.strictObject({type:z.enum(relationTypes),target:z.string().regex(referencePattern)})).max(500).optional()
const dimensions = Object.fromEntries(taskDimensions.map(k => [k,text.nullable().optional()]))
const taskFields = {
  ...dimensions, relations, actual_start:date, actual_finish:date, effort_hours:z.number().nonnegative().nullable().optional(),
  references, blocked_reason:z.string().nullable().optional(),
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
  body: z.string().optional().describe('Markdown body without front matter')
}
const agentFields = {
  kind:z.enum(['human','agent']).optional(), model:z.string().optional(), roles:z.array(z.enum(roleOptions)).optional(),
  permissions:z.array(z.enum(permissions)).optional(), available:z.boolean().optional(), weekly_capacity:z.number().min(0).max(168).nullable().optional(), responsibilities:z.string().optional(),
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
    schema: z.strictObject({ ...shape, credential:z.string().max(256).optional().describe('Board-scoped agent credential. A stdio client may supply MKANBAN_AGENT_TOKEN.'), change_reason:text.max(2000).optional().describe('Justification recorded with this action.'), as_actor: identityField, board_id:id.optional().describe('Stable board ID returned by board_list, board_resolve or board_create.'), project_dir: projectDirectory }),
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
const sectionId = z.string().regex(sectionIdPattern).describe(
  'Immutable section prefix. Built-in prefixes include ' + defaultSections.map(section => section.id).join(', ') + '.'
)
const recordId = z.string().regex(recordIdPattern).describe('Board-local document ID such as SDD-0001 or SRS-0001')
tool('record_section_list', 'Discover record sections, document counts and their available statuses.', {}, async p => {
  const s = await p.state()
  return {sections:s.board.record_sections.map(section => ({...section,category:categoryOf(section),entity_kind:recordType(section.id).kind,attributes:recordType(section.id).fields, count:s.records.filter(r => r.section === section.id).length,
    statuses:Object.keys(statusesFor(section.id))}))}
}, {readOnly:true})
mutation('record_section_create', 'Register a document section and its numbering prefix.', 'sections', 'create',
  {id:sectionId, name:text, description:z.string().optional(),category:z.enum(categories).optional()})
mutation('record_section_update', 'Rename a section or edit its description.', 'sections', 'update',
  {id:sectionId, name:text.optional(), description:z.string().optional(),category:z.enum(categories).optional()})
mutation('record_section_delete', 'Remove an empty custom section.', 'sections', 'delete', {id:sectionId})
tool('project_graph', 'Get the board-wide directed JSON graph of Markdown tasks, records, templates and the workspace guide. Includes statuses, blockers, dependencies, references and unresolved targets.',
  {}, p => p.graph(), {readOnly:true})
tool('gantt_get', 'Read scheduled and unscheduled tasks with their dates, dependencies, warnings and revisions.', {},
  async p => { const s = await p.state(); return scheduleFor(s.tasks,s.records) }, {readOnly:true})
tool('progress_get', 'Read daily UTC burn-up and burn-down from observed history. Each point gives scope, completed and remaining work. Cancelled work is excluded.', {
  unit:z.enum(['tasks','points']).optional(), from:z.iso.date().optional(), to:z.iso.date().optional()
}, (p,args) => p.progress(args), {readOnly:true})
tool('project_overview', 'Read current board totals, blockers, estimates, overdue work and active claims.', {},
  async p => { const s = await p.state(); return summarize(s.tasks,s.board?.columns ?? []) }, {readOnly:true})
tool('workspace_guide', 'Read this board’s Markdown guide for agents.', {}, async p => ({body:await p.guide()}), {readOnly:true, target:() => ({type:'guide',id:'AGENTS'})})
tool('column_list', 'List board columns in display order, with workflow kinds and WIP limits.', {},
  async p => ({columns:(await p.state()).board.columns}), {readOnly:true})
tool('column_get', 'Read a board column by ID.', {id}, async (p,args) => find((await p.state()).board.columns,args.id), {readOnly:true})
mutation('column_move', 'Move a column before another column, or omit before_id to move to the end.', 'columns','move',
  {id, before_id:id.nullable().optional()})
mutation('task_schedule','Set the start and due date on the task shown in Kanban and Gantt. Supply null to clear a date.', 'tasks','update',
  {id, revision, start_date:z.iso.date().nullable(), due_date:z.iso.date().nullable()})
const recordFields = {
  relations, attributes:z.record(z.string(),z.union([z.string(),z.number(),z.boolean(),z.null()])).optional().describe('Structured fields for this section from record_section_list.'),
  title: text,
  references,
  status: z.enum(recordStatuses).optional().describe('ADR: pending (default), adopted, rejected. Other sections: draft (default), published, archived.'),
  rationale: z.string().optional().describe('Required for a new ADR and each ADR status change.'),
  dependencies: z.array(recordId).optional().describe('Complete list of prerequisite record IDs on this board'),
  body: z.string().optional().describe('Markdown body without front matter')
}
tool('record_list', 'Search records across sections or filter by section, status and text.', {
  query: text.optional(), section:sectionId.optional(), status: z.enum(recordStatuses).optional(),
  offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(200).default(50)
}, async (p, {query, section, status, offset, limit}) => {
  const term = query?.toLowerCase()
  const records = (await p.state()).records.filter(adr => (!section || adr.section === section) && (!status || adr.status === status) &&
    (!term || [adr.id, adr.title, adr.rationale, adr.body].some(value => value?.toLowerCase().includes(term))))
  return {total: records.length, records: records.slice(offset, offset + limit).map(
    ({id, section, title, status, rationale, dependencies, dependents, references = [], revision}) =>
      ({id, section, title, status, rationale, dependencies, dependents, references, revision}))}
}, {readOnly:true})
tool('record_get', 'Read a record, its Markdown, section, status, references, prerequisites, dependents and revision.', {
  id:recordId
}, async (p,args) => find((await p.state()).records, args.id), {
  readOnly:true, target:args => entityTarget('records',args?.id)
})
mutation('record_create', 'Create a numbered Markdown record in a section. Omitting section creates an ADR and requires a rationale.',
  'records', 'create', {...recordFields, section:sectionId.optional()})
mutation('record_update', 'Update a record using its last-read revision. Explain changes to an ADR status.',
  'records', 'update', {...recordFields, title:text.optional(), rationale:recordFields.rationale.optional(), id:recordId, revision})
mutation('record_delete', 'Delete an unreferenced record at its revision. Its history and number are retained.',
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
    ...dimensions,
    agent: id.optional(),
    assignee: id.nullable().optional(),
    status: id.optional(),
    available: z.boolean().optional(),
    query: text.optional(),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(200).default(50)
  },
  async (p, { agent, assignee, status, available, query, offset, limit, ...filters }) => {
    const tasks = (await p.state(agent)).tasks.filter(
      (t) =>
        (assignee === undefined || (t.assignee ?? null) === assignee) &&
        Object.entries(filters).every(([key,value]) => (t[key] ?? null) === value) &&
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
  ['review', 'Record an independent review of submitted work and its rationale before final approval.', { reason: text }],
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
    { id:id.optional(), name: text },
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
          start_date:date, due_date:date, story_points:taskFields.story_points, ...dimensions, references, relations,
          depends_on: z.array(id).optional().describe('Prerequisite keys in this plan'),
          dependencies: z.array(id).optional().describe('Existing workspace task IDs')
        })
      )
      .min(1)
      .max(200)
  },
  (p, args) => p.mutate('plans', 'apply', null, args)
)
const graphKey = z.string().regex(referencePattern)
for (const [name,report,description,fields] of [
  ['alm_catalog','catalog','Discover document categories, structured entity fields and available project modules.',{}],
  ['traceability_get','traceability','Build the requirement matrix with design, tasks, tests, evidence and standards.',{}],
  ['impact_analyze','impact','Find potentially affected graph nodes and an explanatory typed path for each.',{key:graphKey,depth:z.number().int().min(1).max(12).optional()}],
  ['risk_register','risks','List scored risks, the five by five matrix and mitigating work.',{}],
  ['release_list','releases','Read releases with milestones, deliverables, tasks and Markdown release notes.',{}],
  ['resource_workload','resources','Inspect people, agents, assignments, capacity, hours and utilization.',{}],
  ['compliance_get','compliance','Inspect applicability, assessments, standards, violations and evidence.',{}],
  ['standard_list','standards','Read shared standards from their canonical project and revision.',{}],
  ['dashboard_get','dashboard','Read risk, requirement coverage, verification and delivery indicators.',{}],
  ['context_build','context','Build a task brief from linked records, requirements, resources and dependencies.',{key:graphKey,depth:z.number().int().min(1).max(12).optional(),limit:z.number().int().min(1).max(200).optional()}],
  ['workflow_list','automation','Read the configured bounded event rules and their publication state.',{}],
  ['document_control','control','Inspect document stages, authorized decisions, revisions and captured baselines.',{}],
  ['document_versions','versions','List observed revisions of a task or record, including deleted documents.',{key:graphKey}],
  ['document_compare','compare','Compare two revisions field by field. The latest is the default target.',{key:graphKey,from:revision,to:revision.optional()}]
]) tool(name,description,fields,(p,args) => p.report(report,args),{readOnly:true})
mutation('alm_configure','Configure ungrouped board modules, MCP credential enforcement and independent approvals. Project-wide module overrides take precedence.','alm','configure',{
  modules:z.record(z.string(),z.boolean()).optional(),require_credentials:z.boolean().optional(),separate_approval:z.boolean().optional()
})
mutation('standard_share','Share one canonical standards document for reuse across catalog projects.','alm','share',{id:recordId})
mutation('baseline_create','Capture an immutable set of task and record revision hashes.','alm','baseline',{title:text,description:z.string().optional(),keys:z.array(graphKey).max(2000).optional()})
mutation('agent_credential_issue','Rotate an agent credential. Requires an authenticated board manager.','alm','credential',{id})
for (const action of ['submit','review','approve','obsolete','reopen']) mutation('document_'+action, 'Record the document '+action+' decision with an audited justification.', 'records',action,{id:recordId,revision,reason:text.max(2000)})
tool(
  'history_list',
  'Inspect chronological workspace activity. Returns newest entries first, field-level before/after changes and a pagination cursor. Set calls to include reads, failures and no-ops.',
  {
    type: z.enum(['task', 'board', 'column', 'agent', 'template', 'record', 'section', 'guide', 'file']).optional(),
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
