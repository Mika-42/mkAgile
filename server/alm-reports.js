import { ensureModule } from './alm-control.js'
import { requireAlm } from './alm-validation.js'
import { projectNetwork } from './project-network.js'
import { categories, recordType, categoryOf, riskFactors } from '../shared/alm.js'
import { sectionOf, sectionsFor } from '../shared/records.js'
import { error } from './filesystem/metadata.js'

const typed = (state, kind) => state.records.filter((r) => recordType(sectionOf(r)).kind === kind)
const isRequirement = (node) => node.entity_kind === 'requirement'
function adjacency(graph) {
  const links = new Map(graph.nodes.map((n) => [n.key, []]))
  for (const edge of graph.edges) {
    links.get(edge.source).push({ key: edge.target, edge, outgoing: true })
    links.get(edge.target).push({ key: edge.source, edge, outgoing: false })
  }
  return links
}

export function traceability(graph) {
  const byKey = new Map(graph.nodes.map((n) => [n.key, n])),
    links = adjacency(graph)
  return graph.nodes.filter(isRequirement).map((requirement) => {
    const row = {
      key: requirement.key,
      title: requirement.title,
      specifications: [],
      architecture: [],
      tasks: [],
      tests: [],
      standards: [],
      evidence: [],
      verified: false
    }
    const seen = new Set([requirement.key]),
      queue = [requirement.key]
    for (let i = 0; i < queue.length; i++) {
      for (const { key, edge, outgoing } of links.get(queue[i])) {
        if (seen.has(key)) continue
        const n = byKey.get(key)
        if (n.type === 'standard' || n.entity_kind === 'standard') row.standards.push(key)
        else if (['SYRS', 'SRS'].includes(n.section)) row.specifications.push(key)
        else if (n.entity_kind === 'evidence' || n.entity_kind === 'test_result') row.evidence.push(key)
        else if (!outgoing && ['implements', 'derives_from', 'verifies'].includes(edge.relation)) {
          if (['SAD', 'SDD', 'ADR', 'ICD', 'API'].includes(n.section)) row.architecture.push(key)
          else if (n.type === 'task') row.tasks.push(key)
          else if (n.entity_kind === 'test_case' && edge.relation === 'verifies') row.tests.push(key)
          else continue
          queue.push(key)
        } else continue
        seen.add(key)
      }
    }
    const outcomes = row.tests.map((test) => {
      const results = links
        .get(test)
        .filter((l) => !l.outgoing && l.edge.relation === 'verifies')
        .map((l) => byKey.get(l.key))
        .filter((n) => n.entity_kind === 'test_result')
        .sort(
          (a, b) =>
            String(b.executed_on).localeCompare(String(a.executed_on)) ||
            b.id.localeCompare(a.id, undefined, { numeric: true })
        )
      return results[0]?.outcome
    })
    row.verified = outcomes.length > 0 && outcomes.every((o) => o === 'passed')
    return row
  })
}

export function impactAnalysis(graph, key, depth = 4, context = false) {
  const start = graph.nodes.find((n) => n.key === key)
  if (!start) throw error(404, 'NOT_FOUND', 'Select an existing graph node.')
  const links = adjacency(graph),
    byKey = new Map(graph.nodes.map((n) => [n.key, n]))
  const seen = new Set([key]),
    affected = [],
    queue = [{ key, depth: 0, path: [] }]
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]
    if (current.depth >= depth) continue
    for (const item of links.get(current.key)) {
      const { edge } = item
      const forward = ['blocks', 'constrains', 'supersedes'].includes(edge.relation)
      if (!context && edge.relation !== 'references' && item.outgoing !== forward) continue
      if (seen.has(item.key)) continue
      seen.add(item.key)
      const next = { key: item.key, depth: current.depth + 1, path: [...current.path, edge] }
      queue.push(next)
      affected.push({ ...next, title: byKey.get(item.key).title, type: byKey.get(item.key).type })
    }
  }
  return { source: start, affected }
}

export function riskRegister(state, graph) {
  const matrix = Array.from({ length: 5 }, () => Array(5).fill(0))
  const risks = typed(state, 'risk')
    .map((r) => {
      const a = r.attributes ?? {},
        key = 'record:' + r.id
      const factors = riskFactors(r)
      if (a.state !== 'closed') matrix[factors.likelihood - 1][factors.severity - 1]++
      return {
        id: r.id,
        title: r.title,
        ...a,
        ...factors,
        mitigations: graph.edges
          .filter((e) => e.target === key && e.relation === 'mitigates')
          .map((e) => e.source)
      }
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return { risks, matrix }
}

export function releaseRegister(state, graph) {
  const items = state.records.filter((r) => ['REL', 'MILE', 'DEL'].includes(r.section))
  const releases = items
    .filter((r) => r.section === 'REL')
    .map((release) => {
      const key = 'record:' + release.id
      const linked = new Set(
        graph.edges
          .filter((e) => e.target === key || e.source === key)
          .map((e) => (e.target === key ? e.source : e.target))
      )
      return {
        id: release.id,
        title: release.title,
        ...release.attributes,
        notes: release.body,
        tasks: state.tasks
          .filter((t) => t.release_id === release.id || linked.has('task:' + t.id))
          .map((t) => t.id),
        milestones: items
          .filter((i) => i.section === 'MILE' && linked.has('record:' + i.id))
          .map((i) => i.id),
        deliverables: items
          .filter((i) => i.section === 'DEL' && linked.has('record:' + i.id))
          .map((i) => i.id)
      }
    })
  return {
    releases,
    milestones: items.filter((r) => r.section === 'MILE'),
    deliverables: items.filter((r) => r.section === 'DEL')
  }
}

export function resources(state) {
  const closed = new Set(
    state.board.columns.filter((c) => ['completed', 'cancelled'].includes(c.kind)).map((c) => c.id)
  )
  return state.agents.map(({ credential_hash, ...person }) => {
    const assigned = state.tasks.filter((t) => t.assignee === person.id && !closed.has(t.status))
    const hours = assigned.reduce((sum, t) => sum + (t.effort_hours ?? 0), 0)
    return {
      ...person,
      kind: person.kind ?? 'agent',
      available: person.available !== false,
      assigned: assigned.map((t) => t.id),
      claimed: assigned.filter((t) => t.claim).length,
      planned_hours: hours,
      weekly_capacity: person.weekly_capacity ?? null,
      load_percent: person.weekly_capacity > 0 ? Math.round((hours * 100) / person.weekly_capacity) : null
    }
  })
}
export function complianceRegister(state, graph) {
  const nodes = new Map(graph.nodes.map((n) => [n.key, n])),
    links = adjacency(graph)
  return typed(state, 'compliance').map((r) => {
    const linked = links.get('record:' + r.id)
    const evidence = linked
      .filter((l) => ['evidence', 'test_result'].includes(nodes.get(l.key).entity_kind))
      .map((l) => l.key)
    return {
      id: r.id,
      title: r.title,
      ...r.attributes,
      evidence,
      evidence_gap: r.attributes?.applicability === 'applicable' && !evidence.length,
      standards: linked
        .filter(
          (l) => ['standard'].includes(nodes.get(l.key).entity_kind) || nodes.get(l.key).type === 'standard'
        )
        .map((l) => l.key),
      violations: linked.filter((l) => l.edge.relation === 'violates').map((l) => l.key)
    }
  })
}
export function dashboard(state, graph) {
  const trace = traceability(graph),
    risks = riskRegister(state, graph).risks,
    releases = releaseRegister(state, graph).releases
  return {
    requirements: trace.length,
    implemented: trace.filter((r) => r.tasks.length || r.architecture.length).length,
    test_covered: trace.filter((r) => r.tests.length).length,
    verified: trace.filter((r) => r.verified).length,
    open_risks: risks.filter((r) => r.state !== 'closed').length,
    critical_risks: risks.filter((r) => r.state !== 'closed' && r.score >= 15).length,
    releases: releases.length,
    delivered: releases.filter((r) => r.state === 'released').length
  }
}
export function sectionCatalog(board) {
  return {
    categories,
    sections: sectionsFor(board).map((section) => ({
      ...section,
      ...recordType(section.id),
      name: section.name,
      category: categoryOf(section)
    }))
  }
}

export async function readAlmReport(storage, state, name, input = {}) {
  if (!state.board)
    throw error(503, 'WORKSPACE_INVALID', 'Repair the board configuration before opening lifecycle reports.')
  const module = {
    traceability: 'traceability',
    impact: 'impact',
    risks: 'risks',
    releases: 'releases',
    resources: 'resources',
    compliance: 'compliance',
    standards: 'compliance',
    control: 'control',
    versions: 'control',
    compare: 'control',
    context: 'context',
    automation: 'automation'
  }[name]
  ensureModule(state, module)
  if (name === 'catalog')
    return { ...sectionCatalog(state.board), modules: state.modules, project_id: state.project_id }
  if (name === 'standards') return { standards: state.shared_standards }
  if (name === 'resources') return { resources: resources(state) }
  if (name === 'automation') return { rules: state.records.filter((r) => r.section === 'RULE') }
  if (name === 'control')
    return {
      documents: state.records.map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        stage: r.control?.stage ?? 'draft',
        revision: r.revision,
        reviewer: r.control?.reviewer,
        approver: r.control?.approver,
        pins: r.pins
      }))
    }
  if (name === 'versions' || name === 'compare') {
    const match = /^(task|record):([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})$/.exec(input.key)
    requireAlm(match, 'Choose a task or record key.')
    const versions = await storage.history.versions(match[1] + 's/' + match[2] + '.md')
    if (!versions.length) throw error(404, 'NOT_FOUND', 'No history for this document.')
    if (name === 'versions') return { versions: versions.map(({ fields, ...version }) => version) }
    const find = (rev) => {
      const v = versions.find((row) => row.revision === rev)
      if (!v) throw error(404, 'REVISION_NOT_FOUND', 'Revision not found for this document.')
      return v
    }
    const before = find(input.from),
      after = input.to ? find(input.to) : versions[0]
    const fields = [...new Set([...Object.keys(before.fields ?? {}), ...Object.keys(after.fields ?? {})])]
      .filter((k) => JSON.stringify(before.fields?.[k]) !== JSON.stringify(after.fields?.[k]))
      .map((field) => ({
        field,
        before: before.fields?.[field] ?? null,
        after: after.fields?.[field] ?? null
      }))
    return { key: input.key, from: before.revision, to: after.revision, fields }
  }
  const network = projectNetwork(state, state.board_id, await storage.readGuide())
  switch (name) {
    case 'traceability':
      return { requirements: traceability(network) }
    case 'risks':
      return riskRegister(state, network)
    case 'releases':
      return releaseRegister(state, network)
    case 'compliance':
      return { requirements: complianceRegister(state, network) }
    case 'dashboard':
      return dashboard(state, network)
    case 'impact':
    case 'context': {
      const depth = Number(input.depth ?? (name === 'context' ? 2 : 4))
      requireAlm(Number.isInteger(depth) && depth >= 1 && depth <= 12, 'Choose a depth between 1 and 12.')
      const result = impactAnalysis(network, input.key, depth, name === 'context')
      if (name === 'impact') return result
      const task = state.tasks.find((t) => 'task:' + t.id === input.key)
      if (!task) throw error(422, 'TASK_REQUIRED', 'Context requires a task key.')
      const documents = new Map([
        ...state.tasks.map((t) => ['task:' + t.id, t]),
        ...state.records.map((r) => ['record:' + r.id, r]),
        ...state.shared_standards.map((s) => ['standard:' + s.id, s])
      ])
      const limit = Number(input.limit ?? 40)
      requireAlm(
        Number.isInteger(limit) && limit >= 1 && limit <= 200,
        'Use a context size between 1 and 200 items.'
      )
      return {
        task,
        total_related: result.affected.length,
        truncated: result.affected.length > limit,
        linked: result.affected.slice(0, limit).map((item) => {
          const doc = documents.get(item.key),
            body = doc?.body ?? ''
          return {
            ...item,
            body: body.slice(0, 6000),
            body_truncated: body.length > 6000,
            revision: doc?.revision
          }
        }),
        assignee: state.agents.find((a) => a.id === task.assignee) ?? null
      }
    }
    default:
      throw error(404, 'UNKNOWN_REPORT', 'Unknown ALM report.')
  }
}
