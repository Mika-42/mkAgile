import { sectionsFor, sectionOf } from '../shared/records.js'

// Task and record graphs both point from an item to its prerequisites.
export function dependencyGraph(tasks) {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const dependents = new Map(tasks.map(task => [task.id, []]))
  for (const task of tasks) {
    for (const id of task.dependencies) dependents.get(id)?.push(task.id)
  }

  // Kosaraju's two passes use explicit stacks, including for deeply nested projects.
  const visited = new Set()
  const finished = []
  for (const { id } of tasks) {
    if (visited.has(id)) continue
    const stack = [{ id, index: 0 }]
    visited.add(id)
    while (stack.length) {
      const frame = stack.at(-1)
      const children = byId.get(frame.id).dependencies
      if (frame.index === children.length) {
        finished.push(frame.id)
        stack.pop()
        continue
      }
      const child = children[frame.index++]
      if (byId.has(child) && !visited.has(child)) {
        visited.add(child)
        stack.push({ id: child, index: 0 })
      }
    }
  }
  visited.clear()
  const cycles = new Set()
  for (const id of finished.reverse()) {
    if (visited.has(id)) continue
    const group = []
    const stack = [id]
    visited.add(id)
    while (stack.length) {
      const node = stack.pop()
      group.push(node)
      for (const parent of dependents.get(node)) {
        if (!visited.has(parent)) {
          visited.add(parent)
          stack.push(parent)
        }
      }
    }
    if (group.length > 1 || byId.get(id).dependencies.includes(id)) {
      for (const member of group) cycles.add(member)
    }
  }
  return { byId, dependents, cycles }
}

export function acceptanceCriteria(body) {
  let done = 0
  let total = 0
  let section = 0
  let fence = ''
  for (const line of body.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (marker && !marker[2].trim() && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = ''
      continue
    }
    if (marker) {
      fence = marker[1]
      continue
    }
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) {
      if (heading[2].trim().toLowerCase() === 'acceptance criteria') section = heading[1].length
      else if (heading[1].length <= section) section = 0
    }
    const item = section && /^\s*(?:[-+*]|\d+[.)])\s+\[([ xX])\](?:\s|$)/.exec(line)
    if (item) {
      total++
      if (item[1].toLowerCase() === 'x') done++
    }
  }
  return { done, total }
}

export function publicTask(task) {
  if (!task.claim) return { ...task }
  const { token, ...claim } = task.claim
  return { ...task, claim }
}

export function describeState(raw, workspace, agentId, now = Date.now()) {
  const columns = new Map((raw.board?.columns || []).map(column => [column.id, column]))
  const agents = new Map(raw.agents.map(agent => [agent.id, agent]))
  const { byId, dependents, cycles } = dependencyGraph(raw.tasks)
  const blocking = new Map(raw.tasks.map(t => [t.id,[]]))
  const docs = new Map([...(raw.records ?? []).map(r=>['record:'+r.id,r]),...raw.tasks.map(t=>['task:'+t.id,t])])
  for (const [source,doc] of docs) for (const link of doc.relations ?? []) {
    if (link.type==='blocks' && link.target.startsWith('task:')) blocking.get(link.target.slice(5))?.push(source)
    if (link.type==='depends_on' && source.startsWith('task:')) blocking.get(doc.id)?.push(link.target)
  }
  const done = key => {
    const doc=docs.get(key)
    if(!doc)return false
    if(key.startsWith('task:'))return columns.get(doc.status)?.kind==='completed'
    if(doc.section==='RISK')return doc.attributes?.state==='closed'
    return ['adopted','published','archived'].includes(doc.status)
  }
  const diagnostics = [...raw.diagnostics]
  const warnings = new Map()
  const structurallyBlocked = new Set()
  const usage = new Map()
  const activeClaims = new Map()
  for (const task of raw.tasks) {
    const messages = []
    warnings.set(task.id, messages)
    usage.set(task.status, (usage.get(task.status) || 0) + 1)
    if (task.claim && Date.parse(task.claim.expires_at) > now) {
      const owner = task.claim.agent_id
      activeClaims.set(owner, (activeClaims.get(owner) || 0) + 1)
    }
    if (!columns.has(task.status)) messages.push(`Unknown column: ${task.status}`)
    if (task.assignee != null && !agents.has(task.assignee)) messages.push(`Unknown assignee: ${task.assignee}`)
    if (task.claim && (task.claim.agent_id !== task.assignee || columns.get(task.status)?.kind !== 'active')) {
      messages.push('Reservation conflicts with task assignment or workflow state.')
    }
    if (cycles.has(task.id)) messages.push('Dependency cycle.')
    for (const id of task.dependencies) {
      if (!byId.has(id)) messages.push(`Missing dependency: ${id}`)
    }
    if (messages.length) structurallyBlocked.add(task.id)
  }
  for (const id of structurallyBlocked) {
    for (const parent of dependents.get(id)) {
      if (!structurallyBlocked.has(parent)) {
        structurallyBlocked.add(parent)
        warnings.get(parent).push(`Invalid prerequisite chain through ${id}.`)
      }
    }
  }
  const activeRoom = [...columns.values()].some(column => column.kind === 'active'
    && (column.wip_limit == null || (usage.get(column.id) || 0) < column.wip_limit))

  const tasks = raw.tasks.map(task => {
    const column = columns.get(task.status)
    const messages = warnings.get(task.id)
    let waiting = false
    for (const id of task.dependencies) {
      const dependency = byId.get(id)
      if (!dependency || columns.get(dependency.status)?.kind !== 'completed') waiting = true
      if (task.start_date && dependency?.due_date && task.start_date < dependency.due_date) {
        messages.push(`Scheduled before ${id} finishes on ${dependency.due_date}.`)
      }
    }
    if (waiting && ['active', 'review', 'completed'].includes(column?.kind)) {
      messages.push('Work has incomplete prerequisites.')
    }
    for (const message of messages) diagnostics.push({ file: `tasks/${task.id}.md`, message })
    const criteria = acceptanceCriteria(task.body)
    const barriers=blocking.get(task.id)
    const outstanding=barriers.filter(key=>!done(key))
    const blocked = Boolean(outstanding.length || column?.kind === 'blocked' || task.blocked_reason || waiting || structurallyBlocked.has(task.id))
    const worker = agentId || task.assignee
    const room = !worker || (agents.has(worker) && agents.get(worker).available !== false && (activeClaims.get(worker) || 0) < agents.get(worker).max_concurrent_tasks)
    const available = Boolean(column?.claimable && !task.claim && !blocked && activeRoom && room
      && !(raw.board.alm?.separate_approval && worker && task.creator === worker)
      && (!agentId || !task.assignee || task.assignee === agentId))
    const progress = column?.kind === 'completed' ? 100 : criteria.total ? Math.round(100 * criteria.done / criteria.total) : 0
    return { lifecycle_status:'open', ...publicTask(task), blocking_sources:outstanding,
      schedule_dependencies:[...new Set([...task.dependencies,...barriers.filter(k=>k.startsWith('task:')).map(k=>k.slice(5))])], available, blocked, expired: Boolean(task.claim && Date.parse(task.claim.expires_at) <= now),
      progress, criteria, dependents: dependents.get(task.id), warnings: messages }
  })
  const journal = raw.records ?? []
  const links = dependencyGraph(journal)
  const sections = sectionsFor(raw.board)
  const records = journal.map(adr => {
    const file = 'records/' + adr.id + '.md'
    if (links.cycles.has(adr.id)) diagnostics.push({file, message:'Record dependency cycle.'})
    for (const id of adr.dependencies) {
      if (!links.byId.has(id)) diagnostics.push({file, message:'Missing record ' + id + '.'})
    }
    const section = sectionOf(adr)
    if (!sections.some(s => s.id === section)) diagnostics.push({file, message:'Unknown record section ' + section})
    return {...adr, section, dependents:links.dependents.get(adr.id)}
  }).sort((a,b) => b.id.length - a.id.length || b.id.localeCompare(a.id))
  return { ...raw, agents:raw.agents.map(({credential_hash,...agent}) => agent), board:raw.board && {...raw.board, record_sections:sections}, workspace, tasks, records, diagnostics }
}

export function comparePosition(left, right) {
  return left.position - right.position || compareString(left.id, right.id)
}

function compareString(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

const priorities = ['critical', 'high', 'medium', 'low', 'none']
export function compareAvailable(left, right) {
  return priorities.indexOf(left.priority) - priorities.indexOf(right.priority)
    || compareString(left.due_date || '99999', right.due_date || '99999')
    || comparePosition(left, right)
}
