const day = 86400000
const numberDay = (date) => Date.parse(date) / day

export function scheduleFor(tasks, records = []) {
  const scheduled = [],
    unscheduled = []
  const milestones = records
    .filter((r) => r.section === 'MILE')
    .map((r) => ({
      id: r.id,
      title: r.title,
      planned: r.attributes?.target_date ?? null,
      actual: r.attributes?.actual_date ?? null,
      tasks: [
        ...new Set(
          [...(r.references ?? []), ...(r.relations ?? []).map((l) => l.target)]
            .filter((k) => k.startsWith('task:'))
            .map((k) => k.slice(5))
        )
      ]
    }))
  const rows = new Map(),
    pending = new Map(),
    successors = new Map(),
    earliest = new Map()
  for (const task of tasks) {
    const {
      id,
      title,
      status,
      assignee,
      start_date,
      due_date,
      dependencies,
      references = [],
      progress,
      warnings,
      revision,
      actual_start = null,
      actual_finish = null
    } = task
    const row = {
      id,
      title,
      status,
      assignee,
      start_date,
      due_date,
      dependencies,
      prerequisites: task.schedule_dependencies ?? dependencies,
      references,
      progress,
      warnings,
      revision,
      actual_start,
      actual_finish,
      variance_days: actual_finish && due_date ? numberDay(actual_finish) - numberDay(due_date) : null,
      float_days: null,
      critical: false
    }
    if (!start_date || !due_date) {
      unscheduled.push(row)
      continue
    }
    scheduled.push(row)
    rows.set(id, row)
    successors.set(id, [])
    earliest.set(id, numberDay(start_date))
  }
  for (const r of scheduled) {
    const deps = r.prerequisites.filter((id) => rows.has(id))
    r.unscheduled_prerequisites = r.prerequisites.filter((id) => !rows.has(id))
    pending.set(r.id, deps.length)
    for (const id of deps) successors.get(id).push(r.id)
  }
  const order = scheduled.filter((r) => pending.get(r.id) === 0).map((r) => r.id)
  const finish = new Map(),
    latest = new Map()
  let end = -Infinity
  const duration = (r) => numberDay(r.due_date) - numberDay(r.start_date) + 1
  for (let i = 0; i < order.length; i++) {
    const id = order[i],
      done = earliest.get(id) + duration(rows.get(id))
    finish.set(id, done)
    end = Math.max(end, done)
    for (const next of successors.get(id)) {
      earliest.set(next, Math.max(earliest.get(next), done))
      pending.set(next, pending.get(next) - 1)
      if (!pending.get(next)) order.push(next)
    }
  }
  const deadlines = new Map()
  for (const m of milestones)
    if (m.planned)
      for (const id of m.tasks)
        deadlines.set(id, Math.min(deadlines.get(id) ?? Infinity, numberDay(m.planned) + 1))
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i],
      row = rows.get(id)
    let limit = Math.min(end, deadlines.get(id) ?? end)
    for (const next of successors.get(id)) if (latest.has(next)) limit = Math.min(limit, latest.get(next))
    latest.set(id, limit - duration(row))
    row.float_days = limit - finish.get(id)
    row.critical = row.float_days <= 0
  }
  return {
    scheduled,
    unscheduled,
    milestones,
    critical_path: order.filter((id) => rows.get(id).critical),
    unresolved: scheduled.filter((r) => !finish.has(r.id)).map((r) => r.id)
  }
}
