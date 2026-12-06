import { error, isDate } from './filesystem/metadata.js'

export function createProgressLedger() {
  const tasks = new Map(),
    totals = new Map(),
    days = new Map()
  const lifetimes = new Map(),
    deliveries = []
  let kinds = new Map()
  function track(id, task, at, fields) {
    const now = Date.parse(at),
      kind = task && kinds.get(task.status)
    let life = lifetimes.get(id)
    if (!life && !task) return
    if (!life) {
      life = { id, created: Math.min(Date.parse(fields?.created_at) || now, now), blocked_ms: 0 }
      lifetimes.set(id, life)
    }
    if (life.kind === 'blocked') life.blocked_ms += Math.max(0, now - life.last)
    if (kind === 'active' && life.started == null) life.started = now
    if (kind === 'completed' && life.kind !== 'completed') {
      life.finished = now
      const monday = new Date(now)
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
      const key = monday.toISOString().slice(0, 10)
      deliveries.push({ date: at.slice(0, 10), week: key, sprint: task.sprint, points: task.points })
    } else if (kind !== 'completed') life.finished = null
    life.kind = kind
    life.last = now
    life.present = Boolean(task)
  }
  function count(task, sign) {
    const total = totals.get(task.status) ?? { tasks: 0, points: 0 }
    total.tasks += sign
    total.points += sign * task.points
    if (total.tasks) totals.set(task.status, total)
    else totals.delete(task.status)
  }
  function apply({ at, file, version }) {
    if (file === 'board.json') {
      kinds = new Map(version.items.filter((i) => i.type === 'column').map((i) => [i.id, i.fields.kind]))
      for (const [id, task] of tasks)
        if (lifetimes.get(id)?.kind !== kinds.get(task.status)) track(id, task, at)
    } else if (file?.startsWith('tasks/')) {
      const id = file.slice(6, -3)
      if (tasks.has(id)) {
        count(tasks.get(id), -1)
        tasks.delete(id)
      }
      const fields = version.items.find((i) => i.type === 'task')?.fields
      if (typeof fields?.status === 'string') {
        const task = {
          status: fields.status,
          sprint: fields.sprint ?? null,
          points: Number.isFinite(fields.story_points) ? fields.story_points : 0
        }
        tasks.set(id, task)
        count(task, 1)
      }
      track(id, tasks.get(id), at, fields)
    } else return
    const end = { tasks: { scope: 0, completed: 0 }, points: { scope: 0, completed: 0 } }
    for (const [status, total] of totals) {
      if (kinds.get(status) === 'cancelled') continue
      for (const unit of ['tasks', 'points']) {
        end[unit].scope += total[unit]
        if (kinds.get(status) === 'completed') end[unit].completed += total[unit]
      }
    }
    end.flow = Object.fromEntries([...totals].map(([status, total]) => [status, total.tasks]))
    days.set(at.slice(0, 10), end)
  }
  function report({ from, to, unit = 'tasks' } = {}, today = new Date().toISOString().slice(0, 10)) {
    if (
      !['tasks', 'points'].includes(unit) ||
      (from !== undefined && !isDate(from)) ||
      (to !== undefined && !isDate(to)) ||
      (from && to && from > to)
    )
      throw error(400, 'INVALID_PROGRESS_RANGE', 'Use ordered YYYY-MM-DD dates and unit tasks or points.')
    const dates = [...days.keys()].sort()
    const first = dates[0] ?? null
    const start = first && from && from > first ? from : first
    const end = to && to < today ? to : today
    const series = [],
      cumulative_flow = []
    let previous
    if (start && start <= end) {
      let flow = {}
      for (const day of dates) {
        if (day > start) break
        previous = days.get(day)[unit]
        flow = days.get(day).flow
      }
      for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) {
        const date = new Date(time).toISOString().slice(0, 10)
        previous = days.get(date)?.[unit] ?? previous
        series.push({ date, ...previous, remaining: previous.scope - previous.completed })
        flow = days.get(date)?.flow ?? flow
        cumulative_flow.push({ date, columns: flow })
      }
    }
    const now = Date.now()
    const timings = [...lifetimes.values()]
      .filter((l) => l.present)
      .map((l) => ({
        id: l.id,
        lead_days: l.finished == null ? null : (l.finished - l.created) / 86400000,
        cycle_days: l.finished == null || l.started == null ? null : (l.finished - l.started) / 86400000,
        blocked_days: (l.blocked_ms + (l.kind === 'blocked' ? Math.max(0, now - l.last) : 0)) / 86400000
      }))
    const weekly = new Map(),
      sprints = new Map()
    for (const d of deliveries) {
      if ((from && d.date < from) || d.date > end) continue
      for (const [map, field] of [
        [weekly, 'week'],
        [sprints, 'sprint']
      ]) {
        const key = d[field]
        if (!map.has(key)) map.set(key, { [field]: key, tasks: 0, points: 0 })
        const row = map.get(key)
        row.tasks++
        row.points += d.points
      }
    }
    return {
      unit,
      timezone: 'UTC',
      observed_since: first,
      series,
      cumulative_flow,
      timings,
      velocity: [...weekly.values()].sort((a, b) => a.week.localeCompare(b.week)),
      sprint_velocity: [...sprints.values()]
    }
  }
  return { apply, report }
}
