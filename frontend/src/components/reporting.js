export function summarize(tasks, columns) {
  const kinds = new Map(columns.map(column => [column.id, column.kind]))
  const result = { total: tasks.length, completed: 0, available: 0, active: 0, blocked: 0, review: 0, overdue: 0, claims: 0, eligible: 0, points: 0, completedPoints: 0, eligiblePoints: 0 }
  const today = new Date()
  const localDay = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-')
  for (const task of tasks) {
    const kind = kinds.get(task.status)
    const points = task.story_points ?? 0
    result.points += points
    if (kind !== 'cancelled') {
      result.eligible++
      result.eligiblePoints += points
    }
    if (kind === 'completed') {
      result.completed++
      result.completedPoints += points
    }
    if (kind === 'review') result.review++
    if (kind === 'active') result.active++
    if (task.available) result.available++
    if (kind === 'blocked' || task.blocked) result.blocked++
    if (kind !== 'completed' && kind !== 'cancelled' && task.due_date && task.due_date < localDay) result.overdue++
    if (task.claim && !task.expired) result.claims++
  }
  return result
}
export function percent(value, maximum) {
  return maximum > 0 ? Math.round(value / maximum * 100) : 0
}
export function agentWorkloads(agents, tasks, columns) {
  return agents.map(agent => ({ agent, stats: summarize(tasks.filter(task => task.assignee === agent.id), columns) }))
}

