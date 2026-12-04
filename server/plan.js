import { error, validateId } from './filesystem/metadata.js'

// Use stable plan keys for retries. Human edits and tasks outside this plan are preserved.
export async function applyPlan(storage, raw, plan, createTask) {
  const { plan_id: planId, tasks } = plan
  const definitions = new Map()
  for (const item of tasks) {
    if (definitions.has(item.key)) throw error(422, 'DUPLICATE_PLAN_KEY', 'Duplicate task key: ' + item.key)
    if (!item.title.trim()) throw error(422, 'INVALID_TITLE', 'Plan tasks need a nonempty title.')
    definitions.set(item.key, item)
  }
  const known = new Map()
  for (const task of raw.tasks) {
    if (task.plan?.id !== planId) continue
    const key = task.plan.key
    if (known.has(key))
      throw error(409, 'AMBIGUOUS_PLAN_KEY', 'Multiple tasks already use plan key ' + key + '.')
    known.set(key, task.id)
  }
  const ids = new Set(raw.tasks.map((t) => t.id))
  const visited = new Set(),
    visiting = new Set(),
    ordered = []
  function visit(key) {
    if (visited.has(key)) return
    if (visiting.has(key))
      throw error(422, 'DEPENDENCY_CYCLE', 'Plan contains a dependency cycle at ' + key + '.')
    const item = definitions.get(key)
    if (!item) {
      if (known.has(key)) return
      throw error(422, 'MISSING_PLAN_KEY', 'Unknown prerequisite key: ' + key)
    }
    visiting.add(key)
    for (const dep of item.depends_on || []) visit(dep)
    for (const dep of item.dependencies || []) {
      if (!ids.has(dep)) throw error(422, 'MISSING_DEPENDENCY', 'Unknown prerequisite task: ' + dep)
    }
    visiting.delete(key)
    visited.add(key)
    ordered.push(item)
  }
  for (const key of definitions.keys()) visit(key)
  const pending = raw.board.columns.filter((c) => c.kind === 'pending')
  const status = plan.status || (pending.find((c) => c.claimable) || pending[0]).id
  const column = raw.board.columns.find((c) => c.id === status)
  if (!column) throw error(422, 'INVALID_STATUS', 'Unknown initial column: ' + status)
  const fresh = ordered.filter((item) => !known.has(item.key))
  if (
    fresh.length &&
    column.wip_limit != null &&
    fresh.length + raw.tasks.filter((t) => t.status === status).length > column.wip_limit
  ) {
    throw error(409, 'WIP_LIMIT', 'The initial column cannot hold all new plan tasks.')
  }
  const created = []
  const result = []
  for (const { key, depends_on = [], dependencies = [], ...fields } of ordered) {
    if (known.has(key)) {
      result.push({ key, id: known.get(key), result: 'existing' })
      continue
    }
    try {
      const references = [...new Set([...dependencies, ...depends_on.map((k) => known.get(k))])]
      const task = await createTask(
        storage,
        raw,
        { ...fields, status, dependencies: references },
        { id: validateId(planId), key }
      )
      raw.tasks.push(task)
      known.set(key, task.id)
      created.push(key)
      result.push({ key, id: task.id, result: 'created' })
    } catch (issue) {
      if (!created.length) throw issue
      throw error(409, 'PARTIAL_PLAN', 'Some tasks were committed. Retry with the same plan_id and keys.', {
        created,
        failed: key,
        cause: issue.code
      })
    }
  }
  return { plan_id: planId, created: created.length, existing: result.length - created.length, tasks: result }
}
