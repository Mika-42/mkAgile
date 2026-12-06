import MarkdownIt from 'markdown-it'
import { linkedFile, wikiLinks, wikiTarget } from '../shared/markdown-links.js'
import { sectionOf } from '../shared/records.js'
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
    if (Array.isArray(references) && references.includes(target))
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
  const nodes = [],
    sources = [],
    edges = [],
    unresolved = []
  const byId = new Map()
  for (const { type, item, references = item.references } of [
    ...documents(state),
    { type: 'guide', item: { id: 'AGENTS', title: 'Workspace guide', body: guide } }
  ]) {
    const { id } = item
    const key = type + ':' + id
    const path = type === 'guide' ? 'AGENTS.md' : type + 's/' + id + '.md'
    const node = { key, type, id, path, title: item.title || item.metadata?.title || id }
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
        status: item.status,
        rationale: item.rationale ?? '',
        revision: item.revision
      })
    nodes.push(node)
    if (!byId.has(id)) byId.set(id, [])
    byId.get(id).push(key)
    sources.push({ node, item, references })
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
    for (const target of markdownTargets(item.body ?? '', node.path, byId))
      add(target, 'references', 'markdown')
  }
  nodes.sort((a, b) => a.key.localeCompare(b.key))
  return { schema_version: 1, board_id: boardId, name: state.board?.name, nodes, edges, unresolved }
}
