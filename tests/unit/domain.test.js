import { describe, expect, it } from 'vitest'
import { acceptanceCriteria, compareAvailable, dependencyGraph, describeState } from '../../server/graph.js'
import { defaultBoard } from '../../server/filesystem/defaults.js'
import { revision } from '../../server/filesystem/metadata.js'
import { summarize, percent } from '../../frontend/src/components/reporting.js'

function task(id, overrides = {}) {
  return {id, status:'todo', position:1000, priority:'medium', dependencies:[], body:'', ...overrides}
}
const board = defaultBoard('Coordination')
const agents = [{id:'worker', max_concurrent_tasks:1}]
function view(tasks) {
  return describeState({tasks, agents, board, diagnostics:[]}, '/project', 'worker', Date.UTC(2026, 0, 1))
}

describe('derived workspace state', () => {
  it('counts checklist items in acceptance criteria and ignores fenced examples', () => {
    const body = ['## Objective','- [ ] outside','## Acceptance Criteria','- [x] first','~~~md','- [x] ignored','~~~','### Details','1. [ ] second','## Deliverables','- [ ] unrelated'].join('\n')
    expect(acceptanceCriteria(body)).toEqual({done:1,total:2})
    expect(view([task('A',{body}),task('B',{status:'done'})]).tasks.map(t => t.progress)).toEqual([50,100])
  })
  it('reports exactly the cycle members and preserves reverse edges', () => {
    const graph = dependencyGraph([task('A',{dependencies:['B']}),task('B',{dependencies:['A']}),task('C',{dependencies:['B']})])
    expect([...graph.cycles].sort()).toEqual(['A','B'])
    expect(graph.dependents.get('B')).toEqual(['A','C'])
  })
  it('blocks downstream work whose dependency chain is invalid', () => {
    const {tasks} = view([task('A',{dependencies:['missing'],status:'done'}),task('B',{dependencies:['A']})])
    expect(tasks[1].available).toBe(false)
    expect(tasks[1].warnings.join(' ')).toMatch(/invalid prerequisite/i)
  })
  it('distinguishes an expired reservation from a released one', () => {
    const claim = {agent_id:'worker',token:'reserved',expires_at:'2025-12-31T23:59:59Z'}
    const {tasks} = view([task('A',{assignee:'worker',claim}),task('B')])
    expect(tasks[0]).toMatchObject({available:false,expired:true})
    expect(tasks[0].claim.token).toBeUndefined()
    expect(tasks[1].available).toBe(true)
  })
  it('counts live claims against agent capacity', () => {
    const claim = {agent_id:'worker',expires_at:'2026-01-01T00:01:00Z'}
    const {tasks} = view([task('A',{status:'in_progress',assignee:'worker',claim}),task('B')])
    expect(tasks[1].available).toBe(false)
  })
  it('orders candidate tasks by priority, date, position and stable ID', () => {
    const tasks = [task('b'),task('a'),task('due',{due_date:'2026-12-01'}),task('critical',{priority:'critical'}),task('first',{position:0})]
    expect(tasks.sort(compareAvailable).map(t=>t.id)).toEqual(['critical','due','first','a','b'])
  })
  it('hashes the exact content for revision comparisons', () => {
    expect(revision('a')).toBe(revision(Buffer.from('a')))
    expect(revision('a')).not.toBe(revision('a\n'))
    expect(revision('a')).toMatch(/^[0-9a-f]{64}$/)
  })
  it('excludes cancelled work from both completion denominators', () => {
    const metrics = summarize([task('one',{status:'done',story_points:3}),task('two',{story_points:1}),task('three',{status:'cancel',story_points:5})], [...board.columns,{id:'cancel',kind:'cancelled'}])
    expect(percent(metrics.completed,metrics.eligible)).toBe(50)
    expect(percent(metrics.completedPoints,metrics.eligiblePoints)).toBe(75)
    expect(percent(0,0)).toBe(0)
  })
})
