export function scheduleFor(tasks) {
  const scheduled = [],
    unscheduled = []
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
      revision
    } = task
    const list = start_date && due_date ? scheduled : unscheduled
    list.push({
      id,
      title,
      status,
      assignee,
      start_date,
      due_date,
      dependencies,
      references,
      progress,
      warnings,
      revision
    })
  }
  return { scheduled, unscheduled }
}
