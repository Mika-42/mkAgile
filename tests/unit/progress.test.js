import { test, expect } from 'vitest'
import { createProgressLedger } from '../../server/progress.js'

test('daily history follows scope, estimates, reopened work, deletion and workflow reclassification', () => {
  const ledger = createProgressLedger()
  function apply(day, file, items) {
    ledger.apply({ at: '2026-09-' + day + 'T23:59:59Z', file, version: { items } })
  }
  function board(day, kind) {
    apply(day, 'board.json', [
      { type: 'column', id: 'open', fields: { kind: 'pending' } },
      { type: 'column', id: 'done', fields: { kind } },
      { type: 'column', id: 'skip', fields: { kind: 'cancelled' } }
    ])
  }
  function task(day, id, status, points) {
    apply(
      day,
      'tasks/' + id + '.md',
      status ? [{ type: 'task', id, fields: { status, story_points: points } }] : []
    )
  }
  board('01', 'completed')
  task('01', 'one', 'open', 3)
  task('02', 'two', 'done', 5)
  task('02', 'three', 'skip', 12)
  task('03', 'one', 'done', 3)
  task('04', 'two', 'open', 8)
  task('05', 'one', 'done', 2)
  board('06', 'active')
  task('08', 'two')
  const report = ledger.report({ unit: 'points', from: '2026-08-15' }, '2026-09-08')
  expect(report.observed_since).toBe('2026-09-01')
  expect(report.series.map((p) => [p.scope, p.completed, p.remaining])).toEqual([
    [3, 0, 3],
    [8, 5, 3],
    [8, 8, 0],
    [11, 3, 8],
    [10, 2, 8],
    [10, 0, 10],
    [10, 0, 10],
    [2, 0, 2]
  ])
  expect(ledger.report({ unit: 'tasks', from: '2026-09-07', to: '2026-09-09' }, '2026-09-08').series).toEqual(
    [
      { date: '2026-09-07', scope: 2, completed: 0, remaining: 2 },
      { date: '2026-09-08', scope: 1, completed: 0, remaining: 1 }
    ]
  )
  expect(ledger.report({ to: '2026-08-31' }).series).toEqual([])
  expect(() => ledger.report({ from: '2026-02-31' })).toThrow()
  expect(() => ledger.report({ from: '2026-10-01', to: '2026-09-30' })).toThrow()
})
