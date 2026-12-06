import { dimensionSections, isStandardSection, recordType } from '../shared/alm.js'
import { dependencyGraph } from './graph.js'
import MarkdownIt from 'markdown-it'
import { linkedFile, wikiLinks, wikiTarget } from '../shared/markdown-links.js'
import { sectionOf, sectionsFor } from '../shared/records.js'
import { error, validateReferences } from './filesystem/metadata.js'

function documents(state) {
  return [
    ...state.tasks.map((item) => ({ type: 'task', item })),
    ...state.records.map((item) => ({ type: 'record', item })),
    ...state.templates.map((item) => ({ type: 'template', item, references: item.metadata.references }))
  ]
}

export function checkReferences(state, source, references) {
  validateReferences(references)
  if (!references?.length) return
  const keys = new Set(documents(state).map(({ type, item }) => type + ':' + item.id))
  keys.add('guide:AGENTS')
  for (const standard of state.shared_standards ?? []) keys.add('standard:' + standard.id)
  for (const key of references) {
    if (key === source || !keys.has(key))
      throw error(
        422,
        'INVALID_REFERENCE',
        'Select a different existing project document. Invalid target: ' + key
      )
  }
}

export function requireNoReferences(state, target) {
  for (const { type, item, references = item.references } of documents(state)) {
    if (references?.includes(target) || item.relations?.some(r => r.target === target) ||
        item.parent_id && 'task:' + item.parent_id === target || Object.keys(dimensionSections).some(k => item[k] && 'record:' + item[k] === target))
      throw error(409, 'REFERENCED_DOCUMENT', 'Remove the reference from ' + type + ':' + item.id + ' first.')
  }
}

const markdown = new MarkdownIt()

function markdownTargets(body, file, byId) {
  const keys = new Set()
  for (const block of markdown.parse(body, {})) {
    for (const token of block.children ?? []) {
      if (token.type === 'link_open') {
        const key = linkedFile(token.attrGet('href'), file)
        if (key) keys.add(key)
      } else if (token.type === 'text') {
        for (const [, target] of token.content.matchAll(wikiLinks)) {
          const key = wikiTarget(target, byId.get(target))
          if (key) keys.add(key)
        }
      }
    }
  }
  return keys
}

export function projectNetwork(state, boardId, guide) {
  const columns = new Map((state.board?.columns ?? []).map((column) => [column.id, column]))
  const definitions = new Map(sectionsFor(state.board).map(s => [s.id,s]))
  const nodes = [],
    sources = [],
    edges = [],
    unresolved = []
  const byId = new Map()
  for (const { type, item, references = item.references } of [
    ...documents(state),
    ...(state.shared_standards ?? []).map(item => ({ type:'standard', item })),
    { type: 'guide', item: { id: 'AGENTS', title: 'Workspace guide', body: guide } }
  ]) {
    const { id } = item
    const key = type + ':' + id
    const path = type === 'guide' ? 'AGENTS.md' : type + 's/' + id + '.md'
    const node = { key, type, id, path, title: item.title || item.metadata?.title || id }
    if (type === 'standard') Object.assign(node, { path:null, section:item.section, available:item.available, revision:item.revision, board_id:item.board_id, record_id:item.record_id })
    if (type === 'task')
      Object.assign(node, {
        status: item.status,
        column_kind: columns.get(item.status)?.kind ?? null,
        blocked: item.blocked,
        blocked_reason: item.blocked_reason ?? null,
        available: item.available,
        warnings: item.warnings,
        priority: item.priority,
        assignee: item.assignee,
        start_date: item.start_date ?? null,
        due_date: item.due_date ?? null,
        progress: item.progress,
        revision: item.revision
      })
    if (type === 'record')
      Object.assign(node, {
        section: sectionOf(item),
        entity_kind: isStandardSection(definitions.get(sectionOf(item))) ? 'standard' : recordType(sectionOf(item)).kind,
        ...(item.section === 'TR' ? {outcome:item.attributes?.outcome,executed_on:item.attributes?.executed_on ?? item.updated_at} : {}),
        status: item.status,
        rationale: item.rationale ?? '',
        revision: item.revision
      })
    nodes.push(node)
    if (!byId.has(id)) byId.set(id, [])
    byId.get(id).push(key)
    if (type !== 'standard') sources.push({ node, item, references })
  }
  const known = new Set(nodes.map((n) => n.key))
  for (const { node, item, references } of sources) {
    const seen = new Map()
    function add(target, relation, origin) {
      const id = relation + '/' + target
      const existing = seen.get(id)
      if (existing) {
        if (!existing.origins.includes(origin)) existing.origins.push(origin)
        return
      }
      const edge = { source: node.key, target, relation, origins: [origin] }
      seen.set(id, edge)
      const collection = known.has(target) ? edges : unresolved
      collection.push(edge)
    }
    for (const id of item.dependencies ?? []) add(node.type + ':' + id, 'depends_on', 'metadata')
    for (const target of Array.isArray(references) ? references : []) add(target, 'references', 'metadata')
    for (const link of item.relations ?? []) add(link.target, link.type, 'metadata')
    if (node.type === 'task') {
      if (item.parent_id) add('task:' + item.parent_id, 'derives_from', 'metadata')
      for (const field of Object.keys(dimensionSections)) if (item[field]) add('record:' + item[field], 'implements', 'metadata')
    }
    for (const target of markdownTargets(item.body ?? '', node.path, byId))
      add(target, 'references', 'markdown')
  }
  nodes.sort((a, b) => a.key.localeCompare(b.key))
  const touched = new Set(edges.flatMap(edge => [edge.source, edge.target]))
  const prerequisites = new Map(nodes.map(node => [node.key, []]))
  for (const edge of edges) {
    if (['depends_on','derives_from','supersedes'].includes(edge.relation)) prerequisites.get(edge.source).push(edge.target)
    if (edge.relation === 'blocks') prerequisites.get(edge.target).push(edge.source)
  }
  const { cycles } = dependencyGraph([...prerequisites].map(([id, dependencies]) => ({id, dependencies})))
  return { schema_version: 1, board_id: boardId, name: state.board?.name, nodes, edges, unresolved,
    cycles:[...cycles].sort(), orphans:nodes.filter(node => !touched.has(node.key)).map(node => node.key) }
}
