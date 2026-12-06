import { test, expect } from 'vitest'
import { scheduleFor } from '../../shared/schedule.js'
import { createProgressLedger } from '../../server/progress.js'

test('critical path, negative milestone float and actual finish variance use calendar days', () => {
  const t = (id, start, end, deps = [], extra = {}) => ({
    id,
    title: id,
    start_date: '2026-09-' + start,
    due_date: '2026-09-' + end,
    dependencies: deps,
    ...extra
  })
  const tasks = [
    t('A', '01', '03'),
    t('B', '04', '05', ['A'], { actual_finish: '2026-09-06' }),
    t('C', '01', '01')
  ]
  const schedule = scheduleFor(tasks)
  expect(schedule.critical_path).toEqual(['A', 'B'])
  expect(schedule.scheduled.map((t) => t.float_days)).toEqual([0, 0, 4])
  expect(schedule.scheduled[1].variance_days).toBe(1)
  const milestone = {
    id: 'MILE-0001',
    title: 'Handoff',
    section: 'MILE',
    attributes: { target_date: '2026-09-04' },
    references: ['task:B']
  }
  expect(scheduleFor(tasks, [milestone]).scheduled.map((t) => t.float_days)).toEqual([-1, -1, 4])
  expect(scheduleFor([t('A', '01', '01', ['B']), t('B', '02', '02', ['A'])]).unresolved).toEqual(['A', 'B'])
})
test('observed flow separates lead time, active cycle, blocked time and weekly or sprint velocity', () => {
  const ledger = createProgressLedger(),
    at = (d) => '2026-09-' + d + 'T00:00:00Z'
  ledger.apply({
    at: at('01'),
    file: 'board.json',
    version: {
      items: ['pending', 'active', 'blocked', 'completed'].map((id) => ({
        type: 'column',
        id,
        fields: { kind: id }
      }))
    }
  })
  for (const [d, status] of [
    ['01', 'pending'],
    ['02', 'active'],
    ['03', 'blocked'],
    ['05', 'active'],
    ['06', 'completed']
  ])
    ledger.apply({
      at: at(d),
      file: 'tasks/A.md',
      version: { items: [{ type: 'task', fields: { status, story_points: 3, sprint: 'S1' } }] }
    })
  const r = ledger.report({ from: '2026-09-03', to: '2026-09-06' }, '2026-09-06')
  expect(r.timings).toEqual([{ id: 'A', lead_days: 5, cycle_days: 4, blocked_days: 2 }])
  expect(r.velocity).toEqual([{ week: '2026-08-31', tasks: 1, points: 3 }])
  expect(r.sprint_velocity).toEqual([{ sprint: 'S1', tasks: 1, points: 3 }])
  expect(r.cumulative_flow.map((d) => d.columns)).toEqual([
    { blocked: 1 },
    { blocked: 1 },
    { active: 1 },
    { completed: 1 }
  ])
})
