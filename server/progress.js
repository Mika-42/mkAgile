import { error, isDate } from './filesystem/metadata.js'

export function createProgressLedger() {
  const tasks = new Map(),
    totals = new Map(),
    days = new Map()
  let kinds = new Map()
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
          points: Number.isFinite(fields.story_points) ? fields.story_points : 0
        }
        tasks.set(id, task)
        count(task, 1)
      }
    } else return
    const end = { tasks: { scope: 0, completed: 0 }, points: { scope: 0, completed: 0 } }
    for (const [status, total] of totals) {
      if (kinds.get(status) === 'cancelled') continue
      for (const unit of ['tasks', 'points']) {
        end[unit].scope += total[unit]
        if (kinds.get(status) === 'completed') end[unit].completed += total[unit]
      }
    }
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
    const series = []
    let previous
    if (start && start <= end) {
      for (const day of dates) {
        if (day > start) break
        previous = days.get(day)[unit]
      }
      for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) {
        const date = new Date(time).toISOString().slice(0, 10)
        previous = days.get(date)?.[unit] ?? previous
        series.push({ date, ...previous, remaining: previous.scope - previous.completed })
      }
    }
    return { unit, timezone: 'UTC', observed_since: first, series }
  }
  return { apply, report }
}
